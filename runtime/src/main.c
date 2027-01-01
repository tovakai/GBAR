#include "rv.h"

const u8 *pack;
const RvHeader *hdr;
EWRAM_BSS s32 vars[MAX_VARS];
u8 vars_dirty;
u16 keys, keys_new;
static u32 rng = 0x2F6E2B1;
#ifndef RV_SIM
__attribute__((section(".debugblock")))
#endif
RvDebug rv_debug;

u32 rng_next(void) {
    rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5;
    return rng;
}

u32 rng_get(void) { return rng; }
void rng_set(u32 v) { rng = v ? v : 1; }

void game_reset(void) {
    persist_update(); /* a change made in this very frame must survive */
    const s32 *init = at(hdr->o_vars);
    for (u32 i = 0; i < hdr->n_vars; i++) vars[i] = init[i];
    persist_apply();
    vars_dirty = 1;
    audio_reset();
    vm_reset();
    video_reset();
    text_init();
    world_reset();
    vm_start(table(hdr->o_scripts, hdr->start_script));
}

void game_init(void) {
    pack = hw_pack();
    hdr = (const RvHeader *)pack;
    rv_debug.magic = RV_DEBUG_MAGIC;
    rv_debug.frame = 0;
    rv_debug.error = ERR_NONE;
    rv_debug.max_ops = 0;
    rv_debug.vars = vars;
    keys = keys_new = 0;
    audio_init();
    rng = 0x2F6E2B1;
    if (hdr->magic != RV_MAGIC || hdr->version != RV_FORMAT_VERSION || hdr->n_vars > MAX_VARS
        || hdr->n_persist > MAX_PERSIST || hdr->n_gallery > 64 || hdr->save_slots < 1 || hdr->save_slots > 6) {
        rv_debug.error = ERR_PACK;
        return;
    }
    persist_dirty = 0;
    persist_boot();
    read_boot();
    game_reset();
}

void game_update(void) {
    if (rv_debug.error == ERR_PACK) { PALRAM[0] = 0x001F; REG16(R_DISPCNT) = 0; return; }
    u16 k = hw_keys();
    keys_new = k & ~keys;
    keys = k;
    if (keys_new) rng += rv_debug.frame + 1; /* player timing seeds randomness */
    text_update();
    vm_update();
    world_update();
    video_update();
    world_draw();
    effects_draw(); /* last: weather never takes the place of a character */
    persist_update();
    read_update();
    audio_update();
}

void game_commit(void) {
    if (rv_debug.error != ERR_PACK) video_commit();
    rv_debug.frame++;
}

#ifndef RV_SIM
int main(void) {
    hw_init();
    hw_step(0x7C1F); /* magenta: screen, sound and interrupts are set up */
    game_init();
    hw_step(0x7FE0); /* cyan: the game is loaded and save memory was read */
    game_update();
    hw_step(0x01FF); /* orange: the first picture is ready; only the interrupt is missing */
    for (;;) {
        hw_vsync();
        game_commit();
        game_update();
    }
}
#endif
