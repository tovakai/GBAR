/* Saved games and persistent variables in 32 KiB battery-backed SRAM.
 *
 * Nothing stored refers to an index or an offset of one particular build. Every
 * reference is a 32-bit key derived from an authoring id, so a save survives
 * edits to the game and is refused as a whole if its place no longer exists.
 *
 * There is one more block than there are slots. A save goes to a block that no
 * slot currently uses, so losing power at any moment leaves the old one intact. */
#include "rv.h"

#define SAVE_MAGIC 0x31535652u /* "RVS1": change when the payload changes */
#define SRAM_BYTES 0x8000u
#define PERSIST_BYTES 1024u    /* two alternating copies at the start */
#define GAME_START (2 * PERSIST_BYTES)
#define MAX_BLOCK ((SRAM_BYTES - GAME_START) / 2)
#define SLOT_PERSIST 0xFFu
enum { H_CRC, H_MAGIC, H_GAME, H_SEQ, H_SLOT, H_WORDS, H_COUNT }; /* H_WORDS: payload length */

static EWRAM_BSS u32 buf[MAX_BLOCK / 4];
static u32 pos, end;
static u8 overflow;

/* --- Payload stream, used by the modules to store their own state --------- */
void sv_put(u32 v) { if (pos < end) buf[pos++] = v; else overflow = 1; }
u32 sv_get(void) { return pos < end ? buf[pos++] : 0; }

/* --- Blocks --------------------------------------------------------------- */
static u32 n_blocks(u32 slot) { return slot == SLOT_PERSIST ? 2 : hdr->save_slots + 1u; }
static u32 block_size(u32 slot) {
    return slot == SLOT_PERSIST ? PERSIST_BYTES : ((SRAM_BYTES - GAME_START) / (hdr->save_slots + 1u)) & ~3u;
}
static u32 block_at(u32 slot, u32 i) { return (slot == SLOT_PERSIST ? 0 : GAME_START) + i * block_size(slot); }

static u32 crc32(const u8 *p, u32 n) {
    static const u32 T[16] = {
        0x00000000, 0x1DB71064, 0x3B6E20C8, 0x26D930AC, 0x76DC4190, 0x6B6B51F4, 0x4DB26158, 0x5005713C,
        0xEDB88320, 0xF00F9344, 0xD6D6A3E8, 0xCB61B38C, 0x9B64C2B0, 0x86D3D2D4, 0xA00AE278, 0xBDBDF21C};
    u32 c = ~0u;
    while (n--) { c ^= *p++; c = c >> 4 ^ T[c & 15]; c = c >> 4 ^ T[c & 15]; }
    return ~c;
}

/* Reads block i into buf. Returns 1 if it is complete and belongs to this game. */
static int read_block(u32 slot, u32 i) {
    u32 at = block_at(slot, i);
    hw_save_read(buf, at, H_COUNT * 4);
    if (buf[H_MAGIC] != SAVE_MAGIC || buf[H_GAME] != hdr->game_key) return 0;
    if (buf[H_WORDS] > block_size(slot) / 4 - H_COUNT) return 0;
    hw_save_read(buf + H_COUNT, at + H_COUNT * 4, buf[H_WORDS] * 4);
    return buf[H_CRC] == crc32((const u8 *)(buf + 1), (H_COUNT - 1 + buf[H_WORDS]) * 4);
}

/* Newest valid block of `slot`, left in buf with the stream at its start, or -1.
 * With `spare`, also finds a block that holds no slot's newest save. */
static int find(u32 slot, u32 *spare, u32 *seq) {
    u32 best_seq[8] = {0}; s8 best[8];
    u32 n = n_blocks(slot), slots = slot == SLOT_PERSIST ? 1 : hdr->save_slots, top = 0;
    for (u32 s = 0; s < 8; s++) best[s] = -1;
    for (u32 i = 0; i < n; i++) {
        if (!read_block(slot, i)) continue;
        u32 s = slot == SLOT_PERSIST ? 0 : buf[H_SLOT];
        if (s >= slots) continue;
        if (buf[H_SEQ] > top) top = buf[H_SEQ];
        if (best[s] < 0 || buf[H_SEQ] > best_seq[s]) { best[s] = (s8)i; best_seq[s] = buf[H_SEQ]; }
    }
    if (spare) {
        u32 used = 0;
        for (u32 s = 0; s < slots; s++) if (best[s] >= 0) used |= 1u << best[s];
        *spare = 0;
        while (used >> *spare & 1) ++*spare;
        *seq = top + 1;
    }
    int hit = best[slot == SLOT_PERSIST ? 0 : slot];
    if (hit >= 0 && !spare) { read_block(slot, (u32)hit); pos = H_COUNT; end = H_COUNT + buf[H_WORDS]; }
    return hit;
}

static void begin(u32 slot) { pos = H_COUNT; end = block_size(slot) / 4; overflow = 0; }

/* Writes the stream to a spare block and reads it back. */
static int commit(u32 slot, u32 spare, u32 seq) {
    if (overflow) return 0;
    buf[H_MAGIC] = SAVE_MAGIC; buf[H_GAME] = hdr->game_key; buf[H_SEQ] = seq; buf[H_SLOT] = slot;
    buf[H_WORDS] = pos - H_COUNT;
    buf[H_CRC] = crc32((const u8 *)(buf + 1), (pos - 1) * 4);
    u32 crc = buf[H_CRC];
    hw_save_write(block_at(slot, spare), buf, pos * 4);
    return read_block(slot, spare) && buf[H_CRC] == crc;
}

/* --- Keys ----------------------------------------------------------------- */
/* o_keys lists, in order: variables, maps, pictures, sprites, characters, songs. */
static u32 key_base(u32 kind) {
    const u16 n[5] = {hdr->n_vars, hdr->n_maps, hdr->n_pictures, hdr->n_sprites, hdr->n_speakers};
    u32 b = 0;
    for (u32 i = 0; i < kind; i++) b += n[i];
    return b;
}
u32 key_of(u32 kind, u32 id) { return id == RV_NONE16 ? 0 : table(hdr->o_keys, key_base(kind) + id); }
u16 key_find(u32 kind, u32 key) {
    const u16 n[6] = {hdr->n_vars, hdr->n_maps, hdr->n_pictures, hdr->n_sprites, hdr->n_speakers, hdr->n_songs};
    const u32 *k = (const u32 *)at(hdr->o_keys) + key_base(kind);
    for (u32 i = 0; key && i < n[kind]; i++) if (k[i] == key) return i;
    return RV_NONE16;
}

/* --- Persistent variables -------------------------------------------------- */
/* Shared by all slots and kept when the game restarts. Stored when they change. */
static EWRAM_BSS s32 kept[MAX_PERSIST];
u8 persist_dirty;

static const u16 *persist_list(void) { return at(hdr->o_persist); }
static int is_persistent(u32 v) {
    const u16 *l = persist_list();
    for (u32 i = 0; i < hdr->n_persist; i++) if (l[i] == v) return 1;
    return 0;
}
void persist_boot(void) {
    const u16 *l = persist_list();
    for (u32 i = 0; i < hdr->n_persist; i++) kept[i] = table(hdr->o_vars, l[i]);
    if (!hdr->n_persist || find(SLOT_PERSIST, NULL, NULL) < 0) return;
    while (pos < end) {
        u16 v = key_find(KEY_VAR, sv_get()); s32 x = sv_get();
        for (u32 i = 0; i < hdr->n_persist; i++) if (l[i] == v) kept[i] = x;
    }
}
void persist_apply(void) {
    for (u32 i = 0; i < hdr->n_persist; i++) vars[persist_list()[i]] = kept[i];
}
void persist_update(void) {
    if (!persist_dirty) return;
    persist_dirty = 0;
    int changed = 0;
    for (u32 i = 0; i < hdr->n_persist; i++) {
        s32 v = vars[persist_list()[i]];
        if (v != kept[i]) { kept[i] = v; changed = 1; }
    }
    if (!changed) return;
    u32 spare, seq;
    find(SLOT_PERSIST, &spare, &seq);
    begin(SLOT_PERSIST);
    for (u32 i = 0; i < hdr->n_persist; i++) { sv_put(key_of(KEY_VAR, persist_list()[i])); sv_put(kept[i]); }
    commit(SLOT_PERSIST, spare, seq);
}

/* --- Games ----------------------------------------------------------------- */
/* The references that decide whether a save can be resumed come first. */
int save_usable(u8 slot) {
    if (slot >= hdr->save_slots || find(slot, NULL, NULL) < 0) return 0;
    return vm_check() && world_check();
}

int save_game(u8 slot) {
    u32 spare, seq;
    if (slot >= hdr->save_slots) return 0;
    find(slot, &spare, &seq);
    begin(slot);
    vm_save();
    world_save_ref();
    sv_put(rng_get());
    u32 count_at = pos, n = 0;
    sv_put(0);
    for (u32 i = 0; i < hdr->n_vars; i++) {
        if (vars[i] == (s32)table(hdr->o_vars, i) || is_persistent(i)) continue;
        sv_put(key_of(KEY_VAR, i)); sv_put(vars[i]); n++;
    }
    if (!overflow) buf[count_at] = n;
    video_save();
    text_save();
    world_save();
    audio_save();
    world_save_extra(); /* later additions go last: older saves read as zeros */
    return commit(slot, spare, seq);
}

/* Replaces the whole game state. The caller has faded the screen out. */
int load_game(u8 slot) {
    persist_update();
    if (!save_usable(slot)) return 0;
    pos = H_COUNT;
    video_reset();
    text_init();
    vm_load();
    u32 map_ref = sv_get();
    rng_set(sv_get());
    for (u32 i = 0; i < hdr->n_vars; i++) vars[i] = table(hdr->o_vars, i);
    persist_apply();
    for (u32 n = sv_get(); n && pos < end; n--) {
        u16 v = key_find(KEY_VAR, sv_get()); s32 x = sv_get();
        if (v != RV_NONE16 && !is_persistent(v)) vars[v] = x;
    }
    video_load();
    text_load();
    world_load_state(map_ref);
    audio_load();
    world_load_extra();
    video_load_done();
    return 1;
}
