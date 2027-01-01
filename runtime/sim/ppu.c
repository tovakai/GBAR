/* Editor-side backend: plain memories plus a software renderer for exactly the
 * PPU subset the runtime programs (mode 0, text BGs, regular OBJ, brightness,
 * mosaic, window 0, scrolling line by line).
 * This is a simulation; mGBA remains the reference and tests compare the two. */
#include "rv.h"

u32 sim_vram[0x18000 / 4], sim_oam[256];
u16 sim_pal[512], sim_io[0x200];
static const u8 *sim_pack;
static u16 sim_key;
static u32 sim_audio; /* frames played */
static const u32 *sim_lines;
static u8 sim_sram[0x8000]; /* filled by the host before rv_boot */
static u32 screen[240 * 160];

const u8 *hw_pack(void) { return sim_pack; }
u16 hw_keys(void) { return sim_key; }
void hw_copy(void *d, const void *s, u32 n) {
    u32 *a = d; const u32 *b = s;
    for (n >>= 2; n; n--) *a++ = *b++;
}
void hw_fill(void *d, u32 v, u32 n) { u32 *a = d; for (n >>= 2; n; n--) *a++ = v; }
void hw_lines(const u32 *t) { sim_lines = t; }
void hw_save_read(void *dst, u32 off, u32 n) { u8 *d = dst; while (n--) *d++ = sim_sram[off++]; }
void hw_save_write(u32 off, const void *src, u32 n) { const u8 *s = src; while (n--) sim_sram[off++] = *s++; }
#ifdef __wasm__
void *memcpy(void *d, const void *s, size_t n) { u8 *a = d; const u8 *b = s; while (n--) *a++ = *b++; return d; }
void *memset(void *d, int c, size_t n) { u8 *a = d; while (n--) *a++ = (u8)c; return d; }
#endif

static u8 line_pix[5][240 + 16]; /* BG0..3 palette index, then OBJ */
static u8 obj_prio[240];
/* Cycles for objects in one line; an object costs its width, also where it is hidden or beyond the edge. */
#define OBJ_TIME 1210
static u32 obj_load;

static void bg_line(int n, int y) {
    u16 cnt = REG16(R_BGCNT(n));
    const u8 *tiles = VRAM + (cnt >> 2 & 3) * 0x4000;
    const u16 *sb = (const u16 *)(VRAM + (cnt >> 8 & 31) * 0x800);
    int hx = REG16(R_BGHOFS(n)) & 255, mh = cnt & 0x40 ? (REG16(R_MOSAIC) & 15) + 1 : 1, mv = cnt & 0x40 ? (REG16(R_MOSAIC) >> 4 & 15) + 1 : 1;
    int vy = (y - y % mv + REG16(R_BGVOFS(n))) & 255;
    for (int x = 0; x < 240; x++) {
        int sx = (x - x % mh + hx) & 255;
        u16 e = sb[(vy >> 3) * 32 + (sx >> 3)];
        int px = e & 0x400 ? 7 - (sx & 7) : sx & 7, py = e & 0x800 ? 7 - (vy & 7) : vy & 7;
        if (cnt & 0x80) line_pix[n][x] = tiles[(e & 0x3FF) * 64 + py * 8 + px];
        else {
            u8 b = tiles[(e & 0x3FF) * 32 + py * 4 + px / 2];
            b = px & 1 ? b >> 4 : b & 15;
            line_pix[n][x] = b ? b | (e >> 12) << 4 : 0;
        }
    }
}

static void obj_line(int y) {
    static const u8 W[3][4] = {{8, 16, 32, 64}, {16, 32, 32, 64}, {8, 8, 16, 32}};
    static const u8 H[3][4] = {{8, 16, 32, 64}, {8, 8, 16, 32}, {16, 32, 32, 64}};
    int time = OBJ_TIME;
    for (int x = 0; x < 240; x++) { line_pix[4][x] = 0; obj_prio[x] = 4; }
    for (int i = 0; i < 128; i++) {
        const u16 *o = OAMRAM + i * 4;
        if (o[0] & 0x200) continue;
        int sh = o[0] >> 14, sz = o[1] >> 14;
        if (sh == 3) continue;
        int w = W[sh][sz], h = H[sh][sz], oy = o[0] & 255, ox = o[1] & 511;
        if (ox >= 240) ox -= 512;
        if (ox + w < 0) continue;
        int row = (y - oy) & 255;
        if (row >= h) continue;
        int late = time <= 0;
        time -= w;
        if ((u32)(OBJ_TIME - time) > obj_load) obj_load = (u32)(OBJ_TIME - time);
        if (late) continue; /* no time left in this line: the console leaves out the rest */
        int mh = 1;
        if (o[0] & 0x1000) { /* as in mGBA */
            int back = y % ((REG16(R_MOSAIC) >> 12 & 15) + 1);
            mh = (REG16(R_MOSAIC) >> 8 & 15) + 1; row = back > row ? 0 : row - back;
        }
        if (o[1] & 0x2000) row = h - 1 - row;
        int prio = o[2] >> 10 & 3, tile = (o[2] & 0x3FF) + (row >> 3) * (w >> 3);
        for (int c = 0; c < w + mh - 1; c++) { /* the last mosaic block may reach past the right edge */
            int x = ox + c;
            if (x < 0 || x >= 240) continue;
            int m = mh > 1 ? c - x % mh : c; if (m < 0) m = 0; /* a block that begins before the object shows its first column */
            if (m >= w) continue;
            int cc = o[1] & 0x1000 ? w - 1 - m : m;
            u8 b = OBJ_TILES[(tile + (cc >> 3)) * 32 + (row & 7) * 4 + (cc & 7) / 2];
            b = cc & 1 ? b >> 4 : b & 15;
            if (prio >= obj_prio[x]) continue;
            /* A clear pixel still lends its priority to what is below it; so does the console. */
            if (b) line_pix[4][x] = b | (o[2] >> 12) << 4;
            if (line_pix[4][x]) obj_prio[x] = prio;
        }
    }
}

static void render(void) {
    u16 disp = REG16(R_DISPCNT), bld = REG16(R_BLDCNT);
    int evy = REG16(R_BLDY) & 31, mode = bld >> 6 & 3;
    if (evy > 16) evy = 16;
    obj_load = 0;
    for (int y = 0; y < 160; y++) {
        for (int n = 1; sim_lines && n < 4; n++) { u32 v = sim_lines[y * 3 + n - 1]; REG16(R_BGHOFS(n)) = v; REG16(R_BGVOFS(n)) = v >> 16; }
        for (int n = 0; n < 4; n++) if (disp >> (8 + n) & 1) bg_line(n, y);
        if (disp >> 12 & 1) obj_line(y);
        int win = disp >> 13 & 1, wh = REG16(R_WIN0H), wv = REG16(R_WIN0V), in_y = y >= wv >> 8 && y < (wv & 255);
        for (int x = 0; x < 240; x++) {
            int see = !win ? 0x3F : in_y && x >= wh >> 8 && x < (wh & 255) ? REG16(R_WININ) : REG16(R_WINOUT);
            int best = 4, src = 5; u16 c = PALRAM[0];
            for (int n = 0; n < 4; n++) {
                int p = REG16(R_BGCNT(n)) & 3;
                if ((disp & see << 8) >> (8 + n) & 1 && line_pix[n][x] && p < best) { best = p; src = n; c = PALRAM[line_pix[n][x]]; }
            }
            if ((disp & see << 8) >> 12 & 1 && line_pix[4][x] && obj_prio[x] <= best) { src = 4; c = PALRAM[256 + line_pix[4][x]]; }
            int r = c & 31, g = c >> 5 & 31, b = c >> 10 & 31;
            if (bld >> src & 1 && see & 0x20) {
                if (mode == 2) { r += (31 - r) * evy >> 4; g += (31 - g) * evy >> 4; b += (31 - b) * evy >> 4; }
                if (mode == 3) { r -= r * evy >> 4; g -= g * evy >> 4; b -= b * evy >> 4; }
            }
            if (disp & 0x80) r = g = b = 31;
            screen[y * 240 + x] = 0xFF000000u | (u32)(b << 3 | b >> 2) << 16 | (u32)(g << 3 | g >> 2) << 8 | (u32)(r << 3 | r >> 2);
        }
    }
}

#define EXPORT __attribute__((visibility("default")))
EXPORT void rv_boot(const u8 *p) {
    sim_pack = p;
    hw_fill(sim_vram, 0, sizeof sim_vram);
    for (u32 i = 0; i < 512; i++) sim_pal[i] = 0;
    for (u32 i = 0; i < 256; i++) sim_oam[i] = 0x02000200;
    sim_lines = NULL;
    sim_audio = AUDIO_FRAMES - 1; audio_mixed = 0;
    game_init();
}
u32 hw_audio_frame(void) { return sim_audio; }
EXPORT void rv_frame(u32 k) { sim_key = k; game_update(); game_commit(); sim_audio++; }
/* Ring of executed operations: code offset with the opcode on top, then the top of the stack. */
#define TRACE 2048
static u32 trace[TRACE][2], traced;
void hw_trace(u32 pc, u8 op, s32 top) { trace[traced % TRACE][0] = pc | (u32)op << 24; trace[traced++ % TRACE][1] = (u32)top; }
EXPORT const u32 *rv_trace(void) { return trace[0]; }
EXPORT u32 rv_traced(void) { return traced; }
EXPORT const s8 *rv_audio_ring(void) { return audio_ring[0]; }
EXPORT u32 rv_audio_mixed(void) { return audio_mixed; }
EXPORT const u32 *rv_render(void) { render(); return screen; }
/* Objects in use, and the most cycles one line of the last picture needed for them. */
EXPORT u32 rv_objects(void) { u32 n = 0; for (u32 i = 0; i < 128; i++) n += !(((const u16 *)sim_oam)[i * 4] & 0x200); return n; }
EXPORT u32 rv_object_load(void) { return obj_load; }
EXPORT const RvDebug *rv_debug_ptr(void) { return &rv_debug; }
EXPORT s32 *rv_vars_ptr(void) { return vars; }
EXPORT void rv_touch_vars(void) { vars_dirty = persist_dirty = 1; }
EXPORT u8 *rv_sram_ptr(void) { return sim_sram; }
