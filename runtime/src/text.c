/* Proportional text drawn into a tile canvas on BG0. */
#include "rv.h"

enum { C_CLEAR, C_FILL, C_TEXT, C_SHADOW, C_LIGHT, C_DARK, C_ACCENT, C_SELECT, C_NAME = 14 };
#define PAL_BANK 15

typedef struct { u8 tx, ty, tw, th; u16 base; u8 open; } Win;

/* Canvas (512 tiles): 1 blank, the box, the name, and menus in what is left. The
 * compiler checks every menu against that. A caption uses the space of box and name. */
#define BASE_BOX 1
#define NAME_W 13
#define CAPTION_TILES (30 * 4)
#define CHOICE_MAX_W 26

static Win box, name, menu, caption;
static u16 base_menu;

/* Drawing goes to shadows in EWRAM and reaches VRAM during VBlank, so a
 * half-drawn glyph or window is never visible. */
#define CANVAS_TILES 512
static EWRAM_BSS u32 canvas[CANVAS_TILES * 8];
static EWRAM_BSS u16 window_map[1024];
static u16 dirty_lo, dirty_hi; /* tile range [lo, hi) */
static u8 map_dirty, name_dirty;
#define C_HISTORY 8 /* palette entries for names in the history */
#define H_COLORS 4
static struct {
    u32 lines, top, line[8];
    u16 color[H_COLORS];
    u8 open, recolor, repeat;
} hist;
static u16 name_color;

static void touch(u32 lo, u32 hi) {
    if (dirty_lo >= dirty_hi) { dirty_lo = lo; dirty_hi = hi; return; }
    if (lo < dirty_lo) dirty_lo = lo;
    if (hi > dirty_hi) dirty_hi = hi;
}

/* Returns the number of bytes transferred, for the VBlank budget. */
u32 text_commit(void) {
    u32 n = 0;
    if (dirty_lo < dirty_hi) {
        n = (dirty_hi - dirty_lo) * 32u;
        hw_copy(TEXT_TILES + dirty_lo * 8, canvas + dirty_lo * 8, n);
        dirty_lo = dirty_hi = 0;
    }
    if (map_dirty) { hw_copy(SB_PTR(0), window_map, sizeof window_map); map_dirty = 0; n += sizeof window_map; }
    if (name_dirty) { PALRAM[PAL_BANK * 16 + C_NAME] = name_color; name_dirty = 0; }
    if (hist.recolor) { for (u32 i = 0; i < H_COLORS; i++) PALRAM[PAL_BANK * 16 + C_HISTORY + i] = hist.color[i]; hist.recolor = 0; }
    return n;
}

/* What has been typed on this page. Lines with shaking or wrong letters are drawn again from
 * this, one line a frame, without waiting for the story. */
#define DRAWN 512
typedef struct { u16 g; u8 x, row, color, fx; } Drawn; /* fx: percent of wrong letters, +128 shakes */
static EWRAM_BSS Drawn drawn[DRAWN];
static struct { u16 n, rows, todo; u8 clock, full; u32 seed; } fx;
static s16 clip_top, clip_end = 160;
static const RvUi *ui;
static const RvFont *font;
static const u8 *glyph_rows;

static struct {
    const u8 *p;
    u8 active, waiting, no_wait, color, speed, base_speed, fast, tick, num_len, num_pos;
    u16 pause, blink, str, shown, who;
    u8 fx, row;
    u8 seen, held; /* read before; B must be let go first */
    u8 letter, quiet; /* one appeared in this frame; how many since the last sound */
    u8 cut; /* 1 + frames the broken off line stays at least */
    u16 age; /* frames since this page began */
    s16 x;
    u8 num[12];
} say;

static struct {
    u16 str[MAX_CHOICES];
    u8 value[MAX_CHOICES], count, cursor, busy, result, fallback, row, modal;
    u16 timeout, total;
    u8 turn, width, from;
} ch;

/* 8 one-bit pixels to 8 nibbles of 0xF. */
static u32 spread(u32 b) {
    b = (b | b << 12) & 0x000F000F;
    b = (b | b << 6) & 0x03030303;
    b = (b | b << 3) & 0x11111111;
    return b * 15;
}

/* Said and chosen lines, newest last. Inserted numbers keep the value they had. */
#define HISTORY 64
#define H_CHOICE 0xFFFE
#define H_VALUES 8
typedef struct { u16 who, str, lines; s32 value[H_VALUES]; } Entry;
static EWRAM_BSS Entry history[HISTORY];
static u32 h_total, h_low; /* entries ever added; the oldest still kept */
static u8 auto_on;
static void history_add(u16 who, u16 str);

static u32 *tile_row(const Win *w, s32 x, s32 y) {
    return canvas + (w->base + (y >> 3) * w->tw + (x >> 3)) * 8 + (y & 7);
}

static void touch_rows(const Win *w, s32 y, s32 h) {
    s32 y1 = (y + h + 7) >> 3;
    if (y1 > w->th) y1 = w->th;
    if (y1 > (y >> 3)) touch(w->base + (u32)(y >> 3) * w->tw, w->base + (u32)y1 * w->tw);
}

/* In fast memory: large text and menus are made of hundreds of these. */
IWRAM_CODE static void rect(const Win *w, s32 x, s32 y, s32 cw, s32 h, u32 c) {
    touch_rows(w, y, h);
    c *= 0x11111111u;
    for (s32 yy = y; yy < y + h; yy++)
        for (s32 xx = x; xx < x + cw;) {
            s32 off = xx & 7, n = 8 - off;
            if (n > x + cw - xx) n = x + cw - xx;
            u32 m = (n == 8 ? 0xFFFFFFFFu : (1u << (n * 4)) - 1) << (off * 4);
            u32 *d = tile_row(w, xx, yy);
            *d = (*d & ~m) | (c & m);
            xx += n;
        }
}

static u32 glyph_row(u32 g, u32 r) {
    u32 i = g * font->height + r;
    return font->wide ? ((const u16 *)glyph_rows)[i] : glyph_rows[i];
}
/* Glyph number of the character at *p (a byte from 0x20 on), which is skipped. */
static u32 next_glyph(const u8 **p) {
    u32 b = *(*p)++;
    if (b < 0xF0 || !**p) return b - 0x20;
    return 208 + (b - 0xF0) * 255 + *(*p)++ - 1;
}

/* Draws columns `from` to `from` + 7 of a glyph. In fast memory: text is mostly this loop. */
IWRAM_CODE static void glyph_part(const Win *w, s32 x, s32 y, u32 g, u32 c, u32 from) {
    s32 maxx = w->tw * 8, maxy = w->th * 8;
    u32 sh = (x & 7) * 4;
    u32 h = font->height, first = g * h, wide = font->wide;
    const u8 *narrow = glyph_rows + first;
    const u16 *broad = (const u16 *)glyph_rows + first;
    touch_rows(w, y, (s32)h);
    c *= 0x11111111u;
    for (u32 r = 0; r < h; r++) {
        s32 yy = y + (s32)r;
        u32 bits = wide ? broad[r] >> from & 0xFF : narrow[r];
        if (!bits || yy < clip_top || yy >= clip_end || yy >= maxy || x < 0 || x >= maxx) continue;
        u32 m = spread(bits);
        u32 *d = tile_row(w, x, yy);
        *d = (*d & ~(m << sh)) | (c & (m << sh));
        if (sh && (m >> (32 - sh)) && (x | 7) + 1 < maxx) {
            d += 8;
            m >>= 32 - sh;
            *d = (*d & ~m) | (c & m);
        }
    }
}

static void glyph(const Win *w, s32 x, s32 y, u32 g, u32 c) {
    if (g >= font->count) return;
    glyph_part(w, x, y, g, c, 0);
    if (font->wide && font->data[g] > 8) glyph_part(w, x + 8, y, g, c, 8);
}

static s32 put(const Win *w, s32 x, s32 y, u32 g, u32 c) {
    glyph(w, x + 1, y + 1, g, C_SHADOW);
    glyph(w, x, y, g, c);
    return g < font->count ? font->data[g] : 0;
}

/* A letter of the dialogue, with its effects. */
static void letter(const Drawn *d) {
    s32 x = d->x, y = ui->pad_y + d->row * font->line_height;
    u32 g = d->g;
    if (d->fx) {
        u32 r = fx.seed = fx.seed * 1103515245u + 12345u;
        r >>= 8;
        if (g && r % 100 < (d->fx & 127u))
            for (u32 i = 0, k = r >> 7; i < 4; i++, k = k * 5 + 7) { /* one that is about as wide */
                u32 c = 1 + k % 94;
                if (font->data[c] <= font->data[g] && font->data[c] + 2 > font->data[g]) { g = c; break; }
            }
        clip_top = y; clip_end = y + font->line_height;
        if (d->fx & 128) { x += r >> 20 & 1; y += (s32)((r >> 21) % 3) - 1; }
    }
    put(&box, x, y, g, d->color);
    clip_top = 0; clip_end = 160;
}
static void type(u32 g) {
    Drawn d = {g, say.x, say.row, say.color, say.fx};
    if (fx.n < DRAWN) drawn[fx.n++] = d; else fx.full = 1; /* nothing may vanish: leave all lines as they are */
    if (say.fx) fx.rows |= 1u << say.row;
    letter(&d);
    say.x += g < font->count ? font->data[g] : 0;
}
static void fx_update(void) {
    if (!box.open || !fx.rows || fx.full) return;
    if (!(++fx.clock & 3) && !fx.todo) fx.todo = fx.rows;
    for (u32 r = 0; r < 16; r++) {
        if (!(fx.todo >> r & 1)) continue;
        fx.todo &= ~(1u << r);
        rect(&box, ui->pad_x, ui->pad_y + r * font->line_height, box.tw * 8 - 2 * ui->pad_x + 2, font->line_height, C_FILL);
        for (u32 i = 0; i < fx.n; i++) if (drawn[i].row == r) letter(&drawn[i]);
        return;
    }
}

static void ring(const Win *w, s32 i, u32 c) {
    s32 pw = w->tw * 8 - 2 * i, ph = w->th * 8 - 2 * i;
    rect(w, i, i, pw, 1, c); rect(w, i, i + ph - 1, pw, 1, c);
    rect(w, i, i, 1, ph, c); rect(w, i + pw - 1, i, 1, ph, c);
}

/* Copies tile `n` of the nine of a picture frame. */
static void frame_tile(u32 to, u32 n) {
    const u32 *s = (const u32 *)at(ui->o_frame) + n * 8;
    u32 *d = canvas + to * 8;
    for (u32 i = 0; i < 8; i++) d[i] = s[i];
}
#define PICTURE_FRAME (ui->frame == 4)
/* Where options and the time limit start, so that they leave the frame alone. */
static s32 inset(void) { return PICTURE_FRAME && ui->frame_inset > 3 ? ui->frame_inset : 3; }

static void frame(const Win *w) {
    s32 r = w->tw * 8 - 1, b = w->th * 8 - 1;
    hw_fill(canvas + w->base * 8, C_FILL * 0x11111111u, (u32)w->tw * w->th * 32);
    touch(w->base, w->base + (u32)w->tw * w->th);
    if (PICTURE_FRAME) {
        for (u32 x = 0; x < w->tw; x++) {
            u32 n = x == 0 ? 0 : x == w->tw - 1u ? 2 : 1;
            frame_tile(w->base + x, n);
            frame_tile(w->base + (w->th - 1u) * w->tw + x, 6 + n);
        }
        for (u32 y = 1; y + 1 < w->th; y++) {
            frame_tile(w->base + y * w->tw, 3);
            frame_tile(w->base + y * w->tw + w->tw - 1, 5);
        }
        return;
    }
    if (ui->frame == 3) return;
    if (ui->frame == 1) { ring(w, 0, C_LIGHT); return; }
    ring(w, 0, C_DARK);
    ring(w, 1, C_LIGHT);
    if (ui->frame != 2) return;
    for (u32 k = 0; k < 4; k++) {
        s32 x = k & 1 ? r : 0, y = k & 2 ? b : 0, dx = k & 1 ? -1 : 1, dy = k & 2 ? -1 : 1;
        rect(w, x, y, 1, 1, C_CLEAR); rect(w, x + dx, y, 1, 1, C_CLEAR); rect(w, x, y + dy, 1, 1, C_CLEAR);
        rect(w, x + dx, y + dy, 1, 1, C_DARK);
    }
}

static s32 side(u8 where, s32 from, s32 room, s32 w) {
    return where == 0 ? from : where == 1 ? from + ((room - w) >> 1) : from + room - w;
}

static void map_win(Win *w, int show) {
    u16 *sb = window_map;
    map_dirty = 1;
    u16 e = w->base | PAL_BANK << 12;
    for (u32 y = 0; y < w->th; y++)
        for (u32 x = 0; x < w->tw; x++, e++)
            sb[(w->ty + y) * 32 + w->tx + x] = show ? e : 0;
    w->open = show;
}

static const u8 *string(u16 id) {
    static const u8 empty[1] = {0};
    if (id >= hdr->n_strings) { rv_debug.error = ERR_BAD_REF; return empty; }
    return at(table(hdr->o_strings, (u32)language * hdr->n_strings + id));
}

static u8 format_int(s32 v, u8 *out) {
    u8 tmp[12]; u8 n = 0, len = 0;
    u32 u = v < 0 ? 0u - (u32)v : (u32)v;
    do { tmp[n++] = '0' + u % 10; u /= 10; } while (u);
    if (v < 0) out[len++] = '-';
    while (n) out[len++] = tmp[--n];
    return len; /* ASCII digits map to the same glyph codes: see fonts in core */
}

/* Draws a whole string at once; used for names and menu entries. */
static s32 line(const Win *w, s32 x, s32 y, const u8 *p, u32 c, int draw) {
    for (; *p; p++) {
        if (*p >= 0x20) {
            u32 g = next_glyph(&p); p--;
            if (draw) x += put(w, x, y, g, c); else x += g < font->count ? font->data[g] : 0;
        } else if (*p == TC_VAR) {
            u8 b[12]; u8 n = format_int(vars[(p[1] | p[2] << 8) & (MAX_VARS - 1)], b);
            for (u8 i = 0; i < n; i++) {
                if (draw) x += put(w, x, y, b[i] - 0x20, c); else x += font->data[b[i] - 0x20];
            }
            p += 2;
        } else if (*p == TC_PAUSE || *p == TC_COLOR || *p == TC_SPEED || *p == TC_FX || *p == TC_CUT) p++;
    }
    return x;
}

void text_init(void) {
    ui = at(hdr->o_ui);
    font = at(hdr->o_font);
    glyph_rows = font->data + font->count + (font->wide ? font->count & 1 : 0);
    hw_fill(window_map, 0, sizeof window_map);
    hw_fill(canvas, 0, 32);
    dirty_lo = 0; dirty_hi = 1;
    map_dirty = 1;
    for (u32 i = 0; i < 16; i++) PALRAM[PAL_BANK * 16 + i] = ui->palette[i];
    u32 area = (u32)ui->box_cols * ui->box_rows;
    box = (Win){ui->box_col, ui->box_row, ui->box_cols, ui->box_rows, BASE_BOX, 0};
    /* Above the box, or below it when the box is at the top. */
    name = (Win){0, ui->box_row >= 2 ? ui->box_row - 2 : ui->box_row + ui->box_rows, NAME_W, 2, BASE_BOX + area, 0};
    base_menu = BASE_BOX + (area + NAME_W * 2 > CAPTION_TILES ? area + NAME_W * 2 : CAPTION_TILES);
    menu.open = caption.open = 0;
    say.active = 0;
    say.base_speed = ui->frames_per_char;
    ch.busy = 0;
    say.held = 0;
    h_total = h_low = 0;
    hist.open = 0;
    fx.n = fx.rows = fx.todo = fx.full = fx.clock = 0; fx.seed = 1;
}

void text_speed(u8 f) { say.base_speed = f; }
int text_busy(void) { return say.active; }
u16 text_talking(void) { return say.active && !say.waiting && !say.pause && !say.cut && !hist.open ? say.who : RV_NONE16; }
/* Windows are not stored: a resumed game continues with the next command. */
void text_save(void) { sv_put(say.base_speed); }
void text_load(void) { say.base_speed = sv_get(); }

static void clear_page(void) {
    if (PICTURE_FRAME) frame(&box); else rect(&box, 2, 2, box.tw * 8 - 4, box.th * 8 - 4, C_FILL);
    say.x = ui->pad_x;
    say.row = 0;
    fx.n = fx.rows = fx.todo = fx.full = 0;
}

static void set_name(u16 speaker) {
    if (speaker >= hdr->n_speakers) { if (name.open) map_win(&name, 0); return; }
    const RvSpeaker *s = (const RvSpeaker *)at(hdr->o_speakers) + speaker;
    name_color = s->color; name_dirty = 1;
    s32 w = line(&name, 0, 0, string(s->name), 0, 0) + 12;
    if (name.open) map_win(&name, 0);
    name.tw = w > NAME_W * 8 ? NAME_W : (w + 7) >> 3;
    name.tx = side(ui->name_side, box.tx + 1, box.tw - 2, name.tw);
    frame(&name);
    line(&name, 6, font->height > 11 ? 1 : 2, string(s->name), C_NAME, 1);
    map_win(&name, 1);
}

void text_say(u16 speaker, u16 str, u8 flags) {
    int append = (flags & SAY_APPEND) && box.open;
    if (caption.open) map_win(&caption, 0);
    if (!box.open) { frame(&box); map_win(&box, 1); }
    if (!append) { clear_page(); set_name(speaker); say.color = C_TEXT; say.fx = 0; }
    say.p = string(str);
    /* A leading page break waits for a key, unless there is nothing to read or it has been read. */
    if (*say.p == TC_PAGE && !(append && say.no_wait)) { say.p++; clear_page(); }
    say.active = 1;
    say.no_wait = (flags & SAY_NO_WAIT) != 0;
    say.waiting = say.fast = say.tick = say.num_len = say.num_pos = 0;
    say.pause = say.shown = say.age = say.cut = 0;
    say.quiet = 0xFF; /* the first letter is heard */
    say.speed = say.base_speed;
    say.str = str;
    say.who = speaker;
    say.seen = read_get(str);
    history_add(speaker, str);
}

void text_hide(void) {
    if (box.open) map_win(&box, 0);
    if (name.open) map_win(&name, 0);
    if (menu.open) map_win(&menu, 0);
    if (caption.open) map_win(&caption, 0);
    say.active = 0;
    ch.busy = 0;
}

/* One pass over a glyph in blocks of `s` pixels, grown by `grow` for the outline. */
static void big_glyph(s32 x, s32 y, u32 g, s32 s, s32 grow, u32 c) {
    for (s32 r = 0; r < font->height; r++) {
        u32 bits = glyph_row(g, r);
        for (s32 i = 0; bits >> i;) {
            if (!(bits >> i & 1)) { i++; continue; }
            s32 n = 1;
            while (bits >> (i + n) & 1) n++;
            rect(&caption, x + i * s - grow, y + r * s - grow, n * s + 2 * grow, s + 2 * grow, c);
            i += n;
        }
    }
}

void text_caption(u16 str, u8 row, u8 size) {
    text_hide();
    if (size != 2) size = 1;
    caption = (Win){0, row, 30, size == 2 ? 4 : 2, BASE_BOX, 0};
    hw_fill(canvas + caption.base * 8, 0, 30u * caption.th * 32);
    touch(caption.base, caption.base + 30u * caption.th);
    const u8 *p = string(str);
    s32 from = (240 - line(&caption, 0, 0, p, 0, 0) * size) >> 1;
    if (from < 2) from = 2;
    for (u32 pass = 0; pass < 2; pass++) {
        s32 x = from;
        for (const u8 *q = p; *q; q++) {
            u8 b[12]; u8 n = 0; u32 one = 0;
            if (*q >= 0x20) { one = next_glyph(&q); q--; n = 1; b[0] = 0; }
            else if (*q == TC_VAR) { n = format_int(vars[(q[1] | q[2] << 8) & (MAX_VARS - 1)], b); q += 2; }
            else if (*q == TC_PAUSE || *q == TC_COLOR || *q == TC_SPEED || *q == TC_FX || *q == TC_CUT) q++;
            for (u8 i = 0; i < n; i++) {
                u32 g = b[i] ? b[i] - 0x20u : one;
                if (g >= font->count || x + font->data[g] * size + 2 > 240) continue;
                big_glyph(x, 2, g, size, pass ? 0 : 1, pass ? C_TEXT : C_DARK);
                x += font->data[g] * size;
            }
        }
    }
    map_win(&caption, 1);
}

static void prompt(int on) {
    s32 x = box.tw * 8 - 16, y = box.th * 8 - 11;
    for (s32 r = 0; r < 6; r++) {
        s32 k = on ? r - ((say.blink >> 4) & 1) : -1;
        rect(&box, x, y + r, 7, 1, C_FILL);
        if (on && auto_on) { /* two small arrows to the right */
            s32 n = r < 3 ? r + 1 : 5 - r;
            if (n > 0) { rect(&box, x, y + r, n, 1, C_ACCENT); rect(&box, x + 4, y + r, n, 1, C_ACCENT); }
            continue;
        }
        if (k >= 0 && k < 4) rect(&box, x + k, y + r, 7 - 2 * k, 1, C_ACCENT);
    }
}

/* Emits one visible character; returns 0 when typing must stop this frame. */
static int step(void) {
    if (say.num_pos < say.num_len) {
        type(say.num[say.num_pos++] - 0x20); say.letter = 1;
        return 1;
    }
    u8 c = *say.p;
    if (c >= 0x20) { u32 g = next_glyph(&say.p); say.shown++; say.letter |= g != 0; type(g); return 1; }
    switch (c) {
    case TC_END:
        if (say.no_wait) { say.active = 0; read_set(say.str); } else { say.waiting = 1; say.blink = 0; }
        return 0;
    case TC_NEWLINE: say.p++; say.x = ui->pad_x; say.row++; break;
    case TC_PAGE: say.waiting = 1; say.blink = 0; return 0;
    case TC_PAUSE: say.pause = say.p[1]; say.p += 2; return say.fast;
    case TC_COLOR: say.color = say.p[1] & 15; say.p += 2; break;
    case TC_VAR:
        say.num_len = format_int(vars[(say.p[1] | say.p[2] << 8) & (MAX_VARS - 1)], say.num);
        say.num_pos = 0; say.p += 3; break;
    case TC_SPEED: say.speed = say.p[1]; say.p += 2; break;
    case TC_FX: say.fx = say.p[1] & 128 ? (say.fx & 127) | (say.p[1] & 1) << 7 : (say.fx & 128) | say.p[1]; say.p += 2; break;
    case TC_CUT: say.cut = say.p[1] == 255 ? 255 : say.p[1] + 1; return 0; /* p stays here */
    default: say.p++;
    }
    return 1;
}

static void choice_draw(void) {
    s32 pw = menu.tw * 8, in = inset();
    for (u32 i = 0; i < ch.count; i++) {
        s32 y = 4 + (s32)i * font->line_height;
        int sel = i == ch.cursor;
        rect(&menu, in, y, pw - 2 * in, font->line_height, sel ? C_SELECT : C_FILL);
        line(&menu, 8, y, string(ch.str[i]), sel ? C_ACCENT : C_TEXT, 1);
    }
}

static void choice_timer(void) {
    if (!ch.total) return;
    s32 in = inset(), full = menu.tw * 8 - 2 * in, y = menu.th * 8 - (PICTURE_FRAME ? 5 : 4);
    s32 w = (s32)((u32)full * ch.timeout / ch.total);
    rect(&menu, in, y, w, 1, C_ACCENT);
    rect(&menu, in + w, y, full - w, 1, C_FILL);
}

void choice_begin(void) { ch.count = 0; ch.row = 0xFF; ch.modal = 0; ch.turn = ch.width = ch.from = 0; }
void choice_place(u8 row, u8 modal) { ch.row = row; ch.modal = modal; }
void choice_turn(u8 below, u8 width, u8 from) { ch.turn = below; ch.width = width; ch.from = from; }
void choice_add(u16 s, u8 v) {
    if (ch.count >= MAX_CHOICES) return; /* compiler rejects this statically */
    ch.str[ch.count] = s; ch.value[ch.count++] = v;
}
void choice_show(u16 timeout, u8 fallback) {
    ch.cursor = 0; ch.fallback = fallback; ch.timeout = ch.total = timeout;
    ch.result = fallback;
    if (!ch.count) { ch.busy = 0; return; }
    for (u32 i = 0; ch.turn && i < ch.count; i++) if (ch.value[i] == ch.from) ch.cursor = i;
    s32 w = 0;
    for (u32 i = 0; i < ch.count; i++) {
        s32 lw = line(&menu, 0, 0, string(ch.str[i]), 0, 0);
        if (lw > w) w = lw;
    }
    w = (w + 16 + 7) >> 3;
    if (w < ch.width) w = ch.width;
    if (w > CHOICE_MAX_W) w = CHOICE_MAX_W;
    s32 h = (ch.count * font->line_height + 9 + 7) >> 3;
    while (w > 4 && base_menu + w * h > CANVAS_TILES) w--;
    /* On the roomier side of the box, leaving space for the name. */
    s32 above = ui->box_row, below = 20 - ui->box_row - ui->box_rows, y;
    if (ch.row != 0xFF) y = ch.row; else if (above >= below) y = above - 2 - h; else y = 20 - below + 2;
    if (y > 20 - h) y = 20 - h;
    if (y < 0) y = 0;
    menu = (Win){side(ui->menu_side, 1, 28, w), y, w, h, base_menu, 0};
    frame(&menu);
    choice_draw();
    choice_timer();
    map_win(&menu, 1);
    ch.busy = 1;
}
int choice_locked(void) { return ch.total != 0 || ch.modal; }
int choice_busy(void) { return ch.busy; }
int choice_result(void) { return ch.result; }

static void choice_update(void) {
    u8 old = ch.cursor;
    if (keys_new & K_UP) ch.cursor = ch.cursor ? ch.cursor - 1 : ch.count - 1;
    if (keys_new & K_DOWN) ch.cursor = ch.cursor + 1 < ch.count ? ch.cursor + 1 : 0;
    if (ch.cursor != old) choice_draw();
    int done = 0;
    if (keys_new & (ch.modal ? K_A | K_START : K_A)) { ch.result = ch.value[ch.cursor]; done = 1; }
    else if (ch.value[ch.cursor] < ch.turn && (keys_new & (K_LEFT | K_RIGHT))) { ch.result = ch.value[ch.cursor] + (keys_new & K_LEFT ? 128 : 0); done = 1; }
    else if (ch.total) {
        ch.timeout--;
        choice_timer();
        if (!ch.timeout) { ch.result = ch.fallback; done = 1; }
    }
    if (done) {
        for (u32 i = 0; i < ch.count; i++) if (!ch.modal && ch.value[i] == ch.result) history_add(H_CHOICE, ch.str[i]);
        map_win(&menu, 0); ch.busy = 0; keys_new &= ~(ch.modal ? K_A | K_START : K_A); }
}

/* --- Dialogue history ------------------------------------------------------ */
/* Covers the screen while text or a menu waits. Each of the 8 visible lines owns
 * 60 tiles; scrolling moves them in the map and draws only the line that appears. */
#define ROWS 8
#define T_EDGE (1 + ROWS * 60)
#define T_CORNER (T_EDGE + 1)
#define T_MORE (T_EDGE + 2)
#define T_PICTURE (T_EDGE + 3) /* picture frame: top, with arrow, left, right corner, then the same for the bottom */
#define T_END (T_PICTURE + 8)
static EWRAM_BSS u32 kept_canvas[CANVAS_TILES * 8];
static EWRAM_BSS u16 kept_map[1024];

static void history_add(u16 who, u16 str) {
    if (!ui->history_keys) return;
    Entry *e = &history[h_total++ % HISTORY];
    if (h_total > h_low + HISTORY) h_low = h_total - HISTORY;
    u32 n = 0;
    e->who = who; e->str = str; e->lines = who < hdr->n_speakers ? 2 : 1;
    for (const u8 *p = string(str); *p; p++) {
        if (*p >= 0xF0) { if (p[1]) p++; }
        else if (*p == TC_NEWLINE || *p == TC_PAGE) e->lines++;
        else if (*p == TC_VAR) { if (n < H_VALUES) e->value[n++] = vars[(p[1] | p[2] << 8) & (MAX_VARS - 1)]; p += 2; }
        else if (*p == TC_PAUSE || *p == TC_COLOR || *p == TC_SPEED || *p == TC_FX || *p == TC_CUT) p++;
    }
}
u32 history_mark(void) { return h_total; }
void history_rewind(u32 mark) { if (mark < h_total) h_total = mark > h_low ? mark : h_low; }

/* After a change of language: line counts and values belong to the old text. */
void history_clear(void) { h_low = h_total; }

static void side_lines(const Win *w) {
    s32 r = w->tw * 8 - 1, h = w->th * 8;
    if (PICTURE_FRAME) for (u32 y = 0; y < w->th; y++) { frame_tile(w->base + y * w->tw, 3); frame_tile(w->base + y * w->tw + w->tw - 1, 5); }
    if (ui->frame >= 3) return;
    rect(w, 0, 0, 1, h, ui->frame == 1 ? C_LIGHT : C_DARK); rect(w, r, 0, 1, h, ui->frame == 1 ? C_LIGHT : C_DARK);
    if (ui->frame == 1) return;
    rect(w, 1, 0, 1, h, C_LIGHT); rect(w, r - 1, 0, 1, h, C_LIGHT);
}

/* Draws line `n` of the whole history into its row. */
static void history_line(u32 n) {
    Win w = {0, 0, 30, 2, 1 + (n % ROWS) * 60, 0};
    u32 row = n % ROWS;
    hist.line[row] = n;
    hw_fill(canvas + w.base * 8, C_FILL * 0x11111111u, 60 * 32);
    touch(w.base, w.base + 60);
    side_lines(&w);
    u32 i = h_low;
    for (; i < h_total && n >= history[i % HISTORY].lines; i++) n -= history[i % HISTORY].lines;
    if (i >= h_total) return;
    const Entry *e = &history[i % HISTORY];
    s32 x = (240 - ui->box_cols * 8 + 2 * ui->pad_x) >> 1;
    if (x > 12) x = 12;
    if (e->who < hdr->n_speakers && !n--) {
        const RvSpeaker *s = (const RvSpeaker *)at(hdr->o_speakers) + e->who;
        u32 k = row >> 1; /* names are never on neighbouring rows */
        hist.color[k] = s->color; hist.recolor = 1;
        line(&w, x, 2, string(s->name), C_HISTORY + k, 1);
        return;
    }
    u32 c = e->who == H_CHOICE ? C_ACCENT : C_TEXT, v = 0;
    if (e->who == H_CHOICE) x += put(&w, x, 2, '>' - 0x20, c) + 3;
    for (const u8 *p = string(e->str); *p; p++) {
        if (*p == TC_NEWLINE || *p == TC_PAGE) { if (!n--) return; }
        else if (*p == TC_COLOR) c = *++p & 15;
        else if (*p == TC_PAUSE || *p == TC_SPEED || *p == TC_FX || *p == TC_CUT) p++;
        else if (*p == TC_VAR) {
            u8 b[12]; u8 len = format_int(v < H_VALUES ? e->value[v] : 0, b);
            v++; p += 2;
            for (u8 k = 0; !n && k < len; k++) x += put(&w, x, 2, b[k] - 0x20, c);
        } else if (*p >= 0x20) { u32 g = next_glyph(&p); p--; if (!n) x += put(&w, x, 2, g, c); }
    }
}

static void history_map(void) {
    for (u32 y = 0; y < ROWS * 2; y++) {
        u32 slot = (hist.top + (y >> 1)) % ROWS, e = (1 + slot * 60 + (y & 1) * 30) | PAL_BANK << 12;
        for (u32 x = 0; x < 30; x++) window_map[(y + 2) * 32 + x] = e + x;
    }
    for (u32 b = 0; b < 2; b++) {
        u16 *row = window_map + (b ? 18 : 1) * 32, flip = PAL_BANK << 12 | (b ? 0x800 : 0);
        int more = b ? hist.top + ROWS < hist.lines : hist.top > 0;
        for (u32 x = 0; x < 30; x++) row[x] = T_EDGE | flip;
        row[0] = T_CORNER | flip; row[29] = T_CORNER | flip | 0x400;
        if (more) row[27] = T_MORE | flip;
        if (PICTURE_FRAME) {
            u16 e = (T_PICTURE + b * 4) | PAL_BANK << 12;
            for (u32 x = 0; x < 30; x++) row[x] = x == 0 ? e + 2 : x == 29 ? e + 3 : x == 27 && more ? e + 1 : e;
        }
    }
    map_dirty = 1;
}

static void history_open(void) {
    hist.lines = 0;
    for (u32 i = h_low; i < h_total; i++) hist.lines += history[i % HISTORY].lines;
    if (!hist.lines) return;
    hw_copy(kept_canvas, canvas, sizeof canvas);
    hw_copy(kept_map, window_map, sizeof window_map);
    hw_fill(canvas + 8, C_FILL * 0x11111111u, (T_END - 1) * 32);
    hw_fill(window_map, 0, sizeof window_map);
    for (u32 i = 0; i < ROWS; i++) { Win w = {0, 0, 30, 2, 1 + i * 60, 0}; side_lines(&w); hist.line[i] = RV_NONE32; }
    for (u32 i = 0; i < 3; i++) { /* edge, corner, edge with an arrow */
        Win w = {0, 0, 1, 1, T_EDGE + i, 0};
        if (ui->frame < 3) {
            u32 outer = ui->frame == 1 ? C_LIGHT : C_DARK;
            rect(&w, 0, 0, 8, 1, outer);
            if (ui->frame != 1) rect(&w, 0, 1, 8, 1, C_LIGHT);
            if (i == 1) {
                if (ui->frame != 1) rect(&w, 1, 1, 1, 7, C_LIGHT);
                rect(&w, 0, 0, 1, 8, outer);
                if (ui->frame == 2) { rect(&w, 0, 0, 2, 1, C_CLEAR); rect(&w, 0, 1, 1, 1, C_CLEAR); rect(&w, 1, 1, 1, 1, C_DARK); }
            }
        }
        if (i == 2) for (s32 r = 0; r < 4; r++) rect(&w, 3 - r, 3 + r, 1 + 2 * r, 1, C_ACCENT);
    }
    if (PICTURE_FRAME) for (u32 i = 0; i < 8; i++) { /* arrows stay clear of an edge up to 4 pixels thick */
        static const u8 FROM[8] = {1, 1, 0, 2, 7, 7, 6, 8};
        Win w = {0, 0, 1, 1, T_PICTURE + i, 0};
        frame_tile(w.base, FROM[i]);
        if ((i & 3) == 1) for (s32 r = 0; r < 3; r++) rect(&w, 3 - r, i < 4 ? 5 + r : 2 - r, 1 + 2 * r, 1, C_ACCENT);
    }
    touch(0, CANVAS_TILES);
    hist.top = hist.lines > ROWS ? hist.lines - ROWS : 0;
    hist.open = 1; hist.repeat = 0;
    history_map();
}

static void history_update(void) {
    u32 last = hist.lines > ROWS ? hist.lines - ROWS : 0, top = hist.top;
    if (keys_new & (K_A | K_B | ui->history_keys)) {
        hw_copy(canvas, kept_canvas, sizeof canvas);
        hw_copy(window_map, kept_map, sizeof window_map);
        touch(0, CANVAS_TILES); map_dirty = 1;
        hist.open = 0; say.held = 1;
        keys_new = 0;
        return;
    }
    hist.repeat = keys & (K_UP | K_DOWN) ? hist.repeat + 1 : 0;
    int go = hist.repeat == 1 || (hist.repeat > 16 && !(hist.repeat & 3));
    if (hist.repeat > 100) hist.repeat -= 64;
    if (go && (keys & K_UP) && top) top--;
    else if (go && (keys & K_DOWN) && top < last) top++;
    if (keys_new & K_LEFT) top = top > ROWS ? top - ROWS : 0;
    if (keys_new & K_RIGHT) top = top + ROWS < last ? top + ROWS : last;
    if (top != hist.top) { hist.top = top; history_map(); }
    /* Newest first, two lines a frame. */
    for (u32 i = ROWS, n = 0; i-- && n < 2;)
        if (hist.line[(top + i) % ROWS] != top + i) { history_line(top + i); n++; }
    keys_new = 0;
}

void text_update(void) {
    if (hist.open) { history_update(); return; }
    fx_update();
    if (!(keys & K_B)) say.held = 0;
    if ((say.active || (ch.busy && !choice_locked())) && (keys_new & ui->history_keys)) {
        history_open();
        keys_new = 0;
        return;
    }
    if (ch.busy) { choice_update(); return; }
    if (!say.active) return;
    if (keys_new & ui->auto_keys) { auto_on = !auto_on; say.blink = 0; }
    int skip = (keys & K_B) && !say.held && (ui->skip == 1 || (ui->skip == 2 && say.seen));
    int advance = (keys_new & K_A) || skip;
    keys_new &= ~K_A; /* consumed: must not also trigger a map interaction */
    if (say.waiting) {
        prompt(1);
        say.blink++;
        if (auto_on && say.blink >= ui->auto_delay + 2u * say.shown) advance = 1;
        if (!advance) return;
        say.shown = say.age = 0;
        prompt(0);
        say.waiting = 0;
        say.fast = 0;
        say.tick = 0;
        if (*say.p == TC_PAGE) { say.p++; clear_page(); }
        else { say.active = 0; read_set(say.str); }
        return;
    }
    if (say.age < 0xFFFF) say.age++;
    if (say.cut) {
        /* Someone cuts in. Hurried or immediate text still stays long enough to be read, unless A is pressed again. */
        if (say.cut > 1) say.cut--;
        if (skip || (say.cut == 1 && (advance || say.age >= 2u * say.shown))) { say.active = say.cut = 0; read_set(say.str); }
        return;
    }
    if (advance) { say.fast = 1; say.pause = 0; }
    if (say.pause) { say.pause--; return; }
    /* Bounded per-frame work keeps fast-forward inside one frame. */
    u32 wait = say.speed, twice = 0; /* frames per character */
    if (pref[PREF_TEXT] == 0) wait *= 2;
    else if (pref[PREF_TEXT] == 2) { twice = wait == 1; wait = (wait + 1) >> 1; }
    else if (pref[PREF_TEXT] == 3) wait = 0;
    if (say.fast || !wait) { for (u32 i = 0; i < 24 && step(); i++) {} return; }
    if (say.tick) { say.tick--; return; }
    say.tick = wait > 256 ? 255 : wait - 1;
    say.letter = 0;
    if (step() && twice) step();
    if (say.letter) audio_letter(say.who, &say.quiet);
}
