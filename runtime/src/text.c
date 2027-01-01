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
#define CHOICE_ROW 12

static Win box, name, menu, caption;
static u16 base_menu;

/* Drawing goes to shadows in EWRAM and reaches VRAM during VBlank, so a
 * half-drawn glyph or window is never visible. */
#define CANVAS_TILES 512
static EWRAM_BSS u32 canvas[CANVAS_TILES * 8];
static EWRAM_BSS u16 window_map[1024];
static u16 dirty_lo, dirty_hi; /* tile range [lo, hi) */
static u8 map_dirty, name_dirty;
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
    return n;
}
static const RvUi *ui;
static const RvFont *font;
static const u8 *glyph_rows;

static struct {
    const u8 *p;
    u8 active, waiting, no_wait, color, speed, base_speed, fast, tick, num_len, num_pos;
    u16 pause, blink;
    s16 x, y;
    u8 num[12];
} say;

static struct {
    u16 str[MAX_CHOICES];
    u8 value[MAX_CHOICES], count, cursor, busy, result, fallback, row, modal;
    u16 timeout, total;
} ch;

/* 8 one-bit pixels to 8 nibbles of 0xF. */
static u32 spread(u32 b) {
    b = (b | b << 12) & 0x000F000F;
    b = (b | b << 6) & 0x03030303;
    b = (b | b << 3) & 0x11111111;
    return b * 15;
}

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

static void glyph(const Win *w, s32 x, s32 y, u32 g, u32 c) {
    if (g >= font->count) return;
    const u8 *rows = glyph_rows + g * font->height;
    s32 maxx = w->tw * 8, maxy = w->th * 8;
    u32 sh = (x & 7) * 4;
    touch_rows(w, y, font->height);
    c *= 0x11111111u;
    for (u32 r = 0; r < font->height; r++) {
        s32 yy = y + (s32)r;
        if (!rows[r] || yy < 0 || yy >= maxy || x < 0 || x >= maxx) continue;
        u32 m = spread(rows[r]);
        u32 *d = tile_row(w, x, yy);
        *d = (*d & ~(m << sh)) | (c & (m << sh));
        if (sh && (m >> (32 - sh)) && (x | 7) + 1 < maxx) {
            d += 8;
            m >>= 32 - sh;
            *d = (*d & ~m) | (c & m);
        }
    }
}

static s32 put(const Win *w, s32 x, s32 y, u8 code, u32 c) {
    u32 g = code - 0x20;
    glyph(w, x + 1, y + 1, g, C_SHADOW);
    glyph(w, x, y, g, c);
    return g < font->count ? font->data[g] : 0;
}

static void ring(const Win *w, s32 i, u32 c) {
    s32 pw = w->tw * 8 - 2 * i, ph = w->th * 8 - 2 * i;
    rect(w, i, i, pw, 1, c); rect(w, i, i + ph - 1, pw, 1, c);
    rect(w, i, i, 1, ph, c); rect(w, i + pw - 1, i, 1, ph, c);
}

static void frame(const Win *w) {
    s32 r = w->tw * 8 - 1, b = w->th * 8 - 1;
    hw_fill(canvas + w->base * 8, C_FILL * 0x11111111u, (u32)w->tw * w->th * 32);
    touch(w->base, w->base + (u32)w->tw * w->th);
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
    return at(table(hdr->o_strings, id));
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
            if (draw) x += put(w, x, y, *p, c); else x += font->data[*p - 0x20];
        } else if (*p == TC_VAR) {
            u8 b[12]; u8 n = format_int(vars[(p[1] | p[2] << 8) & (MAX_VARS - 1)], b);
            for (u8 i = 0; i < n; i++) {
                if (draw) x += put(w, x, y, b[i], c); else x += font->data[b[i] - 0x20];
            }
            p += 2;
        } else if (*p == TC_PAUSE || *p == TC_COLOR || *p == TC_SPEED) p++;
    }
    return x;
}

void text_init(void) {
    ui = at(hdr->o_ui);
    font = at(hdr->o_font);
    glyph_rows = font->data + font->count;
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
}

void text_speed(u8 f) { say.base_speed = f; }
int text_busy(void) { return say.active; }
/* Windows are not stored: a resumed game continues with the next command. */
void text_save(void) { sv_put(say.base_speed); }
void text_load(void) { say.base_speed = sv_get(); }

static void clear_page(void) {
    rect(&box, 2, 2, box.tw * 8 - 4, box.th * 8 - 4, C_FILL);
    say.x = ui->pad_x;
    say.y = ui->pad_y;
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
    line(&name, 6, 2, string(s->name), C_NAME, 1);
    map_win(&name, 1);
}

void text_say(u16 speaker, u16 str, u8 flags) {
    int append = (flags & SAY_APPEND) && box.open;
    if (caption.open) map_win(&caption, 0);
    if (!box.open) { frame(&box); map_win(&box, 1); }
    if (!append) { clear_page(); set_name(speaker); say.color = C_TEXT; }
    say.p = string(str);
    say.active = 1;
    say.no_wait = (flags & SAY_NO_WAIT) != 0;
    say.waiting = say.fast = say.tick = say.num_len = say.num_pos = 0;
    say.pause = 0;
    say.speed = say.base_speed;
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
    const u8 *rows = glyph_rows + g * font->height;
    for (s32 r = 0; r < font->height; r++)
        for (s32 i = 0; i < 8;) {
            if (!(rows[r] >> i & 1)) { i++; continue; }
            s32 n = 1;
            while (i + n < 8 && (rows[r] >> (i + n) & 1)) n++;
            rect(&caption, x + i * s - grow, y + r * s - grow, n * s + 2 * grow, s + 2 * grow, c);
            i += n;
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
            u8 b[12]; u8 n = 0;
            if (*q >= 0x20) { b[0] = *q; n = 1; }
            else if (*q == TC_VAR) { n = format_int(vars[(q[1] | q[2] << 8) & (MAX_VARS - 1)], b); q += 2; }
            else if (*q == TC_PAUSE || *q == TC_COLOR || *q == TC_SPEED) q++;
            for (u8 i = 0; i < n; i++) {
                u32 g = b[i] - 0x20u;
                if (g >= font->count || x + 8 * size + 2 > 240) continue;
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
        if (k >= 0 && k < 4) rect(&box, x + k, y + r, 7 - 2 * k, 1, C_ACCENT);
    }
}

/* Emits one visible character; returns 0 when typing must stop this frame. */
static int step(void) {
    if (say.num_pos < say.num_len) {
        say.x += put(&box, say.x, say.y, say.num[say.num_pos++], say.color);
        return 1;
    }
    u8 c = *say.p;
    if (c >= 0x20) { say.p++; say.x += put(&box, say.x, say.y, c, say.color); return 1; }
    switch (c) {
    case TC_END:
        if (say.no_wait) say.active = 0; else { say.waiting = 1; say.blink = 0; }
        return 0;
    case TC_NEWLINE: say.p++; say.x = ui->pad_x; say.y += font->line_height; break;
    case TC_PAGE: say.waiting = 1; say.blink = 0; return 0;
    case TC_PAUSE: say.pause = say.p[1]; say.p += 2; return say.fast;
    case TC_COLOR: say.color = say.p[1] & 15; say.p += 2; break;
    case TC_VAR:
        say.num_len = format_int(vars[(say.p[1] | say.p[2] << 8) & (MAX_VARS - 1)], say.num);
        say.num_pos = 0; say.p += 3; break;
    case TC_SPEED: say.speed = say.p[1]; say.p += 2; break;
    default: say.p++;
    }
    return 1;
}

static void choice_draw(void) {
    s32 pw = menu.tw * 8;
    for (u32 i = 0; i < ch.count; i++) {
        s32 y = 4 + (s32)i * CHOICE_ROW;
        int sel = i == ch.cursor;
        rect(&menu, 3, y, pw - 6, CHOICE_ROW, sel ? C_SELECT : C_FILL);
        line(&menu, 8, y, string(ch.str[i]), sel ? C_ACCENT : C_TEXT, 1);
    }
}

static void choice_timer(void) {
    if (!ch.total) return;
    s32 full = menu.tw * 8 - 6, y = menu.th * 8 - 4;
    s32 w = (s32)((u32)full * ch.timeout / ch.total);
    rect(&menu, 3, y, w, 1, C_ACCENT);
    rect(&menu, 3 + w, y, full - w, 1, C_FILL);
}

void choice_begin(void) { ch.count = 0; ch.row = 0xFF; ch.modal = 0; }
void choice_place(u8 row, u8 modal) { ch.row = row; ch.modal = modal; }
void choice_add(u16 s, u8 v) {
    if (ch.count >= MAX_CHOICES) return; /* compiler rejects this statically */
    ch.str[ch.count] = s; ch.value[ch.count++] = v;
}
void choice_show(u16 timeout, u8 fallback) {
    ch.cursor = 0; ch.fallback = fallback; ch.timeout = ch.total = timeout;
    ch.result = fallback;
    if (!ch.count) { ch.busy = 0; return; }
    s32 w = 0;
    for (u32 i = 0; i < ch.count; i++) {
        s32 lw = line(&menu, 0, 0, string(ch.str[i]), 0, 0);
        if (lw > w) w = lw;
    }
    w = (w + 16 + 7) >> 3;
    if (w > CHOICE_MAX_W) w = CHOICE_MAX_W;
    s32 h = (ch.count * CHOICE_ROW + 9 + 7) >> 3;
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
    else if (ch.total) {
        ch.timeout--;
        choice_timer();
        if (!ch.timeout) { ch.result = ch.fallback; done = 1; }
    }
    if (done) { map_win(&menu, 0); ch.busy = 0; keys_new &= ~(ch.modal ? K_A | K_START : K_A); }
}

void text_update(void) {
    if (ch.busy) { choice_update(); return; }
    if (!say.active) return;
    int advance = (keys_new & K_A) || (keys & K_B);
    keys_new &= ~K_A; /* consumed: must not also trigger a map interaction */
    if (say.waiting) {
        prompt(1);
        say.blink++;
        if (!advance) return;
        prompt(0);
        say.waiting = 0;
        say.fast = 0;
        say.tick = 0;
        if (*say.p == TC_PAGE) { say.p++; clear_page(); }
        else say.active = 0;
        return;
    }
    if (advance) { say.fast = 1; say.pause = 0; }
    if (say.pause) { say.pause--; return; }
    /* Bounded per-frame work keeps fast-forward inside one frame. */
    if (say.fast || !say.speed) { for (u32 i = 0; i < 24 && step(); i++) {} return; }
    if (say.tick) { say.tick--; return; }
    say.tick = say.speed - 1;
    step();
}
