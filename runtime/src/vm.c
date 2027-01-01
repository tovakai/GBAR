/* Bytecode interpreter. One script tells the story; events of the map can run beside
 * it. A script blocks by setting `wait` and is polled once per frame. No allocation,
 * bounded work. */
#include "rv.h"

#define STACK 16
#define CALLS 16
#define OPS_PER_FRAME 2000
#define OPS_BESIDE 64

enum { W_NONE, W_FRAMES, W_TEXT, W_CHOICE, W_FADE, W_MOVE, W_WALK, W_LOAD, W_PAN, W_KEYS, W_PICTURE, W_READY };

typedef struct {
    u32 pc;
    s32 stack[STACK];
    u32 calls[CALLS];
    u16 frames;
    u8 sp, depth, wait, active;
    u8 menu;            /* 1 + call depth of the running START menu, 0 = none */
    u32 redo, said;     /* start of the text on screen; end of its last SAY */
    u32 mark;           /* dialogue history before that text */
    u32 from;           /* beside the story: where it starts over */
    u8 owner, who;      /* beside the story: object it belongs to, object it waits for */
} Thread;
static Thread story, *t = &story; /* t: the one that is running */
static EWRAM_BSS Thread beside[MAX_BESIDE];

static const u8 *code;

static u16 rd16(u32 *pc) { u16 v = code[*pc] | code[*pc + 1] << 8; *pc += 2; return v; }
static u32 rd32(u32 *pc) { u32 lo = rd16(pc); return lo | (u32)rd16(pc) << 16; }

void vm_reset(void) {
    code = at(hdr->o_code);
    t = &story;
    t->active = t->wait = t->sp = t->depth = t->menu = 0;
    vm_beside_clear();
}
int vm_active(void) { return story.active; }

/* Events beside the story. The compiler keeps their number and their commands in bounds. */
void vm_beside_clear(void) { for (u32 i = 0; i < MAX_BESIDE; i++) beside[i].active = 0; }
void vm_beside(u8 owner, u32 off) {
    Thread *b = NULL;
    for (u32 i = 0; i < MAX_BESIDE; i++) if (beside[i].active && beside[i].owner == owner) b = &beside[i];
    for (u32 i = 0; !b && i < MAX_BESIDE; i++) if (!beside[i].active) b = &beside[i];
    if (off == RV_NONE32) { if (b && b->owner == owner) b->active = 0; return; }
    if (!b) { rv_debug.error = ERR_NO_SLOT; return; }
    b->pc = b->from = off; b->owner = owner;
    b->sp = b->depth = b->menu = 0; b->wait = W_NONE; b->active = 1;
}

void vm_start(u32 off) {
    t = &story;
    t->pc = off; t->sp = t->depth = t->menu = 0; t->wait = W_NONE; t->active = 1;
    t->redo = t->said = RV_NONE32;
}

static u32 last; /* command being executed */
static void fail(u8 err) { rv_debug.error = err; rv_debug.pc = last; t->active = 0; if (t == &story) text_hide(); }

static s32 binary(u8 op, s32 a, s32 b) {
    switch (op) {
    case OP_ADD: return (s32)((u32)a + (u32)b);
    case OP_SUB: return (s32)((u32)a - (u32)b);
    case OP_MUL: return (s32)((u32)a * (u32)b);
    /* Division by zero yields 0; INT_MIN / -1 wraps. Never traps. */
    case OP_DIV: return b == 0 ? 0 : b == -1 ? (s32)(0u - (u32)a) : a / b;
    case OP_MOD: return b == 0 || b == -1 ? 0 : a % b;
    case OP_AND: return a && b;
    case OP_OR: return a || b;
    case OP_EQ: return a == b;
    case OP_NE: return a != b;
    case OP_LT: return a < b;
    case OP_LE: return a <= b;
    case OP_GT: return a > b;
    default: return a >= b;
    }
}

/* Executes a pure expression opcode. Returns 0 if `op` is not one. */
static int pure(u8 op, u32 *pc, s32 *st, u8 *sp) {
    switch (op) {
    case OP_PUSH: case OP_LOAD:
        if (*sp >= STACK) { rv_debug.error = ERR_STACK; return 0; }
        st[(*sp)++] = op == OP_PUSH ? (s32)rd32(pc) : vars[rd16(pc) & (MAX_VARS - 1)];
        return 1;
    case OP_NEG: case OP_NOT: case OP_RAND:
        if (*sp < 1) { rv_debug.error = ERR_STACK; return 0; }
        s32 *v = &st[*sp - 1];
        if (op == OP_NEG) *v = (s32)(0u - (u32)*v);
        else if (op == OP_NOT) *v = !*v;
        else *v = *v <= 1 ? 0 : (s32)((rng_next() >> 1) % (u32)*v);
        return 1;
    }
    if (op >= OP_ADD && op <= OP_GE) {
        if (*sp < 2) { rv_debug.error = ERR_STACK; return 0; }
        --*sp;
        st[*sp - 1] = binary(op, st[*sp - 1], st[*sp]);
        return 1;
    }
    return 0;
}

/* Conditions of map pages and patches: expression ended by OP_END. */
int vm_eval(u32 pc) {
    s32 st[STACK]; u8 sp = 0;
    for (;;) {
        u8 op = code[pc++];
        if (op == OP_END) return sp ? st[sp - 1] != 0 : 0;
        if (!pure(op, &pc, st, &sp)) { if (!rv_debug.error) rv_debug.error = ERR_OPCODE; return 0; }
    }
}

static int waiting(void) {
    switch (t->wait) {
    case W_NONE: return 0;
    case W_FRAMES: if (--t->frames) return 1; break;
    case W_TEXT: if (text_busy()) return 1; break;
    case W_CHOICE:
        if (choice_busy()) return 1;
        t->stack[t->sp++] = choice_result();
        break;
    case W_FADE: if (video_fading()) return 1; break;
    case W_MOVE: if (chars_moving()) return 1; break;
    case W_WALK: if (t == &story ? world_walking() : world_walks(t->who)) return 1; break;
    case W_PAN: if (world_panning()) return 1; break;
    case W_KEYS:
        if (!(keys_new & (K_A | K_B | K_START | K_LEFT | K_RIGHT))) return 1;
        t->stack[t->sp++] = keys_new & (K_B | K_START) ? 0 : keys_new & K_LEFT ? 1 : 2;
        break;
    case W_LOAD: if (video_loading()) return 1; break;
    case W_READY: if (!video_ready(t->frames)) return 1; break;
    case W_PICTURE: if (!video_ready(t->frames)) return 1; video_picture(t->frames); gallery_show(t->frames); break;
    }
    t->wait = W_NONE;
    return 0;
}

static void finish(void) {
    if (t != &story) { /* again from the top, in the next frame */
        t->pc = t->from; t->sp = t->depth = 0; t->wait = W_FRAMES; t->frames = 1;
        return;
    }
    t->active = 0;
    text_hide();
    world_resume(); /* a sequence started from a map always returns to it */
}

static void set_redo(u32 pc) { t->redo = pc; t->mark = history_mark(); }

static u32 script(u16 id) {
    if (id >= hdr->n_scripts) { fail(ERR_BAD_REF); return 0; }
    return table(hdr->o_scripts, id);
}

/* START opens the menu scene from a map, or as a call from dialogue and choices.
 * Returning from it shows the interrupted text again. */
void vm_menu(void) {
    vm_start(script(hdr->menu_script));
    t->menu = 1;
}
static void interrupt(void) {
    if (!(keys_new & K_START) || hdr->menu_script == RV_NONE16 || t->menu || t->depth >= CALLS) return;
    if (t->wait != W_TEXT && !(t->wait == W_CHOICE && !choice_locked())) return;
    text_hide();
    history_rewind(t->mark); /* it will be said again */
    t->calls[t->depth++] = t->redo;
    t->menu = t->depth + 1;
    t->pc = script(hdr->menu_script);
    t->wait = W_NONE;
}

/* An object that is talking, or that the story is moving, is left alone: try again later. */
static int later(u8 o) {
    if (t == &story || !world_held(o)) return 0;
    t->pc = last; t->wait = W_FRAMES; t->frames = 1;
    return 1;
}

/* Returns the number of operations. */
static u32 run(u32 most) {
    if (waiting()) return 0;
    u32 n = 0;
    while (t->active && t->wait == W_NONE && n < most) {
        n++;
        u32 start = last = t->pc;
        u8 op = code[t->pc++];
        if (pure(op, &t->pc, t->stack, &t->sp)) continue;
        if (rv_debug.error == ERR_STACK) { fail(ERR_STACK); break; }
        if (t == &story) {
            rv_debug.pc = start;
            hw_trace(start, op, t->sp ? t->stack[t->sp - 1] : 0);
        }
        u32 *pc = &t->pc;
        switch (op) {
        case OP_END: finish(); break;
        case OP_WAIT: t->frames = rd16(pc); if (t->frames) t->wait = W_FRAMES; break;
        case OP_STORE: case OP_POP: case OP_JZ: {
            if (!t->sp) { fail(ERR_STACK); break; }
            s32 v = t->stack[--t->sp];
            if (op == OP_STORE) { /* counters made by the compiler follow those of the author; nothing depends on them */
                u32 id = rd16(pc) & (MAX_VARS - 1);
                if (id < hdr->n_named && vars[id] != v) vars_dirty = persist_dirty = 1;
                vars[id] = v;
            }
            else if (op == OP_JZ) { u32 to = rd32(pc); if (!v) t->pc = to; }
            break;
        }
        case OP_JMP: t->pc = rd32(pc); break;
        case OP_CALL: {
            u16 id = rd16(pc);
            if (t->depth >= CALLS) { fail(ERR_CALL_DEPTH); break; }
            t->calls[t->depth++] = t->pc;
            t->pc = script(id);
            break;
        }
        case OP_RET:
            if (t->depth) t->pc = t->calls[--t->depth]; else finish();
            if (t->depth + 1 < t->menu) { t->menu = 0; text_hide(); } /* the menu's own text is not to be continued */
            break;
        case OP_GOTO: t->depth = t->sp = t->menu = 0; t->pc = script(rd16(pc)); break;
        case OP_SAY: {
            u16 who = rd16(pc), str = rd16(pc); u8 f = code[t->pc++];
            if (!(f & SAY_APPEND) || t->said != start) set_redo(start);
            t->said = t->pc;
            text_say(who, str, f); t->wait = W_TEXT;
            break;
        }
        case OP_CHOICE_BEGIN:
            if (t->said != start) set_redo(start); /* else repeat the question too */
            choice_begin(); break;
        case OP_CHOICE_ADD: { u16 s = rd16(pc); choice_add(s, code[t->pc++]); break; }
        case OP_CHOICE_SHOW: {
            u16 to = rd16(pc);
            if (t->sp >= STACK) { fail(ERR_STACK); break; }
            choice_show(to, code[t->pc++]); t->wait = W_CHOICE;
            break;
        }
        case OP_MENU_AT: { u8 row = code[t->pc++]; choice_place(row, code[t->pc++]); break; }
        case OP_CAPTION: {
            u16 s = rd16(pc); u8 row = code[t->pc++], size = code[t->pc++];
            set_redo(start); t->said = t->pc; /* a menu that follows brings it back */
            text_caption(s, row, size);
            break;
        }
        case OP_LANGUAGE:
            if (!t->sp) { fail(ERR_STACK); break; }
            language_set(t->stack[--t->sp]);
            break;
        case OP_HAS_LANGUAGE:
            if (t->sp >= STACK) { fail(ERR_STACK); break; }
            t->stack[t->sp++] = language_known;
            break;
        case OP_PREF: case OP_SEEN: {
            u8 i = code[t->pc++];
            if (t->sp >= STACK) { fail(ERR_STACK); break; }
            t->stack[t->sp++] = op == OP_SEEN ? gallery_seen(i) : i < PREFS ? pref[i] : 0;
            break;
        }
        case OP_SET_PREF: {
            u8 i = code[t->pc++];
            if (!t->sp) { fail(ERR_STACK); break; }
            pref_set(i, t->stack[--t->sp]);
            break;
        }
        case OP_MENU_TURN: {
            u8 below = code[t->pc++], width = code[t->pc++];
            if (!t->sp) { fail(ERR_STACK); break; }
            choice_turn(below, width, t->stack[--t->sp]);
            break;
        }
        case OP_BROWSE:
            if (t->sp >= STACK) { fail(ERR_STACK); break; }
            t->wait = W_KEYS;
            break;
        case OP_HIDE_BOX: text_hide(); break;
        case OP_TEXT_SPEED: text_speed(code[t->pc++]); break;
        case OP_PREPARE: t->frames = rd16(pc); if (!video_ready(t->frames) && code[t->pc]) t->wait = W_READY; t->pc++; break;
        case OP_PICTURE: /* what is on the screen stays until the new one is complete */
            t->frames = rd16(pc);
            if (!video_ready(t->frames)) { t->wait = W_PICTURE; break; }
            video_picture(t->frames); gallery_show(t->frames);
            break;
        case OP_SHOW: {
            u16 ch = rd16(pc), sp = rd16(pc); s16 x = rd16(pc), y = rd16(pc);
            u8 layer = code[t->pc++]; u16 fr = rd16(pc); s16 dx = rd16(pc);
            chars_show(ch, sp, x, y, layer, fr, dx);
            if (fr) t->wait = W_MOVE;
            break;
        }
        case OP_HIDE: chars_hide(rd16(pc)); break;
        case OP_EXPRESSION: { u16 ch = rd16(pc); chars_expression(ch, rd16(pc)); break; }
        case OP_MOVE: {
            u16 ch = rd16(pc); s16 x = rd16(pc), y = rd16(pc); u16 fr = rd16(pc);
            chars_move(ch, x, y, fr);
            if (code[t->pc++]) t->wait = W_MOVE;
            break;
        }
        case OP_FADE: {
            u8 in = code[t->pc++], white = code[t->pc++];
            video_fade(in, white, rd16(pc)); t->wait = W_FADE;
            break;
        }
        case OP_FILTER: {
            u8 who = code[t->pc++], grey = code[t->pc++], inv = code[t->pc++]; u16 cut = rd16(pc);
            video_filter(who, grey, inv, cut, rd16(pc));
            break;
        }
        case OP_WEATHER: { u8 k = code[t->pc++]; video_weather(k, code[t->pc++]); break; }
        case OP_WAVE: { u8 k = code[t->pc++], px = code[t->pc++], sz = code[t->pc++], sp = code[t->pc++]; video_wave(k, px, sz, sp, rd16(pc)); break; }
        case OP_CYCLE: video_cycle_speed(code[t->pc++]); break;
        case OP_FLICKER: { u8 w = code[t->pc++], k = code[t->pc++], s = code[t->pc++], p = code[t->pc++]; video_flicker(w, k, s, p, rd16(pc)); break; }
        case OP_BLACKOUT: { u8 w = code[t->pc++]; video_blackout(w, rd16(pc)); break; }
        case OP_BLINK: { u16 ch = rd16(pc), sp = rd16(pc); u8 p = code[t->pc++]; chars_blink(ch, sp, p, rd16(pc)); break; }
        case OP_SLIDE: { u8 px = code[t->pc++], v = code[t->pc++]; u16 fr = rd16(pc); video_slide(px, v, fr, rd16(pc)); break; }
        case OP_GLITCH: { u8 k = code[t->pc++], s = code[t->pc++], p = code[t->pc++]; video_glitch(k, s, p, rd16(pc)); break; }
        case OP_FLASH: video_flash(rd16(pc)); break;
        case OP_SHAKE: { u8 m = code[t->pc++]; video_shake(m, rd16(pc)); break; }
        case OP_MAP: {
            u16 m = rd16(pc), x = rd16(pc), y = rd16(pc); u8 d = code[t->pc++];
            world_load(m, x, y, d);
            break;
        }
        case OP_EXPLORE: world_show(); break;
        case OP_NARRATIVE: video_picture(RV_NONE16); break;
        case OP_WALK: {
            u8 o = code[t->pc++], d = code[t->pc++], c = code[t->pc++];
            u8 wait = code[t->pc++];
            if (later(o)) break;
            world_walk(o, d, c, t != &story);
            if (wait) { t->wait = W_WALK; t->who = o; }
            break;
        }
        case OP_FACE: { u8 o = code[t->pc++], d = code[t->pc++]; if (!later(o)) world_face(o, d); break; }
        case OP_TELEPORT: { u8 o = code[t->pc++]; u16 x = rd16(pc), y = rd16(pc); if (!later(o)) world_teleport(o, x, y, t != &story); break; }
        case OP_LAYER: { u16 ch = rd16(pc); chars_layer(ch, code[t->pc++] & 3); break; }
        case OP_VISIBLE: { u8 o = code[t->pc++]; world_visible(o, code[t->pc++]); break; }
        case OP_TILE: { u16 m = rd16(pc); u8 l = code[t->pc++]; u16 c = rd16(pc); world_tile(m, l, c, rd16(pc)); break; }
        case OP_CAMERA: {
            u8 o = code[t->pc++]; s16 x = rd16(pc), y = rd16(pc);
            world_camera(o, x, y, rd16(pc));
            if (code[t->pc++]) t->wait = W_PAN;
            break;
        }
        case OP_INTERACT: {
            u32 to = world_script(code[t->pc++]);
            if (to == RV_NONE32) break;
            if (t->depth >= CALLS) { fail(ERR_CALL_DEPTH); break; }
            t->calls[t->depth++] = t->pc;
            t->pc = to;
            break;
        }
        case OP_SKIP_ENTER: world_skip_enter(); break;
        case OP_END_GAME: game_reset(); return n;
        case OP_MUSIC: { u16 s = rd16(pc); audio_music(s, rd16(pc)); break; }
        case OP_AMBIENT: { u8 k = code[t->pc++]; u16 s = rd16(pc); u8 v = code[t->pc++], p = code[t->pc++]; audio_ambient(k, s, v, p, rd16(pc)); break; }
        case OP_MUSIC_VOLUME: { u8 v = code[t->pc++]; audio_volume(v, rd16(pc)); break; }
        case OP_SOUND: { u16 s = rd16(pc); u8 v = code[t->pc++]; audio_sound(s, v, code[t->pc++]); break; }
        case OP_SAVE: case OP_HAS_SAVE: case OP_RESTORE: {
            u8 slot = code[t->pc++];
            if (t->sp >= STACK) { fail(ERR_STACK); break; }
            if (op == OP_RESTORE && load_game(slot)) break; /* t now holds the saved position */
            t->stack[t->sp++] = op == OP_SAVE ? save_game(slot) : op == OP_HAS_SAVE ? save_usable(slot) : 0;
            break;
        }
        default: fail(ERR_OPCODE); break;
        }
    }
    return n;
}

void vm_update(void) {
    u32 n = 0;
    t = &story;
    if (t->active) {
        interrupt();
        n = run(OPS_PER_FRAME);
        rv_debug.script_active = story.active;
        rv_debug.wait = story.wait;
    }
    /* Only while the map is on screen, like everything else on it. */
    for (u32 i = 0; i < MAX_BESIDE && video_mode == MODE_EXPLORE; i++)
        if (beside[i].active) { t = &beside[i]; n += run(OPS_BESIDE); }
    t = &story;
    if (n > rv_debug.max_ops) rv_debug.max_ops = n;
}

/* --- Saved position --------------------------------------------------------- */
/* A save stores the keys of its own SAVE instruction and of the pending calls. */
static u32 site_key(u32 off) {
    const RvSite *s = at(hdr->o_sites);
    for (u32 i = 0; i < hdr->n_sites; i++) if (s[i].off == off) return s[i].key;
    return 0;
}
static u32 site_off(u32 key) {
    const RvSite *s = at(hdr->o_sites);
    for (u32 i = 0; key && i < hdr->n_sites; i++) if (s[i].key == key) return s[i].off;
    return RV_NONE32;
}
void vm_save(void) {
    sv_put(t->depth | (u32)t->menu << 8);
    sv_put(site_key(t->pc));
    for (u32 i = 0; i < t->depth; i++) sv_put(site_key(t->calls[i]));
}
int vm_check(void) {
    u32 depth = sv_get() & 0xFF;
    if (depth > CALLS) return 0;
    for (u32 i = 0; i <= depth; i++) if (site_off(sv_get()) == RV_NONE32) return 0;
    return 1;
}
void vm_load(void) {
    vm_start(0);
    u32 d = sv_get();
    t->depth = d; t->menu = d >> 8;
    t->pc = site_off(sv_get());
    for (u32 i = 0; i < t->depth; i++) t->calls[i] = site_off(sv_get());
    t->stack[t->sp++] = 2;
    t->wait = W_LOAD;
}
