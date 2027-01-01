/* Colour filters and weather. Both keep running while the story goes on. */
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
    kind = amount = 0; all_shown = 0; plain[0] = 0;
    for (u32 i = 0; i < DROPS; i++) drop_kind[i] = 0;
}
void effects_draw(void) { filters_update(); weather_draw(); }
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
}
void effects_load(void) {
    for (u32 k = 0; k < 2; k++) {
        u32 v = sv_get();
        for (u32 i = 0; i < F_COUNT; i++) filters[k].now[i] = filters[k].to[i] = v >> (5 * i) & 31;
    }
    u32 v = sv_get();
    video_weather((u8)v, (u8)(v >> 8));
    for (u32 i = 0; i < amount; i++) drop_kind[i] = kind;
    apply_all();
}
