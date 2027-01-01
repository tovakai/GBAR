/* Colour filters, colour cycling, waves and weather. All keep running while the story goes on. */
#include "rv.h"

/* --- Colour filters --------------------------------------------------------
 * One for the scenery and one for the characters. The colours of the game are
 * kept as they are in `plain`; what reaches palette memory is computed from
 * them. The palette of the text is never touched. */
enum { F_GREY, F_INVERT, F_RED, F_GREEN, F_BLUE, F_COUNT }; /* 0..16, 0..16, then 0..31 to take away */
#define TEXT_PAL 240 /* the last background palette belongs to text.c */
typedef struct { u8 now[F_COUNT], from[F_COUNT], to[F_COUNT]; u16 t, n; } Filter;
static Filter filters[2];
static EWRAM_BSS u16 plain[512], shown[512];
static u8 all_shown; /* `shown` goes to palette memory in the next VBlank */

static int active(const Filter *f) { u32 n = f->t < f->n; for (u32 i = 0; i < F_COUNT; i++) n |= f->now[i]; return n != 0; }

IWRAM_CODE __attribute__((noinline)) static void apply(const u8 *p, u32 first, u32 n) {
    s32 grey = p[F_GREY], inv = p[F_INVERT], mr = 31 - p[F_RED], mg = 31 - p[F_GREEN], mb = 31 - p[F_BLUE];
    for (u32 i = first; i < first + n; i++) {
        u32 c = plain[i];
        s32 r = c & 31, g = c >> 5 & 31, b = c >> 10 & 31;
        if (grey) {
            s32 l = (5 * r + 9 * g + 2 * b) >> 4;
            r += ((l - r) * grey) >> 4; g += ((l - g) * grey) >> 4; b += ((l - b) * grey) >> 4;
        }
        if (inv) { r += ((31 - 2 * r) * inv) >> 4; g += ((31 - 2 * g) * inv) >> 4; b += ((31 - 2 * b) * inv) >> 4; }
        r = (r * mr * 33 + 31) >> 10; g = (g * mg * 33 + 31) >> 10; b = (b * mb * 33 + 31) >> 10;
        shown[i] = r | g << 5 | b << 10;
    }
}
static int weather_on(void);
/* Weather belongs to the scenery, although its drops are objects. */
static const Filter *filter_of(u32 i) { return &filters[i >= 256 && !(weather_on() && i >> 4 == 16 + WEATHER_PAL)]; }
static void apply_all(void) {
    apply(filters[0].now, 0, TEXT_PAL);
    for (u32 i = 256; i < 512; i += 16) apply(filter_of(i)->now, i, 16);
    all_shown = 1;
}

/* Every palette except that of the text goes through here. `n` colours, even. */
void video_palette(u32 first, const u16 *src, u32 n) {
    for (u32 i = 0; i < n; i++) plain[first + i] = src[i];
    const Filter *f = filter_of(first);
    if (active(f)) { apply(f->now, first, n); src = shown + first; }
    video_queue(PALRAM + first, src, n * 2);
}

void video_filter(u8 targets, u8 grey, u8 invert, u16 cut, u16 frames) {
    for (u32 k = 0; k < 2; k++) {
        if (!(targets >> k & 1)) continue;
        Filter *f = &filters[k];
        f->to[F_GREY] = grey; f->to[F_INVERT] = invert;
        f->to[F_RED] = cut & 31; f->to[F_GREEN] = cut >> 5 & 31; f->to[F_BLUE] = cut >> 10 & 31;
        for (u32 i = 0; i < F_COUNT; i++) f->from[i] = f->now[i];
        f->t = 0; f->n = frames ? frames : 1;
    }
}
static void filters_update(void) {
    int change = 0;
    for (u32 k = 0; k < 2; k++) {
        Filter *f = &filters[k];
        if (f->t >= f->n) continue;
        f->t++;
        for (u32 i = 0; i < F_COUNT; i++) {
            u8 v = (u8)(f->from[i] + (f->to[i] - f->from[i]) * (s32)f->t / (s32)f->n);
            if (v != f->now[i]) { f->now[i] = v; change = 1; }
        }
    }
    if (change) apply_all();
}

/* --- Colour cycling ---------------------------------------------------------
 * Works on `plain`, so that filters see the colours that have moved. */
static struct { const RvCycle *c; u8 n, rate, changed, at[MAX_CYCLES]; u16 t[MAX_CYCLES]; } cyc;

void video_cycles(const RvCycle *c, u32 n) {
    cyc.c = c; cyc.n = n > MAX_CYCLES ? MAX_CYCLES : n; cyc.changed = 0;
    for (u32 i = 0; i < MAX_CYCLES; i++) cyc.at[i] = cyc.t[i] = 0;
}
void video_cycle_speed(u8 rate) { cyc.rate = rate; }
static void cycles_update(void) {
    for (u32 i = 0; i < cyc.n; i++) {
        const RvCycle *c = &cyc.c[i];
        if ((cyc.t[i] += cyc.rate & 127) < c->frames * 16u) continue;
        cyc.t[i] = 0;
        u32 now = cyc.at[i] + (cyc.rate & 128 ? 1u : c->n_colors - 1u);
        cyc.at[i] = now = now >= c->n_colors ? now - c->n_colors : now;
        const u16 *colors = at(c->o_colors); const u8 *e = at(c->o_entries);
        for (u32 k = 0; k < c->n_entries; k++) {
            u32 from = e[k * 2 + 1] + now;
            plain[e[k * 2]] = colors[from >= c->n_colors ? from - c->n_colors : from];
            apply(filters[0].now, e[k * 2], 1);
        }
        cyc.changed = 1;
    }
}
/* In VBlank. */
void effects_cycles(void) {
    if (!cyc.changed) return;
    cyc.changed = 0;
    for (u32 i = 0; i < cyc.n; i++) {
        const u8 *e = at(cyc.c[i].o_entries);
        for (u32 k = 0; k < cyc.c[i].n_entries; k++) PALRAM[e[k * 2]] = shown[e[k * 2]];
    }
}

/* --- Waves ------------------------------------------------------------------
 * Every line of the picture or map gets its own position. Objects and text stay straight. */
static struct { u8 kind, size, speed, from, to, now; u16 t, n; u32 clock; } wave; /* strength in 1/16 pixels */
static u32 lines[2][LINES * 3]; /* one on screen, one being drawn */
static u8 lines_back, lines_on;
static u32 hash(u32 v);

void video_wave(u8 kind, u8 pixels, u8 size, u8 speed, u16 frames) {
    if (kind) { wave.kind = kind; wave.size = size > 2 ? 2 : size; wave.speed = speed > 2 ? 2 : speed; }
    wave.from = wave.now; wave.to = kind ? pixels * 16 : 0;
    wave.t = 0; wave.n = frames;
    if (!frames) wave.now = wave.to;
}
IWRAM_CODE __attribute__((noinline)) static void wave_lines(u32 *d, s32 hofs, u32 vofs, s32 amp, u32 phase, u32 step, s32 lo, s32 hi) {
    for (u32 y = 0; y < LINES; y++, phase += step) {
        s32 a = phase >> 8 & 127, off = a * (128 - a) * amp >> 12; /* close enough to a sine */
        off = (off + 8) >> 4;
        if (phase & 0x8000) off = -off;
        if (off < lo) off = lo;
        if (off > hi) off = hi;
        u32 v = ((u32)(hofs + off) & 0x1FF) | vofs;
        *d++ = v; *d++ = v; *d++ = v;
    }
}
static void torn_lines(u32 *d, s32 hofs, u32 vofs, s32 amp, u32 turn, u32 height, s32 top, s32 lo, s32 hi) {
    for (s32 y = 0, left = 0, off = 0; y < LINES; y++, left--) {
        if (!left) {
            u32 band = (u32)(y + top) / height, h = hash(band * 64 + turn + 1);
            left = (s32)(height - (u32)(y + top) % height);
            off = h & 1 ? ((s32)((h >> 8 & 0xFF) * (2u * (u32)amp + 1) >> 8) - amp) / 16 : 0;
            if (off < lo) off = lo;
            if (off > hi) off = hi;
        }
        u32 v = ((u32)(hofs + off) & 0x1FF) | vofs;
        *d++ = v; *d++ = v; *d++ = v;
    }
}
static void waves_draw(void) {
    if (wave.t < wave.n) { wave.t++; wave.now = (u8)(wave.from + (wave.to - wave.from) * (s32)wave.t / (s32)wave.n); }
    if (!(lines_on = wave.now != 0)) return;
    static const u16 STEP[3] = {2731, 1365, 683}, SPEED[3] = {546, 1092, 2185}; /* 24, 48, 96 lines; 2, 1, 1/2 seconds */
    int map = video_mode == MODE_EXPLORE;
    s32 x = map ? cam_x : 0, y = map ? cam_y : 0, room = map ? 4 : 8, amp = wave.now;
    if (amp > room * 16) amp = room * 16; /* beyond that the other edge would come into view */
    u32 v = ((u32)(y - shake_y) & 0x1FF) << 16, c = ++wave.clock;
    s32 lo = shake_x - room, hi = shake_x + room;
    if (wave.kind == 1) wave_lines(lines[lines_back], x - shake_x, v, amp, c * SPEED[wave.speed] + (u32)y * STEP[wave.size], STEP[wave.size], lo, hi);
    else torn_lines(lines[lines_back], x - shake_x, v, amp, c >> (3 - wave.speed), 4u << wave.size, y < 0 ? 0 : y, lo, hi);
}
/* In VBlank. */
void effects_lines(void) {
    hw_lines(lines_on ? lines[lines_back] : NULL);
    if (lines_on) lines_back ^= 1;
}

/* --- Weather ---------------------------------------------------------------
 * Drops use the last tiles and the last palette of walking characters. The
 * compiler keeps these free in games that have weather. */
#define DROPS 48
#define FALL 176 /* height of the way down, in pixels */
static u8 kind, amount, drop_kind[DROPS];
static u16 drop_way[DROPS];
static u32 clock;
static const u16 WEATHER_COLORS[16] = {0, 0x7F39, 0x6A52, 0x7FFF, 0x77BD, 0x5EF7, 0x6E9F, 0x55BE, 0x3CDA, 0x03BF, 0x01DF, 0x00D6};
#define W_TILES 11
static const u32 WEATHER_TILES[W_TILES][8] = {
    {0x00000020, 0x00000020, 0x00000010, 0x00000010, 0x00000001, 0x00000001, 0x00000001, 0}, /* rain */
    {0, 0, 0x00000020, 0x00000020, 0x00000002, 0, 0, 0},
    {0, 0x00003400, 0x00034330, 0x00033334, 0x00043333, 0x00003340, 0, 0}, /* snow */
    {0, 0, 0x00003400, 0x00043340, 0x00003400, 0, 0, 0},
    {0, 0, 0x00000500, 0x00005450, 0x00000500, 0, 0, 0},
    {0, 0x00006600, 0x00066760, 0x00067770, 0x00007800, 0, 0, 0}, /* petals */
    {0, 0x00000600, 0x00006760, 0x00006770, 0x00000780, 0x00000080, 0, 0},
    {0, 0, 0x00066000, 0x00677760, 0x00008776, 0, 0, 0},
    {0, 0, 0x00660000, 0x00776000, 0x00087600, 0x00000800, 0, 0},
    {0, 0, 0x00000A00, 0x0000A9A0, 0x00000A00, 0, 0, 0}, /* embers */
    {0, 0, 0, 0x0000BA00, 0x00000B00, 0, 0, 0},
};
static int weather_on(void) {
    if (kind) return 1;
    for (u32 i = 0; i < DROPS; i++) if (drop_kind[i]) return 1;
    return 0;
}
static u32 hash(u32 v) { v = v * 0x9E3779B1u; v ^= v >> 15; v *= 0x85EBCA77u; return v ^ v >> 13; }

static void weather_art(void) {
    video_queue(OBJ_TILES + WEATHER_TILE * 32, WEATHER_TILES, sizeof WEATHER_TILES);
    video_palette(256 + WEATHER_PAL * 16, WEATHER_COLORS, 16);
}
void video_weather(u8 k, u8 n) {
    kind = n ? k : 0; amount = n > DROPS ? DROPS : n;
    if (kind) weather_art();
}
static void weather_draw(void) {
    if (!weather_on()) return;
    clock++;
    s32 cx = video_mode == MODE_EXPLORE ? cam_x : 0, cy = video_mode == MODE_EXPLORE ? cam_y : 0;
    for (u32 i = 0; i < DROPS; i++) {
        /* Speed in 1/16 pixels per frame: rain, snow, petals, embers. */
        static const u8 SPEED[5] = {16, 88, 9, 12, 10}, SPREAD[5] = {1, 32, 10, 8, 12};
        u32 h = hash(i + 1), k = drop_kind[i] ? drop_kind[i] : kind ? kind : 1;
        u32 path = (h >> 8 & 0xFFF) + clock * (SPEED[k] + (h >> 20) % SPREAD[k]), way = path / (FALL * 16);
        if ((u16)way != drop_way[i]) { drop_way[i] = (u16)way; drop_kind[i] = i < amount ? kind : 0; } /* come and go out of sight */
        k = drop_kind[i];
        if (!k) continue;
        s32 y = (s32)(path % (FALL * 16)) >> 4, x = (s32)(hash(h + way) & 0xFF);
        u32 tile, turn = clock + (h & 63);
        static const s8 SWAY[16] = {0, 2, 4, 5, 6, 5, 4, 2, 0, -2, -4, -5, -6, -5, -4, -2};
        if (k == 1) { tile = h & 1; x -= y >> 2; }
        else if (k == 2) { tile = 2 + h % 3; x += SWAY[turn >> 3 & 15]; }
        else if (k == 3) { tile = 5 + (turn >> 4 & 3); x += SWAY[turn >> 3 & 15] + (y >> 1); }
        else { tile = 9 + (turn >> 3 & 1); x += SWAY[turn >> 2 & 15]; y = FALL - y; }
        x = ((x - cx) & 0xFF) - 8;
        y = (y - cy) % FALL; if (y < 0) y += FALL;
        video_obj(x, y - 8, 0, 0, (WEATHER_TILE + tile) | 1 << 10 | WEATHER_PAL << 12);
    }
}

/* --- Together -------------------------------------------------------------- */
void effects_reset(void) {
    for (u32 k = 0; k < 2; k++) for (u32 i = 0; i < F_COUNT; i++) filters[k].now[i] = filters[k].to[i] = 0;
    filters[0].t = filters[0].n = filters[1].t = filters[1].n = 0;
    wave.kind = wave.now = wave.to = 0; wave.t = wave.n = 0; wave.clock = 0; lines_on = 0;
    video_cycles(NULL, 0); cyc.rate = 16;
    kind = amount = 0; all_shown = 0; plain[0] = 0;
    for (u32 i = 0; i < DROPS; i++) drop_kind[i] = 0;
}
void effects_draw(void) { filters_update(); cycles_update(); waves_draw(); weather_draw(); }
/* Returns the bytes copied. */
u32 effects_commit(void) {
    if (!all_shown) return 0;
    all_shown = 0;
    hw_copy(PALRAM, shown, TEXT_PAL * 2);
    hw_copy(PALRAM + 256, shown + 256, 512);
    return TEXT_PAL * 2 + 512;
}
/* Last in a saved game: older ones read as zeros, which means no effects. */
void effects_save(void) {
    for (u32 k = 0; k < 2; k++) {
        const u8 *p = filters[k].to;
        sv_put(p[F_GREY] | (u32)p[F_INVERT] << 5 | (u32)p[F_RED] << 10 | (u32)p[F_GREEN] << 15 | (u32)p[F_BLUE] << 20);
    }
    sv_put(kind | (u32)amount << 8);
    sv_put(wave.kind | (u32)wave.to << 8 | (u32)wave.size << 16 | (u32)wave.speed << 20 | (u32)(cyc.rate ^ 16) << 24);
}
void effects_load(void) {
    for (u32 k = 0; k < 2; k++) {
        u32 v = sv_get();
        for (u32 i = 0; i < F_COUNT; i++) filters[k].now[i] = filters[k].to[i] = v >> (5 * i) & 31;
    }
    u32 v = sv_get();
    video_weather((u8)v, (u8)(v >> 8));
    for (u32 i = 0; i < amount; i++) drop_kind[i] = kind;
    v = sv_get();
    video_wave(v & 0xFF ? v & 0xFF : 0, 0, v >> 16 & 15, v >> 20 & 15, 0);
    wave.now = wave.to = v >> 8 & 0xFF;
    cyc.rate = (u8)(v >> 24) ^ 16;
    apply_all();
}
