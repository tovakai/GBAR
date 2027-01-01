/* Display composition, VBlank transfer queue, fades and standing sprites. */
#include "rv.h"

u8 video_mode;
s16 cam_x, cam_y;
EWRAM_BSS u16 shadow_map[3][1024];
u8 shadow_dirty;

/* --- VBlank transfer queue ---------------------------------------------- */
#define QUEUE 48
/* Budget in bytes copied from ROM (6 cycles per word). EWRAM costs 8 cycles per
 * word and is charged 4/3. Verified by the VBlank stress test. */
#define VBLANK_BYTES 46000
#define EWRAM_COST(n) ((n) + (n) / 3)
static struct { u8 *dst; const u8 *src; u32 bytes; } queue[QUEUE];
static u8 q_head, q_count;

void video_queue(void *dst, const void *src, u32 bytes) {
    if (q_count == QUEUE) { /* never drop: pay the cost immediately instead */
        hw_copy(dst, src, bytes);
        return;
    }
    u32 i = (q_head + q_count++) % QUEUE;
    queue[i].dst = dst; queue[i].src = src; queue[i].bytes = (bytes + 3) & ~3u;
}

int video_queue_room(void) { return QUEUE - q_count; }

static void queue_flush(u32 budget) {
    while (q_count && budget) {
        u32 n = queue[q_head].bytes;
        if (n > budget) n = budget;
        hw_copy(queue[q_head].dst, queue[q_head].src, n);
        budget -= n;
        if (n == queue[q_head].bytes) { q_head = (q_head + 1) % QUEUE; q_count--; }
        else { queue[q_head].dst += n; queue[q_head].src += n; queue[q_head].bytes -= n; }
    }
}

/* --- Objects ------------------------------------------------------------- */
static u16 oam[128 * 4];
static u8 n_obj;
s8 shake_x, shake_y;
s8 pic_x, pic_y, front_x, front_y;
static s8 text_x, text_y; /* the same for the text */
static u16 mosaic; /* object attribute while the screen turns to pixels */

void video_obj(s32 x, s32 y, u16 a0, u16 a1, u16 a2) {
    x += front_x; y += front_y;
    if (n_obj >= 128 || x <= -64 || x >= 240 || y <= -64 || y >= 160) return;
    u16 *o = oam + n_obj++ * 4;
    o[0] = a0 | mosaic | (y & 0xFF); o[1] = a1 | (x & 0x1FF); o[2] = a2;
}

/* --- Standing characters -------------------------------------------------- */
#define CHAR_TILE0 256
#define CHAR_TILES 192
#define CHAR_PAL0 12
static struct {
    const RvSprite *spr;
    u16 id, sprite;
    s16 x, y, x0, y0, x1, y1;
    u16 t, frames;
    u8 layer, used;
    u8 blink, off;     /* 1 + pace while flickering; now invisible or the other picture */
    u8 eyes, mouth;    /* looks now in VRAM */
    u8 lid, talk;      /* step of a blink, frames until the mouth moves on */
    u16 wake;          /* frames until the next blink */
    u32 seed;
    u16 other, clock, left; /* its sprite, NONE invisible; time; frames to go, 0 = no end */
} chars[MAX_CHARS];

void chars_reset(void) { for (u32 i = 0; i < MAX_CHARS; i++) chars[i].used = 0; }

static int char_find(u16 id) {
    for (u32 i = 0; i < MAX_CHARS; i++) if (chars[i].used && chars[i].id == id) return (int)i;
    return -1;
}

/* Puts a picture on screen without making it the character's own. */
static void char_draw(int i, u16 sprite) {
    if (sprite >= hdr->n_sprites) { rv_debug.error = ERR_BAD_REF; return; }
    const RvSprite *s = at(table(hdr->o_sprites, sprite));
    chars[i].spr = s; chars[i].eyes = chars[i].mouth = chars[i].lid = chars[i].talk = 0;
    video_queue(OBJ_TILES + (CHAR_TILE0 + i * CHAR_TILES) * 32, at(s->o_tiles), s->n_tiles * 32);
    video_palette(256 + (CHAR_PAL0 + i) * 16, at(s->o_palette), 16);
}

static void char_art(int i, u16 sprite) {
    chars[i].sprite = sprite;
    if (!chars[i].off || chars[i].other == RV_NONE16) char_draw(i, sprite); /* else when the other one goes */
}

static void blink_set(u32 i, int off) {
    if (chars[i].off == off) return;
    chars[i].off = off;
    if (chars[i].other != RV_NONE16) char_draw((int)i, off ? chars[i].other : chars[i].sprite);
}
void chars_blink(u16 id, u16 sprite, u8 pace, u16 frames) {
    for (u32 i = 0; i < MAX_CHARS; i++) {
        if (!chars[i].used || (id != RV_NONE16 && chars[i].id != id)) continue;
        blink_set(i, 0);
        chars[i].blink = pace > 2 ? 0 : pace + 1;
        chars[i].other = sprite; chars[i].clock = 0; chars[i].left = frames;
    }
}
static void blink_update(u32 i) {
    if (!chars[i].blink) return;
    blink_set(i, burst(chars[i].clock++, chars[i].blink - 1, i + 7) != 0);
    if (chars[i].left && !--chars[i].left) { blink_set(i, 0); chars[i].blink = 0; }
}
/* Only what goes on without an end. */
void chars_blink_save(void) {
    u32 n = 0;
    for (u32 i = 0; i < MAX_CHARS; i++) n += chars[i].used && chars[i].blink && !chars[i].left;
    sv_put(n);
    for (u32 i = 0; i < MAX_CHARS; i++) {
        if (!chars[i].used || !chars[i].blink || chars[i].left) continue;
        sv_put(key_of(KEY_CHARACTER, chars[i].id));
        sv_put(chars[i].other == RV_NONE16 ? 0 : key_of(KEY_SPRITE, chars[i].other));
        sv_put(chars[i].blink);
    }
}
void chars_blink_load(void) {
    u32 n = sv_get();
    for (u32 i = 0; i < n && i < MAX_CHARS; i++) {
        u16 id = key_find(KEY_CHARACTER, sv_get()); u32 key = sv_get(), pace = sv_get();
        u16 other = key ? key_find(KEY_SPRITE, key) : RV_NONE16;
        if (id != RV_NONE16 && pace && (!key || other != RV_NONE16)) chars_blink(id, other, pace - 1, 0);
    }
}

void chars_show(u16 id, u16 sprite, s16 x, s16 y, u8 layer, u16 frames, s16 dx) {
    int i = char_find(id);
    for (int k = 0; i < 0 && k < MAX_CHARS; k++) if (!chars[k].used) i = k;
    if (i < 0) { rv_debug.error = ERR_NO_SLOT; return; }
    chars[i].used = 1; chars[i].id = id; chars[i].layer = layer;
    chars[i].x = chars[i].x1 = x; chars[i].y = chars[i].y1 = y;
    chars[i].t = chars[i].frames = 0; chars[i].blink = chars[i].off = 0;
    char_art(i, sprite);
    if (frames) { chars[i].x = x + dx; chars_move(id, x, y, frames); }
}

void chars_hide(u16 id) {
    if (id == RV_NONE16) { chars_reset(); return; }
    int i = char_find(id);
    if (i >= 0) chars[i].used = 0;
}

void chars_expression(u16 id, u16 sprite) {
    int i = char_find(id);
    if (i >= 0) char_art(i, sprite);
}

void chars_layer(u16 id, u8 layer) {
    int i = char_find(id);
    if (i >= 0) chars[i].layer = layer;
}

void chars_move(u16 id, s16 x, s16 y, u16 frames) {
    int i = char_find(id);
    if (i < 0) return;
    chars[i].x0 = chars[i].x; chars[i].y0 = chars[i].y;
    chars[i].x1 = x; chars[i].y1 = y;
    chars[i].t = 0; chars[i].frames = frames;
    if (!frames) { chars[i].x = x; chars[i].y = y; }
}

int chars_moving(void) {
    for (u32 i = 0; i < MAX_CHARS; i++) if (chars[i].used && chars[i].frames) return 1;
    return 0;
}

/* --- Faces: blinking eyes and talking mouths ------------------------------- */
#define LID 3 /* frames for each step of a blink; the last one stays longer */
static u32 chance(u32 i, u32 n) { /* its own, so that the story's numbers do not depend on who is there */
    chars[i].seed = chars[i].seed * 1103515245u + 12345u + i;
    return (chars[i].seed >> 16 & 0x7FFF) % n;
}
static void face_update(u32 i) {
    if (!chars[i].spr->o_face) return;
    const RvFace *f = at(chars[i].spr->o_face);
    u32 eyes = 0, mouth = chars[i].mouth, room = 2 * MAX_MOVES;
    if (f->eyes > 1) {
        u32 top = f->eyes - 1, steps = 2 * top + 1, t = chars[i].lid / LID;
        if (chars[i].lid) { /* opens the way it closed */
            eyes = t < top ? t + 1 : t == top ? top : steps - t;
            if (++chars[i].lid >= steps * LID) chars[i].lid = 0;
        } else if (!chars[i].wake) { chars[i].wake = 90 + chance(i, 200); }
        else if (!--chars[i].wake) chars[i].lid = 1;
    }
    if (text_talking() != chars[i].id || f->mouth < 2) { mouth = 0; chars[i].talk = 0; }
    else if (!chars[i].talk) { /* another look, never the same twice */
        mouth = mouth + 1 + chance(i, f->mouth - 1);
        if (mouth >= f->mouth) mouth -= f->mouth;
        chars[i].talk = 4 + chance(i, 3);
    } else chars[i].talk--;
    if (eyes == chars[i].eyes && mouth == chars[i].mouth) return;
    for (u32 k = 0; k < f->n_parts; k++) room += f->parts[k].n_runs;
    if (video_queue_room() < (int)room) return; /* in the next frame */
    for (u32 k = 0; k < f->n_parts; k++) {
        const RvFacePart *p = &f->parts[k];
        if ((p->by == 0 && eyes == chars[i].eyes) || (p->by == 1 && mouth == chars[i].mouth)) continue;
        const u8 *from = (const u8 *)at(p->o_tiles) + (p->by == 0 ? eyes : p->by == 1 ? mouth : eyes * f->mouth + mouth) * p->n_tiles * 32;
        const u16 *run = at(p->o_runs);
        for (u32 r = 0; r < p->n_runs; r++, run += 2) {
            video_queue(OBJ_TILES + (CHAR_TILE0 + i * CHAR_TILES + run[0]) * 32, from, run[1] * 32u);
            from += run[1] * 32;
        }
    }
    chars[i].eyes = eyes; chars[i].mouth = mouth;
}

static void chars_update(void) {
    for (u32 i = 0; i < MAX_CHARS; i++) {
        if (chars[i].used) { blink_update(i); face_update(i); }
        if (!chars[i].used || !chars[i].frames) continue;
        s32 t = ++chars[i].t, n = chars[i].frames;
        /* ease-out: 1-(1-t)^2 in 8-bit fixed point */
        s32 u = 256 - t * 256 / n, e = 256 - ((u * u) >> 8);
        chars[i].x = chars[i].x0 + (((chars[i].x1 - chars[i].x0) * e) >> 8);
        chars[i].y = chars[i].y0 + (((chars[i].y1 - chars[i].y0) * e) >> 8);
        if (t >= n) { chars[i].x = chars[i].x1; chars[i].y = chars[i].y1; chars[i].frames = 0; }
    }
}

static void chars_draw(void) {
    u32 prio = video_mode == MODE_EXPLORE ? 1 : 2; /* before the picture, behind the weather */
    for (int layer = 3; layer >= 0; layer--)
        for (int i = MAX_CHARS - 1; i >= 0; i--) {
            if (!chars[i].used || chars[i].layer != layer) continue;
            const RvSprite *s = chars[i].spr;
            if (!s || (chars[i].off && chars[i].other == RV_NONE16)) continue;
            s32 ox = chars[i].x - s->w / 2, oy = chars[i].y - s->h;
            for (u32 p = 0; p < s->n_pieces; p++) {
                const RvPiece *q = &s->pieces[p];
                video_obj(ox + q->x + glitch_piece(i * 8 + (u32)(q->y >> 4 & 7)), oy + q->y, q->shape << 14, q->size << 14,
                          (CHAR_TILE0 + i * CHAR_TILES + q->tile) | prio << 10 | (CHAR_PAL0 + i) << 12);
            }
        }
}

/* --- Screen effects ------------------------------------------------------- */
static struct { u16 t, n; u8 in, white, level, style; } fade;
static struct { u16 t, n; } flash;
static struct { u16 t; u8 mag, both; } shake, text_shake; /* both: the text moves with the picture */

void video_fade(u8 in, u8 look, u16 frames) {
    fade.in = in; fade.white = look & 1; fade.style = look >> 4; fade.t = 0; fade.n = frames;
    if (!frames) fade.level = in ? 0 : 16;
}
int video_fading(void) { return fade.t < fade.n; }
void video_flash(u16 frames) { flash.t = flash.n = frames; }
void video_shake(u8 how, u16 frames) {
    u32 mag = how & 15, on = how >> 4;
    if (on != 1) { shake.mag = mag; shake.t = mag ? frames : 0; }
    if (on) { text_shake.mag = mag; text_shake.t = mag ? frames : 0; }
    text_shake.both = on == 2;
}
static struct { u8 from, to, now, vertical; u16 t, n, hold; } slide;
void video_slide(u8 pixels, u8 vertical, u16 frames, u16 hold) {
    if (pixels) slide.vertical = vertical;
    slide.from = slide.now; slide.to = pixels; slide.t = 0; slide.n = frames; slide.hold = pixels ? hold : 0;
    if (!frames) slide.now = pixels;
}
/* For saved games: what stays. */
u32 video_slide_state(void) { return slide.hold ? 0 : slide.to | (u32)slide.vertical << 8; }
void video_slide_set(u32 v) { video_slide((u8)v, v >> 8 & 1, 0, 0); }
static s8 within(s32 v, s32 room) { return (s8)(v < -room ? -room : v > room ? room : v); }
/* The picture goes one way, everything before it the other. */
static void slide_update(void) {
    if (slide.t < slide.n) { slide.t++; slide.now = (u8)(slide.from + (slide.to - slide.from) * (s32)slide.t / (s32)slide.n); }
    else if (slide.hold && !--slide.hold) { slide.from = slide.now; slide.to = 0; slide.t = 0; if (!slide.n) slide.now = 0; }
    pic_x = front_x = shake_x; pic_y = front_y = shake_y;
    if (!slide.now) return;
    s32 back = slide.now >> 1, front = slide.now - back;
    if (slide.vertical) { pic_y = within(shake_y - back, 8); front_y = within(shake_y + front, 8); return; }
    s32 room = video_mode == MODE_EXPLORE ? 4 : 8; /* see stream() in world.c */
    pic_x = within(shake_x - back, room); front_x = within(shake_x + front, room);
}
static s8 tremble(u32 r, u32 mag) { return (s8)((r & 0xFF) % (2u * mag + 1)) - (s8)mag; }

static void effects_update(void) {
    if (fade.t < fade.n) {
        fade.t++;
        u32 l = 16u * fade.t / fade.n;
        fade.level = fade.in ? 16 - l : l;
    }
    if (flash.t) flash.t--;
    shake_x = shake_y = 0;
    if (shake.t) {
        shake.t--;
        u32 r = rng_next();
        shake_x = tremble(r, shake.mag); shake_y = tremble(r >> 8, shake.mag);
    }
    text_x = text_y = 0;
    if (text_shake.t) {
        text_shake.t--;
        if (text_shake.both) { text_x = shake_x; text_y = shake_y; }
        else { u32 r = rng_next(); text_x = tremble(r, text_shake.mag); text_y = tremble(r >> 8, text_shake.mag); }
    }
    slide_update();
}

/* After a load the screen stays dark while the queue fills VRAM, then returns
 * to the brightness it was saved with. */
static struct { u8 hold, level, white; u16 picture; } resume;

/* --- Mode switching ------------------------------------------------------- */
static u16 picture;

/* Picture tiles are unpacked into EWRAM, a part in each frame, and then copied in one go at the end of a commit. They are
 * numbered from the top of the screen down, so the copy stays ahead of the beam where it goes on after VBlank. */
#define PICTURE_BYTES (600 * 64)
#define UNPACK_WORK 20000 /* in each frame, about 4 cycles each: a plain byte is 4, a repeated one 1 to 3, every step 16; half with effects */
static EWRAM_BSS u32 unpacked[PICTURE_BYTES / 4];
static struct { const u8 *src; u8 *out, *end; u32 plain, same, back; u16 id; } unpack;
static struct { const void *src; u32 bytes; } whole;

IWRAM_CODE __attribute__((noinline)) static void unpack_run(s32 work) {
    const u8 *s = unpack.src;
    u8 *d = unpack.out, *stop = unpack.end;
    u32 plain = unpack.plain, same = unpack.same, back = unpack.back, v;
    while (work > 0) {
        v = (u32)work >> 2; if (v > plain) v = plain;
        plain -= v; work -= (s32)v * 4 + 16;
        for (u8 *to = d + v; d < to;) *d++ = *s++;
        if (plain || d == stop) break;
        if (same & 0x80000000u) { /* the repetition after the plain bytes: first its distance, then the rest of its length */
            back = s[0] | (u32)s[1] << 8; s += 2;
            same &= 15;
            if (same == 15) do { v = *s++; same += v; } while (v == 255);
            same += 4;
        }
        v = same; if (work < (s32)(v * 3)) v = work < 24 ? 0 : (u32)work / 3; /* the rest in the next frame */
        same -= v;
        u8 *to = d + v;
        const u8 *from = d - back;
        if (v >= 8 && (back <= 2 || !(back & 3))) { /* whole words: one colour, two in turn, or rows of pixels again */
            while ((u32)d & 3) *d++ = *from++;
            u32 *w = (u32 *)d, *last = (u32 *)(to - 3);
            if (back <= 2) {
                u32 c = back == 1 ? d[-1] * 0x01010101u : (d[-2] | (u32)d[-1] << 8) * 0x10001u;
                while (w < last) *w++ = c;
            } else {
                const u32 *f = (const u32 *)(d - back);
                while (w < last) *w++ = *f++;
            }
            d = (u8 *)w; from = d - back;
            work -= (s32)v;
        } else work -= (s32)v * 3;
        while (d < to) *d++ = *from++;
        if (same || d == stop) break;
        plain = *s++;
        same = (plain & 15) | 0x80000000u;
        plain >>= 4;
        if (plain == 15) do { v = *s++; plain += v; } while (v == 255);
    }
    unpack.src = s; unpack.out = d; unpack.plain = plain; unpack.same = same; unpack.back = back;
}
int video_ready(u16 id) {
    if (id >= hdr->n_pictures) return 1;
    const RvPicture *p = at(table(hdr->o_pictures, id));
    if (!p->packed) return 1;
    if (unpack.id != id) {
        if (whole.bytes && whole.src == unpacked) return 0; /* the one before has yet to be copied */
        unpack.id = id; unpack.src = at(p->o_tiles); unpack.out = (u8 *)unpacked; unpack.end = unpack.out + p->n_tiles * 64;
        unpack.plain = unpack.same = 0;
    }
    return unpack.out == unpack.end;
}

void video_picture(u16 id) {
    if (id != RV_NONE16 && id >= hdr->n_pictures) { rv_debug.error = ERR_BAD_REF; id = RV_NONE16; }
    video_mode = MODE_NARRATIVE;
    picture = rv_debug.picture = id;
    video_moves(NULL, 0);
    whole.bytes = 0;
    if (id == RV_NONE16) { video_cycles(NULL, 0); return; }
    const RvPicture *p = at(table(hdr->o_pictures, id));
    video_palette(0, at(p->o_palette), p->n_colors);
    video_cycles(at(p->o_cycles), p->n_cycles);
    whole.src = p->packed ? (const void *)unpacked : at(p->o_tiles); whole.bytes = p->n_tiles * 64;
    const u16 *m = at(p->o_map);
    for (u32 y = 0; y < 20; y++)
        for (u32 x = 0; x < 30; x++) shadow_map[1][y * 32 + x] = m[y * 30 + x];
    /* Shake shows up to 8px beyond the edge; repeat the border tiles there. */
    for (u32 y = 0; y < 32; y++) {
        u32 sy = y < 20 ? y : y < 26 ? 19 : 0;
        u16 *row = shadow_map[1] + y * 32;
        if (y >= 20) for (u32 x = 0; x < 30; x++) row[x] = shadow_map[1][sy * 32 + x];
        row[30] = row[29];
        row[31] = row[0];
    }
    shadow_dirty = 1;
}

void video_set_explore(void) {
    video_mode = MODE_EXPLORE;
    picture = rv_debug.picture = RV_NONE16;
    whole.bytes = 0;
}

void video_reset(void) {
    q_count = 0; whole.bytes = 0; unpack.id = RV_NONE16; unpack.out = unpack.end = NULL;
    chars_reset();
    effects_reset();
    video_mode = MODE_NARRATIVE;
    picture = rv_debug.picture = RV_NONE16;
    fade.t = fade.n = 0; fade.level = 0;
    flash.t = shake.t = text_shake.t = 0;
    slide.now = slide.to = 0; slide.t = slide.n = slide.hold = 0;
    cam_x = cam_y = 0;
    resume.hold = 0; resume.picture = RV_NONE16;
    PALRAM[0] = 0;
}

void video_save(void) {
    sv_put(video_mode | (u32)fade.level << 8 | (u32)fade.white << 16);
    sv_put(key_of(KEY_PICTURE, picture));
    u32 n = 0;
    for (u32 i = 0; i < MAX_CHARS; i++) n += chars[i].used;
    sv_put(n);
    for (u32 i = 0; i < MAX_CHARS; i++) {
        if (!chars[i].used) continue;
        sv_put(key_of(KEY_CHARACTER, chars[i].id));
        sv_put(key_of(KEY_SPRITE, chars[i].sprite));
        sv_put((u16)chars[i].x1 | (u32)(u16)chars[i].y1 << 16); /* movement is finished */
        sv_put(chars[i].layer);
    }
}

static u8 load_mode, load_n;
static u16 load_picture;
static struct { u16 id, sprite; s16 x, y; u8 layer; } load_chars[MAX_CHARS];

/* Loading a map shows it and clears the characters, so the picture and the
 * characters are put back by video_load_done() once the map is in place. */
void video_load(void) {
    u32 m = sv_get();
    load_mode = m; resume.level = m >> 8; resume.white = m >> 16;
    load_picture = key_find(KEY_PICTURE, sv_get());
    load_n = 0;
    for (u32 n = sv_get(); n && load_n < MAX_CHARS; n--) {
        u16 id = key_find(KEY_CHARACTER, sv_get()), sprite = key_find(KEY_SPRITE, sv_get());
        u32 xy = sv_get(), layer = sv_get();
        if (id == RV_NONE16 || sprite == RV_NONE16) continue;
        load_chars[load_n].id = id; load_chars[load_n].sprite = sprite;
        load_chars[load_n].x = (s16)xy; load_chars[load_n].y = (s16)(xy >> 16);
        load_chars[load_n++].layer = layer;
    }
}
void video_load_done(void) {
    resume.picture = load_mode == MODE_NARRATIVE ? load_picture : RV_NONE16;
    if (load_mode == MODE_NARRATIVE) video_picture(RV_NONE16);
    for (u32 i = 0; i < load_n; i++)
        chars_show(load_chars[i].id, load_chars[i].sprite, load_chars[i].x, load_chars[i].y, load_chars[i].layer, 0, 0);
    fade.level = 16; fade.white = 0;
    resume.hold = 4;
}
int video_loading(void) {
    if (resume.picture != RV_NONE16) {
        if (!video_ready(resume.picture)) return 1;
        video_picture(resume.picture); resume.picture = RV_NONE16;
    }
    if (resume.hold) {
        if (--resume.hold) return 1;
        if (resume.level) { fade.level = resume.level; fade.white = resume.white; return 0; }
        video_fade(1, 0, 12);
    }
    return video_fading();
}

/* The shape in which the screen is being covered or shown, while that lasts. */
static u32 covering(void) { return fade.t < fade.n && fade.level < 16 ? fade.style : FADE_PLAIN; }

void video_update(void) {
    if (unpack.out != unpack.end) unpack_run(effects_busy() ? UNPACK_WORK / 2 : UNPACK_WORK);
    chars_update();
    effects_update();
    n_obj = 0;
    mosaic = covering() == FADE_PIXELS ? 1 << 12 : 0;
    chars_draw();
}

void video_commit(void) {
    u32 used = n_obj, budget = VBLANK_BYTES;
    for (u32 i = used; i < 128; i++) oam[i * 4] = 0x0200; /* disabled */
    hw_copy(OAMRAM, oam, sizeof oam);
    if (shadow_dirty) {
        hw_copy(SB_PTR(1), shadow_map, sizeof shadow_map);
        shadow_dirty = 0;
        budget -= EWRAM_COST(sizeof shadow_map);
    }
    budget -= effects_blocks();
    budget -= EWRAM_COST(text_commit());
    budget -= EWRAM_COST(effects_commit());

    u16 disp = 1 << 6 | 1 << 8 | 1 << 12; /* mode 0, 1D objects, BG0, OBJ */
    REG16(R_BGCNT(0)) = 0 | 3 << 2 | SB_OF(0) << 8;
    for (u32 b = 1; b < 4; b++)
        REG16(R_BGCNT(b)) = b | SB_OF(b) << 8 | (mosaic ? 1 << 6 : 0) | (b == 2 && video_mode == MODE_NARRATIVE ? 1 << 7 : 0);
    if (video_mode == MODE_EXPLORE) disp |= 7 << 9;
    else if (picture != RV_NONE16) disp |= 1 << 10;
    s32 sx = video_mode == MODE_EXPLORE ? cam_x : 0, sy = video_mode == MODE_EXPLORE ? cam_y : 0;
    REG16(R_BGHOFS(0)) = -text_x & 0x1FF; REG16(R_BGVOFS(0)) = -text_y & 0x1FF;
    for (u32 b = 1; b < 4; b++) {
        int front = b == 1; /* the layer of a map that hides the characters moves with them */
        REG16(R_BGHOFS(b)) = (sx - (front ? front_x : pic_x)) & 0x1FF;
        REG16(R_BGVOFS(b)) = (sy - (front ? front_y : pic_y)) & 0x1FF;
    }
    effects_lines();

    /* Brightness never touches BG0, so text stays readable over a fade. */
    u32 level = fade.level, white = fade.white;
    if (flash.t && level == 0) { level = 16u * flash.t / flash.n; white = 1; }
    u32 targets = 0x3E, shape = covering();
    if (shape) { /* how much of the screen is left, 256 = all */
        u32 left = 256u * fade.t / fade.n;
        if (!fade.in) left = 256 - left;
        if (shape == FADE_PIXELS) {
            u32 m = (256 - left) >> 4;
            REG16(R_MOSAIC) = m * 0x1111;
            level = left < 128 ? 16 - (left >> 3) : 0;
        } else {
            u32 w = 240 * left >> 8, h = 160, x = fade.in ? 0 : 240 - w, y = 0;
            if (shape != FADE_WIPE) { w &= ~1u; x = (240 - w) / 2; }
            if (shape == FADE_BOX) { h = (160 * left >> 8) & ~1u; y = (160 - h) / 2; }
            if (!w || !h) level = 16;
            else { /* outside the window only text and the coloured backdrop remain */
                REG16(R_WIN0H) = x << 8 | (x + w); REG16(R_WIN0V) = y << 8 | (y + h);
                REG16(R_WININ) = 0x1F; REG16(R_WINOUT) = 0x21;
                disp |= 1 << 13; targets = 0x20; level = 16;
            }
        }
    }
    REG16(R_BLDCNT) = level ? (targets | (white ? 2 : 3) << 6) : 0;
    REG16(R_BLDY) = level;
    REG16(R_DISPCNT) = disp;
    queue_flush(budget - 4 * MAX_CYCLED * 4);
    if (!q_count) effects_cycles(); /* otherwise an older palette may still be on its way */

#ifndef RV_SIM
    u32 line = REG16(0x06); /* VCOUNT */
    line = line >= 160 ? line - 160 : line + 68;
    if (line > rv_debug.vblank_lines) rv_debug.vblank_lines = line;
#endif
    if (whole.bytes) { hw_copy(VRAM, whole.src, whole.bytes); whole.bytes = 0; }
    rv_debug.mode = video_mode;
}
