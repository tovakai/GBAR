/* Colour filters, flickering light, glitches, colour cycling, waves and weather. All keep running while the story goes on. */
#include "rv.h"

/* --- Colour filters --------------------------------------------------------
 * One for the scenery and one for the characters. The colours of the game are
 * kept as they are in `plain`; what reaches palette memory is computed from
 * them. The palette of the text is never touched. */
enum { F_GREY, F_INVERT, F_RED, F_GREEN, F_BLUE, F_COUNT, /* 0..16, 0..16, then 0..31 to take away */
       F_DARK = F_COUNT, F_TURN, F_ALL }; /* not chosen but computed: 0..16 and 0..2, red, green and blue trade places */
#define TEXT_PAL 240 /* the last background palette belongs to text.c */
typedef struct { u8 now[F_COUNT], from[F_COUNT], to[F_COUNT]; u16 t, n; } Filter;
static Filter filters[2];
static u8 look[2][F_ALL]; /* what is applied now */
static EWRAM_BSS u16 plain[512], shown[512];
static u8 all_shown; /* `shown` goes to palette memory in the next VBlank */

static int active(const u8 *p) { u32 n = 0; for (u32 i = 0; i < F_ALL; i++) n |= p[i]; return n != 0; }

IWRAM_CODE __attribute__((noinline)) static void apply(const u8 *p, u32 first, u32 n) {
    s32 grey = p[F_GREY], inv = p[F_INVERT], lit = 16 - p[F_DARK], turn = p[F_TURN];
    s32 mr = (31 - p[F_RED]) * lit >> 4, mg = (31 - p[F_GREEN]) * lit >> 4, mb = (31 - p[F_BLUE]) * lit >> 4;
    for (u32 i = first; i < first + n; i++) {
        u32 c = plain[i];
        s32 r = c & 31, g = c >> 5 & 31, b = c >> 10 & 31;
        if (turn == 1) { s32 k = r; r = g; g = b; b = k; } else if (turn == 2) { s32 k = b; b = g; g = r; r = k; }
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
static const u8 *look_of(u32 i) { return look[i >= 256 && !(weather_on() && i >> 4 == 16 + WEATHER_PAL)]; }
static void apply_all(void) {
    apply(look[0], 0, TEXT_PAL);
    for (u32 i = 256; i < 512; i += 16) apply(look_of(i), i, 16);
    all_shown = 1;
}

/* Every palette except that of the text goes through here. `n` colours, even. */
void video_palette(u32 first, const u16 *src, u32 n) {
    for (u32 i = 0; i < n; i++) plain[first + i] = src[i];
    const u8 *p = look_of(first);
    if (active(p)) { apply(p, first, n); src = shown + first; }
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

/* --- Flickering, darkness, glitches ------------------------------------------
 * All of them come in bursts. Two bursts never begin closer together than PERIOD
 * frames: at the slow and medium pace at most three times a second, which is the
 * usual limit for people who react to flashing light. Waits and depths vary. */
static u32 hash(u32 v);
static const u8 PERIOD[3] = {40, 20, 8};
u32 burst(u32 clock, u8 pace, u32 seed) {
    u32 p = PERIOD[pace > 2 ? 1 : pace], n = clock / p, h = hash(n * 61 + seed);
    /* One in four is left out, never two in a row and never the first. */
    if (n && h & 1 && !(hash((n - 1) * 61 + seed) & 1)) return 0;
    if (clock % p >= 2 + (h >> 8 & 0xFF) % (p / 2 - 1)) return 0;
    return 9 + (h >> 16 & 7);
}
static struct { u8 who, kind, strength, pace; u16 left; u32 clock; } flick;
static struct { u8 who; u16 left; } black;
static struct { u8 kind, strength, pace, now; u16 left; u32 clock, seed; } glitch; /* now: what this burst shows */

void video_flicker(u8 who, u8 kind, u8 strength, u8 pace, u16 frames) {
    flick.who = who; flick.kind = kind; flick.strength = strength > 16 ? 16 : strength; flick.pace = pace > 2 ? 1 : pace;
    flick.left = frames; flick.clock = 0;
}
void video_blackout(u8 who, u16 frames) { black.who = who; black.left = frames; }
void video_glitch(u8 k, u8 strength, u8 pace, u16 frames) {
    glitch.kind = k; glitch.strength = strength > 3 ? 3 : strength ? strength : 1; glitch.pace = pace > 2 ? 1 : pace;
    glitch.left = frames; glitch.clock = 0;
}
static u32 flicker_now(void) {
    if (!flick.kind) return 0;
    u32 c = flick.clock++, d;
    if (flick.kind == 1) d = burst(c, flick.pace, 3);
    else { /* darker and lighter again, evenly */
        static const u8 STEP[3] = {3, 6, 11}; /* of 512: about 3, 1 1/2 and 3/4 seconds */
        u32 a = c * STEP[flick.pace] & 511;
        d = (a < 256 ? a : 511 - a) >> 4;
        d += d >> 3;
    }
    d = (d * flick.strength + 8) >> 4;
    if (flick.left && !--flick.left) flick.kind = 0;
    return d;
}
static void glitch_update(void) {
    u32 before = glitch.now;
    glitch.now = 0;
    if (glitch.kind) {
        u32 c = glitch.clock++, b = burst(c, glitch.pace, 5), p = PERIOD[glitch.pace];
        if (b) {
            u32 h = hash(c / p + 99);
            glitch.now = glitch.kind;
            /* Together: not always everything, but always something. */
            if (glitch.kind == 7 && c >= p) glitch.now = 1 + h % 7;
            glitch.seed = hash(c / p * 64 + c % p / 3); /* a new disorder every 3 frames */
        }
        if (glitch.left && !--glitch.left) glitch.kind = 0;
    }
    if ((before | glitch.now) & 2) shadow_dirty = 1; /* puts the right blocks back first */
}
static void looks_update(void) {
    u32 flicker = flicker_now(), change = 0;
    for (u32 k = 0; k < 2; k++) {
        u32 dark = black.who >> k & 1 ? 16 : flick.who >> k & 1 ? flicker : 0;
        for (u32 i = 0; i < F_ALL; i++) {
            u8 v = i < F_COUNT ? filters[k].now[i] : i == F_DARK ? dark : glitch.now & 4 ? 1 + (glitch.clock / PERIOD[glitch.pace] & 1) : 0;
            change |= look[k][i] ^ v; look[k][i] = v;
        }
    }
    if (black.left && !--black.left) black.who = 0;
    if (change) apply_all();
}
s32 glitch_piece(u32 i) {
    if (!(glitch.now & 1)) return 0;
    u32 h = hash(glitch.seed + i);
    return h & 1 ? (s32)((h >> 8) % (glitch.strength * 16u + 1)) - glitch.strength * 8 : 0;
}
/* In VBlank, after the map of the screen: parts of it in the wrong place. */
IWRAM_CODE __attribute__((noinline)) static u32 blocks_draw(void) {
    u32 done = 0;
    int map = video_mode == MODE_EXPLORE;
    u32 tx = map ? (u32)cam_x >> 3 : 0, ty = map ? (u32)cam_y >> 3 : 0;
    for (u32 i = 0; i < 3u * glitch.strength; i++) {
        u32 h = hash(glitch.seed + 200 + i), w = 2 + (h & 7), n = 1 + (h >> 3 & 1);
        u32 x = tx + (h >> 4 & 31), y = ty + (h >> 9 & 15) + (h >> 13 & 3), from = h >> 16;
        done += n * w;
        for (u32 r = 0; r < n; r++) for (u32 k = 0; k < w; k++) {
            u32 to = ((y + r) & 31) * 32 + ((x + k) & 31), src = ((ty + (from & 15) + r) & 31) * 32 + ((tx + (from >> 5) + k) & 31);
            if (map) SB_PTR(3)[to] = shadow_map[2][src];
            else SB_PTR(2)[to] = shadow_map[1][src];
        }
    }
    return done;
}
/* Returns what it costs, in bytes copied from ROM. */
u32 effects_blocks(void) { return glitch.now & 2 ? blocks_draw() * 32 + 1000 : 0; }

static void filters_update(void) {
    for (u32 k = 0; k < 2; k++) {
        Filter *f = &filters[k];
        if (f->t >= f->n) continue;
        f->t++;
        for (u32 i = 0; i < F_COUNT; i++) {
            u8 v = (u8)(f->from[i] + (f->to[i] - f->from[i]) * (s32)f->t / (s32)f->n);
            f->now[i] = v;
        }
    }
    looks_update();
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
            apply(look[0], e[k * 2], 1);
        }
        cyc.changed = 1;
    }
}

/* --- Animated tiles --------------------------------------------------------- */
static struct { const RvTileMove *m; u8 n, at[MAX_MOVES]; u16 t[MAX_MOVES]; } moves;

void video_moves(const RvTileMove *m, u32 n) {
    moves.m = m; moves.n = n > MAX_MOVES ? MAX_MOVES : n;
    for (u32 i = 0; i < MAX_MOVES; i++) moves.at[i] = moves.t[i] = 0;
}
static void moves_update(void) {
    if (video_queue_room() < 2 * MAX_MOVES) return; /* much else on its way: all of them wait together */
    for (u32 i = 0; i < moves.n; i++) {
        const RvTileMove *m = &moves.m[i];
        if ((moves.t[i] += cyc.rate & 127) < m->frames * 16u) continue;
        moves.t[i] = 0;
        u32 now = moves.at[i] + (cyc.rate & 128 ? m->steps - 1u : 1u);
        moves.at[i] = now = now >= m->steps ? now - m->steps : now;
        video_queue(VRAM + m->first * 32, (const u8 *)at(m->o_tiles) + now * m->n_tiles * 32, m->n_tiles * 32);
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

void video_wave(u8 kind, u8 pixels, u8 size, u8 speed, u16 frames) {
    if (kind) { wave.kind = kind; wave.size = size > 2 ? 2 : size; wave.speed = speed > 2 ? 2 : speed; }
    wave.from = wave.now; wave.to = kind ? pixels * 16 : 0;
    wave.t = 0; wave.n = frames;
    if (!frames) wave.now = wave.to;
}
IWRAM_CODE __attribute__((noinline)) static void wave_lines(u32 *d, s32 hofs, u32 vofs, s32 hofs1, u32 vofs1, s32 amp, u32 phase, u32 step, s32 lo, s32 hi) {
    for (u32 y = 0; y < LINES; y++, phase += step) {
        s32 a = phase >> 8 & 127, off = a * (128 - a) * amp >> 12; /* close enough to a sine */
        off = (off + 8) >> 4;
        if (phase & 0x8000) off = -off;
        if (off < lo) off = lo;
        if (off > hi) off = hi;
        u32 v = ((u32)(hofs + off) & 0x1FF) | vofs;
        *d++ = ((u32)(hofs1 + off) & 0x1FF) | vofs1; *d++ = v; *d++ = v;
    }
}
static void torn_lines(u32 *d, s32 hofs, u32 vofs, s32 hofs1, u32 vofs1, s32 amp, u32 turn, u32 height, s32 top, s32 lo, s32 hi) {
    for (s32 y = 0, left = 0, off = 0; y < LINES; y++, left--) {
        if (!left) {
            u32 band = (u32)(y + top) / height, h = hash(band * 64 + turn + 1);
            left = (s32)(height - (u32)(y + top) % height);
            off = h & 1 ? ((s32)((h >> 8 & 0xFF) * (2u * (u32)amp + 1) >> 8) - amp) / 16 : 0;
            if (off < lo) off = lo;
            if (off > hi) off = hi;
        }
        u32 v = ((u32)(hofs + off) & 0x1FF) | vofs;
        *d++ = ((u32)(hofs1 + off) & 0x1FF) | vofs1; *d++ = v; *d++ = v;
    }
}
static void waves_draw(void) {
    if (wave.t < wave.n) { wave.t++; wave.now = (u8)(wave.from + (wave.to - wave.from) * (s32)wave.t / (s32)wave.n); }
    int broken = glitch.now & 1;
    if (!(lines_on = wave.now != 0 || broken)) return;
    static const u16 STEP[3] = {2731, 1365, 683}, SPEED[3] = {546, 1092, 2185}; /* 24, 48, 96 lines; 2, 1, 1/2 seconds */
    int map = video_mode == MODE_EXPLORE;
    s32 x = map ? cam_x : 0, y = map ? cam_y : 0, room = map ? 4 : 8, amp = wave.now;
    if (amp > room * 16) amp = room * 16; /* beyond that the other edge would come into view */
    u32 *d = lines[lines_back], c = ++wave.clock;
    u32 v = ((u32)(y - pic_y) & 0x1FF) << 16, v1 = ((u32)(y - front_y) & 0x1FF) << 16;
    s32 lo = (pic_x > front_x ? pic_x : front_x) - room, hi = (pic_x < front_x ? pic_x : front_x) + room;
    if (broken) /* here the other edge may come into view */
        torn_lines(d, x - pic_x, v, x - front_x, v1, glitch.strength * 20 * 16, glitch.seed, 4u << (glitch.seed >> 12) % 3, y < 0 ? 0 : y, -99, 99);
    else if (wave.kind == 1) wave_lines(d, x - pic_x, v, x - front_x, v1, amp, c * SPEED[wave.speed] + (u32)y * STEP[wave.size], STEP[wave.size], lo, hi);
    else torn_lines(d, x - pic_x, v, x - front_x, v1, amp, c >> (3 - wave.speed), 4u << wave.size, y < 0 ? 0 : y, lo, hi);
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
IWRAM_CODE __attribute__((noinline)) static u32 hash(u32 v) { v = v * 0x9E3779B1u; v ^= v >> 15; v *= 0x85EBCA77u; return v ^ v >> 13; }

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
/* Something takes much of each frame: weather, waves, or a filter on its way. */
int effects_busy(void) { return weather_on() || wave.now || wave.to || filters[0].t < filters[0].n || filters[1].t < filters[1].n; }
void effects_reset(void) {
    for (u32 k = 0; k < 2; k++) for (u32 i = 0; i < F_COUNT; i++) filters[k].now[i] = filters[k].to[i] = 0;
    filters[0].t = filters[0].n = filters[1].t = filters[1].n = 0;
    for (u32 k = 0; k < 2; k++) for (u32 i = 0; i < F_ALL; i++) look[k][i] = 0;
    flick.kind = black.who = glitch.kind = glitch.now = 0;
    wave.kind = wave.now = wave.to = 0; wave.t = wave.n = 0; wave.clock = 0; lines_on = 0;
    video_cycles(NULL, 0); video_moves(NULL, 0); cyc.rate = 16;
    kind = amount = 0; all_shown = 0; plain[0] = 0;
    for (u32 i = 0; i < DROPS; i++) drop_kind[i] = 0;
}
void effects_draw(void) { glitch_update(); filters_update(); cycles_update(); moves_update(); waves_draw(); weather_draw(); }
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
    /* Since version 14. What ends by itself is not kept. */
    sv_put((flick.kind && !flick.left ? flick.kind | (u32)flick.who << 2 | (u32)flick.pace << 4 | (u32)flick.strength << 6 : 0) |
           (black.left ? 0 : (u32)black.who << 11) | (glitch.kind && !glitch.left ? (u32)glitch.kind << 13 | (u32)glitch.strength << 16 | (u32)glitch.pace << 18 : 0));
    sv_put(video_slide_state());
    chars_blink_save();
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
    v = sv_get();
    video_flicker(v >> 2 & 3, v & 3, v >> 6 & 31, v >> 4 & 3, 0);
    video_blackout(v >> 11 & 3, 0);
    video_glitch(v >> 13 & 7, v >> 16 & 3, v >> 18 & 3, 0);
    video_slide_set(sv_get());
    chars_blink_load();
    looks_update();
    apply_all();
}
