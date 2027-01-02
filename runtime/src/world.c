/* Top-down exploration: map, actors, conditional pages and patches. */
#include "rv.h"

enum { DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP };
static const s8 DX[4] = {0, -1, 1, 0}, DY[4] = {1, 0, 0, -1};

typedef struct {
    s16 cx, cy;        /* cell */
    s16 px, py;        /* pixel position of the cell's top-left */
    const RvSheet *sheet;
    const RvPage *page;
    u8 dir, w, h, speed;
    u8 anim, moving, steps, roam; /* roam: the player walks freely in this frame */
    u8 go, beside;     /* direction of the steps; last moved by an event beside the story */
    u8 slot, pal, idle, hidden;
    u16 drawn;         /* sheet frame currently in VRAM, NONE = reload */
    u16 pause;         /* frames still to wait at a point of the path */
    u8 goal, back, there; /* point it walks to (NO_GOAL = look for it), towards the first point, has arrived */
} Actor;
#define NO_GOAL 0xFF

static EWRAM_BSS Actor act[MAX_OBJECTS + 1]; /* 0 = player */
static EWRAM_BSS u16 layers[3][MAX_CELLS];
static EWRAM_BSS u8 solid[MAX_CELLS];
static const RvMap *map;
static const RvObject *objs;
static u16 n_act;
static u32 patch_mask;
static u8 vram_ready, enter_pending, menu_pressed, use_pressed;
static s8 newest = -1; /* direction pressed last, as long as it is held */
static s16 view_tx, view_ty;
static u8 view_valid;
static const RvSheet *pal_sheet[12];
static EWRAM_BSS struct { u16 cell, value, block; u8 layer; } edits[MAX_EDITS];
static u32 n_edits;
/* What the camera looks at: an object, or a fixed point (obj = NONE). */
static struct { u8 obj; s16 x, y, x0, y0; u16 t, n; } cam;
static u8 talking; /* object whose commands the story runs, 0 none */
static u8 diagonal; /* parts of a pixel while walking diagonally, see `pace` */
static s8 leave_from; /* object whose region the player is standing in, -1 none */

void world_reset(void) { map = NULL; n_act = 0; vram_ready = 0; enter_pending = menu_pressed = use_pressed = 0; newest = -1; leave_from = -1; n_edits = 0; cam.obj = 0; cam.n = 0; rv_debug.map = RV_NONE16; talking = 0; vm_beside_clear(); }

static u32 cell_at(s32 x, s32 y) { return (u32)y * map->w + (u32)x; }
static int inside(s32 x, s32 y) { return x >= 0 && y >= 0 && x < map->w && y < map->h; }

/* --- Conditional state ---------------------------------------------------- */
static void set_sheet(Actor *a, u16 id) {
    const RvSheet *s = id < hdr->n_sheets ? at(table(hdr->o_sheets, id)) : NULL;
    if (s != a->sheet) { a->sheet = s; a->drawn = RV_NONE16; a->anim = 0; }
}

static void select_page(u32 i, int reset) {
    const RvObject *o = &objs[i - 1];
    const RvPage *p = at(o->o_pages), *best = NULL;
    for (u32 k = 0; k < o->n_pages; k++) /* last matching page wins */
        if (p[k].cond == RV_NONE32 || vm_eval(p[k].cond)) best = &p[k];
    Actor *a = &act[i];
    if (best == a->page && !reset) return;
    if (!a->page || !best || reset || best->o_path != a->page->o_path) { a->goal = NO_GOAL; a->back = a->there = 0; a->pause = 0; }
    a->page = best;
    if (a->beside) a->steps = 0;
    vm_beside(i, best && best->trigger == TRIG_BESIDE ? best->script : RV_NONE32);
    if (!best) { a->sheet = NULL; return; }
    set_sheet(a, best->sheet);
    a->dir = best->dir;
    a->speed = best->speed;
    if (reset && best->trigger == TRIG_AUTO) enter_pending = 1;
}

static void apply_patches(int force) {
    const RvPatch *p = at(map->o_patches);
    u32 mask = 0;
    for (u32 i = 0; i < map->n_patches; i++) if (vm_eval(p[i].cond)) mask |= 1u << i;
    if (mask == patch_mask && !force) return;
    patch_mask = mask;
    u32 cells = (u32)map->w * map->h;
    const u16 *src = at(map->o_layers);
    for (u32 l = 0; l < 3; l++) hw_copy(layers[l], src + l * ((cells + 1) & ~1u), (cells * 2 + 3) & ~3u);
    hw_copy(solid, at(map->o_collision), (cells + 3) & ~3u);
    for (u32 i = 0; i < map->n_patches; i++) {
        if (!(mask >> i & 1)) continue;
        const RvPatchCell *c = at(p[i].o_cells);
        for (u32 k = 0; k < p[i].n_cells; k++) {
            if (c[k].layer < 3) layers[c[k].layer][c[k].cell] = c[k].value;
            else solid[c[k].cell] = c[k].value;
        }
    }
    for (u32 i = 0; i < n_edits; i++) { /* changes made by commands stay on top */
        if (edits[i].layer < 3) layers[edits[i].layer][edits[i].cell] = edits[i].value;
        else solid[edits[i].cell] = edits[i].value;
    }
    view_valid = 0;
}

static void refresh(int reset) {
    apply_patches(reset);
    for (u32 i = 1; i < n_act; i++) select_page(i, reset);
    /* VRAM slots and palette banks follow the set of visible sheets. */
    u32 slot = 0, pals = 0;
    for (u32 i = 0; i < n_act; i++) {
        Actor *a = &act[i];
        if (!a->sheet || a->hidden) continue;
        if (slot >= MAX_ACTORS) { rv_debug.error = ERR_NO_SLOT; a->sheet = NULL; continue; }
        if (a->slot != slot) { a->slot = slot; a->drawn = RV_NONE16; }
        slot++;
        u32 k = 0;
        while (k < pals && pal_sheet[k] != a->sheet) k++;
        if (k == pals) {
            if (pals >= ARRAY_LEN(pal_sheet)) { rv_debug.error = ERR_NO_SLOT; k = 0; }
            else {
                pal_sheet[pals++] = a->sheet;
                video_palette(256 + k * 16, at(a->sheet->o_palette), 16);
            }
        }
        a->pal = k;
    }
}

/* --- Map loading ---------------------------------------------------------- */
static void camera(void) {
    s32 mw = map->w * 16, mh = map->h * 16, x = cam.x, y = cam.y;
    if (cam.obj < n_act) { x = act[cam.obj].px + 8; y = act[cam.obj].py + 8; }
    x -= 120; y -= 80;
    if (x > mw - 240) x = mw - 240;
    if (x < 0) x = mw < 240 ? (mw - 240) / 2 : 0;
    if (y > mh - 160) y = mh - 160;
    if (y < 0) y = mh < 160 ? (mh - 160) / 2 : 0;
    if (cam.n) { /* ease in and out */
        s32 u = ++cam.t * 256 / cam.n, e = (u * u * (768 - 2 * u)) >> 16;
        if (cam.t >= cam.n) { cam.n = 0; e = 256; }
        x = cam.x0 + (((x - cam.x0) * e) >> 8); y = cam.y0 + (((y - cam.y0) * e) >> 8);
    }
    cam_x = x; cam_y = y;
}

static void place(Actor *a, s32 x, s32 y) {
    a->cx = x; a->cy = y; a->px = x * 16; a->py = y * 16;
    a->moving = a->steps = a->beside = a->roam = 0;
    a->goal = NO_GOAL; a->back = a->there = 0; a->pause = 0;
}

static int region_at(s32 x, s32 y, u8 trigger) {
    for (u32 i = 1; i < n_act; i++) {
        const Actor *a = &act[i];
        if (a->page && !a->hidden && a->page->trigger == trigger && x >= a->cx && y >= a->cy && x < a->cx + a->w && y < a->cy + a->h) return (int)i;
    }
    return -1;
}

void world_load(u16 id, u16 x, u16 y, u8 dir) {
    if (id >= hdr->n_maps) { rv_debug.error = ERR_BAD_REF; return; }
    map = at(table(hdr->o_maps, id));
    objs = at(map->o_objects);
    n_act = map->n_objects + 1;
    rv_debug.map = id;
    vm_beside_clear(); talking = 0;
    u8 keep = act[0].dir;
    for (u32 i = 0; i < n_act; i++) { act[i] = (Actor){0}; act[i].drawn = RV_NONE16; act[i].slot = 0xFF; act[i].w = act[i].h = 1; }
    place(&act[0], x, y);
    act[0].dir = dir > 3 ? keep : dir;
    act[0].speed = hdr->player_speed;
    set_sheet(&act[0], hdr->player_sheet);
    for (u32 i = 1; i < n_act; i++) {
        place(&act[i], objs[i - 1].x, objs[i - 1].y);
        act[i].w = objs[i - 1].w; act[i].h = objs[i - 1].h;
    }
    enter_pending = 0;
    n_edits = 0; cam.obj = 0; cam.n = 0;
    refresh(1);
    if (map->enter_script != RV_NONE16) enter_pending = 1;
    vars_dirty = 0;
    vram_ready = 0;
    leave_from = region_at(x, y, TRIG_LEAVE);
    camera(); /* a camera movement may start from here in this very frame */
    world_show();
}

/* Puts the loaded map (back) on screen. World state lives in EWRAM, so coming
 * back from a narrative sequence resumes exactly where the player stood. */
void world_show(void) {
    if (!map) { rv_debug.error = ERR_BAD_REF; return; }
    if (video_mode == MODE_EXPLORE && vram_ready) return;
    chars_reset();
    video_set_explore();
    video_palette(0, at(map->o_palette), map->n_palettes * 16);
    video_cycles(at(map->o_cycles), map->n_cycles);
    video_queue(VRAM, at(map->o_tiles), map->n_tiles * 32);
    video_moves(at(map->o_moving), map->n_moving);
    vram_ready = 1;
    view_valid = 0;
}

void world_resume(void) { if (map && video_mode != MODE_EXPLORE) world_show(); }

/* --- Background streaming -------------------------------------------------- */
IWRAM_CODE static void draw_tiles(s32 tx, s32 ty, s32 w, s32 h) {
    const u16 *meta = (const u16 *)(pack + map->o_meta);
    s32 mw = map->w, mh = map->h;
    for (s32 y = ty; y < ty + h; y++)
        for (s32 x = tx; x < tx + w; x++) {
            u32 d = (u32)(y & 31) * 32 + (u32)(x & 31);
            /* A map that fills the screen continues a little beyond its edges, for shake, waves and slides. */
            s32 px = mw < 15 ? x : x < 0 ? 0 : x >= mw * 2 ? mw * 2 - 1 : x, py = mh < 10 ? y : y < 0 ? 0 : y >= mh * 2 ? mh * 2 - 1 : y;
            s32 cx = px >> 1, cy = py >> 1;
            if (cx < 0 || cy < 0 || cx >= mw || cy >= mh) {
                shadow_map[0][d] = shadow_map[1][d] = shadow_map[2][d] = 0;
                continue;
            }
            s32 c = cy * mw + cx, q = (py & 1) * 2 + (px & 1);
            /* BG1 = foreground, BG2 = detail, BG3 = ground */
            shadow_map[2][d] = meta[layers[0][c] * 4 + q];
            shadow_map[1][d] = meta[layers[1][c] * 4 + q];
            shadow_map[0][d] = meta[layers[2][c] * 4 + q];
        }
    shadow_dirty = 1;
}

static void stream(void) {
    /* 32 columns for 30 on screen: at least 4 pixels to spare on either side, for shake and waves. */
    s32 tx = (cam_x + 4) >> 3, ty = cam_y >> 3;
    s32 dx = tx - view_tx, dy = ty - view_ty;
    if (!view_valid || dx > 1 || dx < -1 || dy > 1 || dy < -1) draw_tiles(tx - 1, ty - 1, 32, 23);
    else {
        if (dx) draw_tiles(dx > 0 ? tx + 30 : tx - 1, ty - 1, 1, 23);
        if (dy) draw_tiles(tx - 1, dy > 0 ? ty + 21 : ty - 1, 32, 1);
    }
    view_tx = tx; view_ty = ty; view_valid = 1;
}

/* --- Movement -------------------------------------------------------------- */
/* Free walking: the player's feet, 10x10 pixels at the bottom of a figure's 16x16. */
enum { FEET_X = 3, FEET_Y = 6, FEET = 10 };
static int feet_in(s32 px, s32 py, s32 x, s32 y, s32 w, s32 h) {
    return px + FEET_X < x + w && px + FEET_X + FEET > x && py + FEET_Y < y + h && py + FEET_Y + FEET > y;
}
static int blocks(const Actor *a) { return !a->hidden && a->page && a->page->flags & PAGE_SOLID; }

/* By the player or an object that blocks the way. */
static int occupied(u32 self, s32 x, s32 y) {
    for (u32 i = 0; i < n_act; i++) {
        if (i == self) continue;
        const Actor *a = &act[i];
        if (i && !blocks(a)) continue;
        if (!i && hdr->player_walk == WALK_FREE && !a->moving) { if (feet_in(a->px, a->py, x * 16, y * 16, 16, 16)) return 1; continue; }
        if (x >= a->cx && y >= a->cy && x < a->cx + a->w && y < a->cy + a->h) return 1;
    }
    return 0;
}

static int blocked(u32 self, s32 x, s32 y) { return !inside(x, y) || solid[cell_at(x, y)] || occupied(self, x, y); }

static void begin_step(Actor *a, u8 dir) {
    a->dir = dir;
    a->cx += DX[dir]; a->cy += DY[dir];
    a->moving = 1;
}

/* Pixels to go in this frame, in each direction. Diagonally 181/256, so that the speed is the same;
 * both directions get the same number, which keeps the line straight. */
static s32 pace(const Actor *a, int both) {
    s32 v = a->speed ? a->speed : 1;
    if (!both) return v;
    u32 p = diagonal + (u32)v * 181;
    diagonal = p;
    return p >> 8;
}
static s32 toward(s32 from, s32 to, s32 v) { return to > from + v ? from + v : to < from - v ? from - v : to; }

/* Pixels a sheet walks with one picture. `anim` counts pixels, so the feet keep up at
 * every speed: step A, stand, step B, stand. */
static u32 stride(const Actor *a) { return a->sheet && a->sheet->stride ? a->sheet->stride : 8; }

/* Returns 1 on the frame an actor arrives in its cell. */
static int glide(Actor *a) {
    u32 s = stride(a);
    if (a->roam) return 0;
    if (!a->moving) { a->anim = a->anim && a->anim <= 2 * s ? 2 * s : 0; return 0; } /* next time the other foot */
    s32 tx = a->cx * 16, ty = a->cy * 16, v = a->speed ? a->speed : 1;
    a->anim = a->anim + v > 4 * (s32)s ? a->anim + v - 4 * (s32)s : a->anim + v;
    /* Both only for the player: diagonally, or back to the cells after walking freely. */
    v = pace(a, a->px != tx && a->py != ty);
    a->px = toward(a->px, tx, v); a->py = toward(a->py, ty, v);
    if (a->px != tx || a->py != ty) return 0;
    a->moving = 0;
    return 1;
}

static void run_page(u32 i) {
    const RvPage *p = act[i].page;
    use_pressed = 0;
    if (!p || p->script == RV_NONE32) return;
    if ((p->flags & PAGE_FACE_PLAYER) && act[i].sheet) world_face(i, 0xFE);
    vm_start(p->script);
    talking = i;
}

/* The object at a point of the map that A is for, where it stands or is seen. */
static int used_at(s32 x, s32 y) {
    if (x < 0 || y < 0) return -1;
    int i = region_at(x >> 4, y >> 4, TRIG_ACTION);
    for (u32 k = 1; i < 0 && k < n_act; k++) {
        const Actor *a = &act[k];
        if (a->page && !a->hidden && a->page->trigger == TRIG_ACTION && x >= a->px && y >= a->py && x < a->px + a->w * 16 && y < a->py + a->h * 16) i = (int)k;
    }
    return i;
}
static int interact(void) {
    const Actor *p = &act[0];
    int i = -1;
    if (hdr->player_walk == WALK_FREE) { /* far enough for the next cell from anywhere in this one; before the middle of the feet, then their edges */
        s32 x = p->px + FEET_X + FEET / 2, y = p->py + FEET_Y + FEET / 2, dx = DX[p->dir], dy = DY[p->dir];
        x += dx * 17; y += dy * 17;
        i = used_at(x, y);
        if (i < 0) i = used_at(x - (dy ? FEET / 2 : 0), y - (dx ? FEET / 2 : 0));
        if (i < 0) i = used_at(x + (dy ? FEET / 2 - 1 : 0), y + (dx ? FEET / 2 - 1 : 0));
    }
    else i = region_at(p->cx + DX[p->dir], p->cy + DY[p->dir], TRIG_ACTION);
    if (i < 0) i = region_at(p->cx, p->cy, TRIG_ACTION);
    if (i < 0) return 0;
    run_page(i);
    return 1;
}

static int arrived(void) {
    s32 x = act[0].cx, y = act[0].cy;
    int now = region_at(x, y, TRIG_LEAVE);
    if (leave_from >= 0 && leave_from != now) {
        int i = leave_from;
        leave_from = now;
        run_page(i);
        if (vm_active()) return 1;
    }
    leave_from = now;
    int i = region_at(x, y, TRIG_ENTER);
    if (i < 0) return 0;
    run_page(i);
    return vm_active();
}

/* --- Free walking --- */
/* Would the player run into something there? What they already stand in does not hold them. */
static int bumps(s32 px, s32 py) {
    const Actor *p = &act[0];
    s32 l = px + FEET_X, t = py + FEET_Y, r = l + FEET - 1, b = t + FEET - 1;
    if (px < 0 || py < 0 || px > map->w * 16 - 16 || py > map->h * 16 - 16) return 1;
    for (s32 y = t >> 4; y <= b >> 4; y++)
        for (s32 x = l >> 4; x <= r >> 4; x++)
            if (solid[cell_at(x, y)] && !feet_in(p->px, p->py, x * 16, y * 16, 16, 16)) return 1;
    for (u32 i = 1; i < n_act; i++) {
        const Actor *a = &act[i];
        if (!blocks(a)) continue;
        s32 w = a->w * 16, h = a->h * 16; /* where it is seen, and where it is going */
        if (feet_in(px, py, a->px, a->py, w, h) && !feet_in(p->px, p->py, a->px, a->py, w, h)) return 1;
        if (a->moving && feet_in(px, py, a->cx * 16, a->cy * 16, w, h) && !feet_in(p->px, p->py, a->cx * 16, a->cy * 16, w, h)) return 1;
    }
    return 0;
}
static int advance(s32 sx, s32 sy, s32 n) { /* as far as possible; n is at most the walking speed */
    Actor *p = &act[0];
    if (!bumps(p->px + sx * n, p->py + sy * n)) { p->px += sx * n; p->py += sy * n; return n; }
    s32 k = 0;
    while (k < n && !bumps(p->px + sx, p->py + sy)) { p->px += sx; p->py += sy; k++; }
    return k;
}
static void roam(s32 sx, s32 sy) {
    Actor *p = &act[0];
    if (sx && sy) { /* along a wall only one way is left, at full speed */
        int x = !bumps(p->px + sx, p->py), y = !bumps(p->px, p->py + sy);
        if (x != y) { if (x) sy = 0; else sx = 0; }
    }
    u8 h = sx < 0 ? DIR_LEFT : DIR_RIGHT, v = sy < 0 ? DIR_UP : DIR_DOWN;
    if (!sy || (sx && p->dir != v && (p->dir == h || newest == h))) p->dir = h; else p->dir = v;
    s32 n = pace(p, sx && sy), gone = 0;
    if (sx) gone += advance(sx, 0, n);
    if (sy) gone += advance(0, sy, n);
    if (!gone && !(sx && sy)) /* caught on a corner: around it, if there is room within a few pixels */
        for (s32 side = -1; side <= 1 && !gone; side += 2) {
            s32 ox = sy ? side : 0, oy = sx ? side : 0, room = 16 - FEET;
            if (bumps(p->px + ox * room + sx, p->py + oy * room + sy)) continue;
            for (s32 k = 0; k < n && bumps(p->px + sx, p->py + sy); k++) { if (!advance(ox, oy, 1)) break; gone++; }
        }
    if (!gone) return;
    p->roam = 1;
    s32 s = 4 * (s32)stride(p), a = p->anim + (p->speed ? p->speed : 1);
    p->anim = a > s ? a - s : a;
    s32 cx = (p->px + FEET_X + FEET / 2) >> 4, cy = (p->py + FEET_Y + FEET / 2) >> 4;
    if (cx == p->cx && cy == p->cy) return;
    p->cx = cx; p->cy = cy;
    arrived();
}

static void player_input(void) {
    Actor *p = &act[0];
    if (keys_new & K_START) menu_pressed = 1; /* remembered until the step ends */
    if (keys_new & K_A) use_pressed = 1;
    static const u16 K[4] = {K_DOWN, K_LEFT, K_RIGHT, K_UP};
    for (int d = 0; d < 4; d++) if (keys_new & K[d]) newest = d;
    if (newest >= 0 && !(keys & K[newest])) newest = -1;
    p->roam = 0;
    if (p->moving) return;
    int use = use_pressed;
    use_pressed = 0;
    if (use && interact()) return;
    int menu = menu_pressed;
    menu_pressed = 0;
    if (menu && hdr->menu_script != RV_NONE16) { vm_menu(); return; }
    s32 sx = (keys & K_RIGHT ? 1 : 0) - (keys & K_LEFT ? 1 : 0), sy = (keys & K_DOWN ? 1 : 0) - (keys & K_UP ? 1 : 0);
    if (hdr->player_walk == WALK_FREE) {
        if (sx || sy) roam(sx, sy);
        return;
    }
    if (hdr->player_walk == WALK_DIAGONAL && sx && sy) {
        int x = !blocked(0, p->cx + sx, p->cy), y = !blocked(0, p->cx, p->cy + sy);
        u8 h = sx < 0 ? DIR_LEFT : DIR_RIGHT, v = sy < 0 ? DIR_UP : DIR_DOWN;
        if (x && y && !blocked(0, p->cx + sx, p->cy + sy)) { /* not around corners */
            if (p->dir != h && p->dir != v) p->dir = newest == h ? h : v;
            p->cx += sx; p->cy += sy; p->moving = 1; diagonal = 0;
            return;
        }
        if (x != y) { begin_step(p, x ? h : v); return; }
    }
    /* Newest press wins; otherwise keep heading the same way while held. */
    int dir = newest;
    if (dir < 0 && keys & K[p->dir]) dir = p->dir;
    for (int d = 0; dir < 0 && d < 4; d++) if (keys & K[d]) dir = d;
    if (dir < 0) return;
    p->dir = dir;
    if (!blocked(0, p->cx + DX[dir], p->cy + DY[dir])) begin_step(p, dir);
}

static void wander(u32 i) {
    Actor *a = &act[i];
    if (a->moving || a->steps || a->hidden || !a->page || a->page->move != MOVE_WANDER) return;
    if (a->idle) { a->idle--; return; }
    u32 r = rng_next();
    a->idle = 40 + (r >> 8 & 63);
    u8 d = r & 3;
    a->dir = d;
    if (!blocked(i, a->cx + DX[d], a->cy + DY[d])) begin_step(a, d);
}

/* --- Paths. A figure that is on its path goes on from there, any other one walks to the first point. */
static const RvPathPoint *path_points(const RvPath *w) { return (const RvPathPoint *)(w + 1); }
static int between(s32 v, s32 a, s32 b) { return a < b ? v >= a && v <= b : v >= b && v <= a; }
static u8 path_find(const Actor *a, const RvPath *w) {
    const RvPathPoint *p = path_points(w);
    for (u32 i = 0; i < w->n; i++) if (p[i].x == a->cx && p[i].y == a->cy) return i;
    for (u32 i = 0; i < w->n; i++) {
        u32 k = i + 1u < w->n ? i + 1u : 0;
        if (!k && w->mode != PATH_CIRCLE) break;
        if (between(a->cx, p[i].x, p[k].x) && between(a->cy, p[i].y, p[k].y)) return k;
    }
    return 0;
}
/* The point after this one; the same one if the path ends here. */
static u8 path_next(Actor *a, const RvPath *w) {
    u32 i = a->goal, last = w->n - 1u;
    if (!last) return i;
    if (w->mode == PATH_CIRCLE) return i < last ? i + 1 : 0;
    if (w->mode == PATH_ONCE) return i < last ? i + 1 : i;
    if (i == last) a->back = 1;
    if (!i) a->back = 0;
    return a->back ? i - 1 : i + 1;
}
/* Walls and whoever blocks the way are waited for. Somebody who does not block the way passes through others. */
static int path_blocked(u32 i, u8 d) {
    const Actor *a = &act[i];
    s32 x = a->cx + DX[d], y = a->cy + DY[d];
    return !inside(x, y) || solid[cell_at(x, y)] || (a->page->flags & PAGE_SOLID && occupied(i, x, y));
}
static void follow(u32 i) {
    Actor *a = &act[i];
    if (a->moving || a->steps || a->hidden || !a->page || a->page->move != MOVE_PATH || !a->page->o_path) return;
    const RvPath *w = at(a->page->o_path);
    const RvPathPoint *p = path_points(w);
    if (a->goal >= w->n) a->goal = path_find(a, w);
    if (a->cx == p[a->goal].x && a->cy == p[a->goal].y) {
        if (!a->there) { a->there = 1; a->pause = p[a->goal].wait; }
        if (p[a->goal].face < 4) a->dir = p[a->goal].face;
        if (a->pause) { a->pause--; return; }
        u8 next = path_next(a, w);
        if (next == a->goal) return;
        a->goal = next; a->there = 0;
    }
    s32 dx = p[a->goal].x - a->cx, dy = p[a->goal].y - a->cy;
    if (!dx && !dy) return; /* two points in one place: that one is next */
    u8 d = dx ? (dx < 0 ? DIR_LEFT : DIR_RIGHT) : dy < 0 ? DIR_UP : DIR_DOWN;
    if (dx && dy && path_blocked(i, d)) d = dy < 0 ? DIR_UP : DIR_DOWN; /* only after it was moved away from its path */
    a->there = 0; a->dir = d;
    if (!path_blocked(i, d)) begin_step(a, d);
}

/* Scripted walking continues while a script runs and ignores collision, so a
 * cutscene can never stall on a badly placed object. Events beside the story go through
 * walls too, but wait for the player and for objects that are in the way. */
void world_walk(u8 o, u8 dir, u8 cells, int beside) {
    if (o >= n_act || dir > 3) return;
    Actor *a = &act[o];
    a->go = dir;
    if (!beside && !a->beside) {
        a->dir = dir;
        if (a->moving) { a->px = a->cx * 16; a->py = a->cy * 16; a->moving = 0; }
    }
    a->steps = cells; a->beside = beside;
}
int world_walks(u8 o) { return o < n_act && (act[o].steps || act[o].moving); }
/* Talking, or moved by the story: events beside it have to wait. */
int world_held(u8 o) { return o && o < n_act && vm_active() && (talking == o || (!act[o].beside && act[o].steps)); }
static int must_wait(u32 i) {
    const Actor *a = &act[i];
    if (!a->beside) return 0;
    if (world_held(i)) return 1;
    return a->page && a->page->flags & PAGE_SOLID && occupied(i, a->cx + DX[a->go], a->cy + DY[a->go]);
}
int world_walking(void) {
    if (video_mode != MODE_EXPLORE) return 0; /* nobody moves while the map is away */
    for (u32 i = 0; i < n_act; i++) if (!act[i].beside && (act[i].steps || act[i].moving)) return 1;
    return 0;
}
void world_face(u8 o, u8 dir) {
    if (o >= n_act) return;
    if (dir == 0xFE) {
        s32 dx = act[0].px - act[o].px, dy = act[0].py - act[o].py;
        s32 ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy;
        dir = ax > ay ? (dx < 0 ? DIR_LEFT : DIR_RIGHT) : (dy < 0 ? DIR_UP : DIR_DOWN);
    }
    act[o].dir = dir & 3;
}
void world_teleport(u8 o, u16 x, u16 y, int beside) { if (o < n_act) { place(&act[o], x, y); act[o].beside = beside; } }

void world_visible(u8 o, u8 visible) {
    if (o >= n_act) return;
    act[o].hidden = !visible;
    vars_dirty = 1; /* sprite slots are handed out again */
}

/* Lasts until the map is loaded again. The compiler keeps the number of cells in bounds. */
void world_tile(u16 m, u8 layer, u16 cell, u16 block) {
    if (!map || rv_debug.map != m || cell >= (u32)map->w * map->h || layer > 3) return;
    u32 v = layer == 3 ? block != 0 : 0;
    if (layer < 3 && block != RV_NONE16) {
        const u16 *ids = at(map->o_tile_ids);
        for (u32 i = 0; i < map->n_meta; i++) if (ids[i] == block) { v = i; break; }
    }
    u32 i = 0;
    while (i < n_edits && (edits[i].cell != cell || edits[i].layer != layer)) i++;
    if (i == MAX_EDITS) { rv_debug.error = ERR_NO_SLOT; return; }
    if (i == n_edits) n_edits++;
    edits[i].cell = cell; edits[i].layer = layer; edits[i].value = v; edits[i].block = block;
    if (layer == 3) { solid[cell] = v; return; }
    layers[layer][cell] = v;
    if (video_mode != MODE_EXPLORE) { view_valid = 0; return; }
    if (!view_valid) return;
    /* Only this cell: events beside the story may do this all the time. */
    s32 x = cell % map->w * 2, y = cell / map->w * 2;
    for (s32 i = 0; i < 4; i++) {
        s32 dx = x + (i & 1) - (view_tx - 1), dy = y + (i >> 1) - (view_ty - 1);
        if (dx >= 0 && dx < 32 && dy >= 0 && dy < 23) draw_tiles(x + (i & 1), y + (i >> 1), 1, 1);
    }
}

void world_camera(u8 obj, s16 x, s16 y, u16 frames) {
    cam.obj = obj; cam.x = x; cam.y = y;
    cam.x0 = cam_x; cam.y0 = cam_y;
    cam.t = 0; cam.n = frames;
}
int world_panning(void) { return cam.n && map && video_mode == MODE_EXPLORE; }

u32 world_script(u8 o) { return o && o < n_act && act[o].page ? act[o].page->script : RV_NONE32; }
void world_skip_enter(void) { enter_pending = 0; }

void world_update(void) {
    if (!map) return;
    if (vars_dirty) { vars_dirty = 0; refresh(0); }
    if (!vm_active()) talking = 0;
    if (video_mode != MODE_EXPLORE) return;
    int player_arrived = 0;
    for (u32 i = 0; i < n_act; i++) {
        Actor *a = &act[i];
        if (a->steps && !a->moving && !must_wait(i)) { a->steps--; begin_step(a, a->go); }
        if (glide(a) && !i) player_arrived = 1;
    }
    if (!vm_active() && enter_pending) {
        enter_pending = 0;
        if (map->enter_script != RV_NONE16) vm_start(table(hdr->o_scripts, map->enter_script));
        else for (u32 i = 1; i < n_act && !vm_active(); i++)
            if (act[i].page && act[i].page->trigger == TRIG_AUTO) run_page(i);
    }
    if (vm_active()) use_pressed = act[0].roam = 0;
    else {
        if (!player_arrived || !arrived()) player_input();
        for (u32 i = 1; i < n_act; i++) { wander(i); follow(i); }
    }
    camera();
    rv_debug.player_x = act[0].cx; rv_debug.player_y = act[0].cy;
}

/* --- Drawing --------------------------------------------------------------- */
static void draw_actor(Actor *a) {
    const RvSheet *s = a->sheet;
    if (!s) return;
    u32 f = 0;
    if ((a->moving || a->steps || a->roam) && a->anim && s->frames > 1) {
        u32 k = (a->anim - 1u) / stride(a);
        f = k & 1 ? 0 : k && s->frames > 2 ? 2 : 1;
    }
    if (s->dirs == 4) f += a->dir * s->frames;
    u32 tile = a->slot * 16u;
    if (a->drawn != f) {
        a->drawn = f;
        u32 n = s->tiles_per_frame * 32u;
        video_queue(OBJ_TILES + tile * 32, (const u8 *)at(s->o_tiles) + f * n, n);
    }
    /* Feet stand on the cell: taller art extends upward. */
    s32 x = a->px + 8 - s->w / 2 - cam_x, y = a->py + 16 - s->h - cam_y;
    video_obj(x, y, s->shape << 14, s->size << 14, tile | 2 << 10 | a->pal << 12);
}

void world_draw(void) {
    if (!map || video_mode != MODE_EXPLORE) return;
    stream();
    /* Lower OAM index draws in front: emit actors from bottom to top. */
    u8 order[MAX_ACTORS]; u32 n = 0;
    for (u32 i = 0; i < n_act; i++) {
        if (!act[i].sheet || act[i].hidden || n >= MAX_ACTORS) continue;
        u32 k = n++;
        while (k && act[order[k - 1]].py < act[i].py) { order[k] = order[k - 1]; k--; }
        order[k] = i;
    }
    for (u32 k = 0; k < n; k++) draw_actor(&act[order[k]]);
}

/* --- Saved state ------------------------------------------------------------ */
void world_save_ref(void) { sv_put(map ? key_of(KEY_MAP, rv_debug.map) : 0); }
int world_check(void) { u32 k = sv_get(); return !k || key_find(KEY_MAP, k) != RV_NONE16; }

void world_save(void) {
    if (!map) return;
    sv_put(n_act - 1u);
    sv_put(enter_pending);
    for (u32 i = 0; i < n_act; i++) {
        sv_put(i ? objs[i - 1].key : 0);
        /* Cells fit 13 bits (at most 8192 per map); steps still to walk are not kept. */
        /* Events beside the story start over after loading, so what they move goes back to its place. */
        const Actor *a = &act[i];
        u32 x = a->beside ? objs[i - 1].x : a->cx, y = a->beside ? objs[i - 1].y : a->cy;
        sv_put(x | y << 14 | (u32)a->dir << 28);
    }
}

void world_load_state(u32 map_key) {
    world_reset();
    if (!map_key) return;
    u32 n = sv_get(), pending = sv_get();
    sv_get();
    u32 p = sv_get();
    u32 id = key_find(KEY_MAP, map_key);
    const RvMap *m = at(table(hdr->o_maps, id));
    s32 x = p & 0x3FFF, y = p >> 14 & 0x3FFF;
    if (x >= m->w) x = m->w - 1; /* the map may have shrunk since */
    if (y >= m->h) y = m->h - 1;
    world_load(id, x, y, p >> 28);
    enter_pending = pending;
    for (; n; n--) {
        u32 key = sv_get(), q = sv_get();
        s32 ox = q & 0x3FFF, oy = q >> 14 & 0x3FFF;
        for (u32 i = 1; i < n_act; i++) {
            if (objs[i - 1].key != key || ox >= map->w || oy >= map->h) continue;
            place(&act[i], ox, oy);
            act[i].dir = q >> 28 & 3;
        }
    }
}

/* Visibility, changed cells and the camera. A camera movement is stored as finished. */
void world_save_extra(void) {
    if (!map) return;
    u32 n = 0;
    for (u32 i = 1; i < n_act; i++) n += act[i].hidden;
    sv_put(act[0].hidden | (cam.obj == 0xFF ? 2u : 0) | n << 8 | n_edits << 16);
    sv_put(cam.obj && cam.obj < n_act ? objs[cam.obj - 1].key : 0);
    sv_put((u16)cam.x | (u32)(u16)cam.y << 16);
    for (u32 i = 1; i < n_act; i++) if (act[i].hidden) sv_put(objs[i - 1].key);
    for (u32 i = 0; i < n_edits; i++) { sv_put(edits[i].cell | (u32)edits[i].layer << 16 | (u32)map->w << 18); sv_put(edits[i].block); }
}
static u32 object_by_key(u32 key) {
    for (u32 i = 1; key && i < n_act; i++) if (objs[i - 1].key == key) return i;
    return 0;
}
void world_load_extra(void) {
    if (!map) return;
    u32 f = sv_get(), follow = sv_get(), xy = sv_get();
    act[0].hidden = f & 1;
    cam.obj = f & 2 ? 0xFF : object_by_key(follow);
    cam.x = (s16)xy; cam.y = (s16)(xy >> 16);
    for (u32 n = f >> 8 & 0xFF; n; n--) { u32 i = object_by_key(sv_get()); if (i) act[i].hidden = 1; }
    for (u32 n = f >> 16; n; n--) {
        u32 c = sv_get(), block = sv_get(), w = c >> 18, x = (c & 0xFFFF) % (w ? w : 1), y = (c & 0xFFFF) / (w ? w : 1);
        if (x < map->w && y < map->h) world_tile(rv_debug.map, c >> 16 & 3, y * map->w + x, block); /* the map may have been resized */
    }
    refresh(0);
}

/* Where everybody is on their path. Without it, as in older saves, it is found from the place. */
static int keeps_path(const Actor *a) { return a->page && a->page->o_path && a->goal != NO_GOAL && !a->beside; }
void world_path_save(void) {
    u32 n = 0;
    if (map) for (u32 i = 1; i < n_act; i++) n += keeps_path(&act[i]);
    sv_put(n);
    if (n) for (u32 i = 1; i < n_act; i++) {
        const Actor *a = &act[i];
        if (!keeps_path(a)) continue;
        sv_put(objs[i - 1].key); sv_put(a->pause | (u32)a->goal << 16 | (u32)a->back << 24 | (u32)a->there << 25);
    }
}
void world_path_load(void) {
    u32 n = sv_get();
    if (!map) return;
    for (; n && n <= MAX_OBJECTS; n--) {
        u32 i = object_by_key(sv_get()), v = sv_get();
        if (!i || !act[i].page || !act[i].page->o_path) continue;
        act[i].pause = v; act[i].goal = v >> 16; act[i].back = v >> 24 & 1; act[i].there = v >> 25 & 1; /* `follow` checks the goal */
    }
}
