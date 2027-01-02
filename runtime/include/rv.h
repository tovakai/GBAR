/* Internal interfaces between runtime modules. */
#ifndef RV_H
#define RV_H
#include "rv_format.h"
#include "rv_hw.h"

#define MAX_VARS 2048
#define MAX_CELLS 8192
#define MAX_OBJECTS 64   /* per map, excluding the player */
#define MAX_ACTORS 16    /* objects with a visible sheet, including the player */
#define MAX_CHARS 4
#define MAX_CHOICES 7 /* authors get 6; the title lists 6 saves and Back */
#define MAX_PERSIST 120
#define MAX_BESIDE 8      /* events of a map that run beside the story */
#define MAX_EDITS 64      /* cells changed by commands while a map is loaded */

/* Fixed-address block at the start of IWRAM, read by test tools & the editor. */
typedef struct {
    u32 magic, frame;
    u8 mode, script_active, wait, error;
    u32 pc;             /* code offset of the most recently executed command */
    u16 map, picture;
    s16 player_x, player_y;
    const s32 *vars;
    u32 max_ops;        /* most opcodes executed in one frame */
    u32 vblank_lines;   /* most scanlines a commit has taken before a new picture; must stay under 68 */
} RvDebug;
extern RvDebug rv_debug;
#define RV_DEBUG_MAGIC 0x42445652u /* "RVDB" */
enum { ERR_NONE, ERR_PACK, ERR_OPCODE, ERR_STACK, ERR_CALL_DEPTH, ERR_NO_SLOT, ERR_BAD_REF };

/* main.c */
extern const u8 *pack;
extern const RvHeader *hdr;
extern s32 vars[MAX_VARS];
extern u8 vars_dirty;
extern u16 keys, keys_new;
void game_init(void);
void game_update(void);
void game_commit(void);
void game_reset(void);
u32 rng_next(void);
u32 rng_get(void);
void rng_set(u32 v);
static inline const void *at(u32 off) { return pack + off; }
static inline u32 table(u32 off, u32 i) { return ((const u32 *)(pack + off))[i]; }

/* vm.c */
void vm_reset(void);
void vm_start(u32 code_off);
void vm_beside(u8 owner, u32 code_off); /* NONE32 ends the event of this object */
void vm_beside_clear(void);
int vm_active(void);
void vm_update(void);
void vm_menu(void);
int vm_eval(u32 code_off);
int vm_check(void);
void vm_save(void);
void vm_load(void);

/* text.c */
void text_init(void);
void text_say(u16 speaker, u16 string, u8 flags);
void text_hide(void);
u16 text_talking(void); /* whose letters are appearing, or RV_NONE16 */
void text_update(void);
int text_busy(void);
void text_speed(u8 frames);
u32 text_commit(void);
void text_save(void);
void text_load(void);
void choice_begin(void);
void choice_add(u16 string, u8 value);
void choice_show(u16 timeout, u8 fallback);
void choice_place(u8 row, u8 modal);
void choice_turn(u8 below, u8 width, u8 from);
void text_caption(u16 string, u8 row, u8 size);
int choice_busy(void);
int choice_locked(void);
u32 history_mark(void);
void history_rewind(u32 mark);
void history_clear(void);
int choice_result(void);

/* video.c */
enum { MODE_NARRATIVE, MODE_EXPLORE };
extern u8 video_mode;
extern s16 cam_x, cam_y;
extern u16 shadow_map[3][1024]; /* BG1..BG3 */
extern u8 shadow_dirty;
void video_reset(void);
void video_queue(void *dst, const void *src, u32 bytes);
void video_picture(u16 id);
int video_ready(u16 id); /* begins to unpack the picture; 1 as soon as it can be shown */
void video_set_explore(void);
void video_fade(u8 in, u8 look, u16 frames); /* look: 1 white, style << 4 */
int video_fading(void);
void video_flash(u16 frames);
/* effects.c */
#define WEATHER_TILE 240 /* of the objects, and the palette bank: the last of the walking characters */
#define WEATHER_PAL 11
void video_palette(u32 first, const u16 *src, u32 n);
void video_filter(u8 targets, u8 grey, u8 invert, u16 cut, u16 frames);
void video_weather(u8 kind, u8 amount);
extern s8 shake_x, shake_y;
void video_wave(u8 kind, u8 pixels, u8 size, u8 speed, u16 frames);
void video_cycles(const RvCycle *c, u32 n);
void video_cycle_speed(u8 rate); /* also of the tiles */
void video_moves(const RvTileMove *m, u32 n);
int video_queue_room(void);
void video_flicker(u8 who, u8 kind, u8 strength, u8 pace, u16 frames);
void video_blackout(u8 who, u16 frames);
void video_glitch(u8 kind, u8 strength, u8 pace, u16 frames);
u32 burst(u32 clock, u8 pace, u32 seed); /* 0 or 9..16: when flickering things are off */
s32 glitch_piece(u32 i); /* how far a part of a character is out of place */
u32 effects_blocks(void);
extern s8 pic_x, pic_y, front_x, front_y; /* where the picture and what stands before it are moved to */
void effects_lines(void);
void effects_cycles(void);
void effects_reset(void);
int effects_busy(void);
void effects_draw(void);
u32 effects_commit(void);
void effects_save(void);
void effects_load(void);
void video_shake(u8 how, u16 frames); /* pixels, plus 16 the text, 32 both, 0 the picture */
void video_update(void);
void video_commit(void);
void video_obj(s32 x, s32 y, u16 a0, u16 a1, u16 a2);
void video_save(void);
void video_load(void);
void video_load_done(void);
int video_loading(void);
void chars_reset(void);
void chars_show(u16 ch, u16 sprite, s16 x, s16 y, u8 layer, u16 frames, s16 dx);
void chars_hide(u16 ch);
void chars_expression(u16 ch, u16 sprite);
void chars_layer(u16 ch, u8 layer);
void chars_move(u16 ch, s16 x, s16 y, u16 frames);
int chars_moving(void);
void chars_blink(u16 ch, u16 sprite, u8 pace, u16 frames);
void chars_blink_save(void);
void chars_blink_load(void);
void video_slide(u8 pixels, u8 vertical, u16 frames, u16 hold);
u32 video_slide_state(void);
void video_slide_set(u32 v);

/* world.c */
void world_reset(void);
void world_load(u16 map, u16 x, u16 y, u8 dir);
void world_show(void);
void world_resume(void);
void world_update(void);
void world_draw(void);
/* beside: by an event beside the story */
void world_walk(u8 obj, u8 dir, u8 cells, int beside);
int world_walking(void);
int world_walks(u8 obj);
int world_held(u8 obj);
void world_face(u8 obj, u8 dir);
void world_teleport(u8 obj, u16 x, u16 y, int beside);
void world_visible(u8 obj, u8 visible);
void world_tile(u16 map, u8 layer, u16 cell, u16 block);
void world_camera(u8 obj, s16 x, s16 y, u16 frames);
int world_panning(void);
u32 world_script(u8 obj); /* NONE32 if the object has nothing to run now */
void world_skip_enter(void);
void world_save_extra(void);
void world_load_extra(void);
void world_path_save(void);
void world_path_load(void);
int world_check(void);
void world_save_ref(void);
void world_save(void);
void world_load_state(u32 map_key);

/* audio.c */
void audio_init(void);
void audio_reset(void);
void audio_update(void);
void audio_music(u16 song, u16 fade);
void audio_volume(u8 percent, u16 frames);
void audio_sound(u16 sound, u8 volume, u8 pan);
void audio_ambient(u8 layer, u16 sound, u8 volume, u8 pan, u16 fade);
void audio_letter(u16 speaker, u8 *quiet);
void audio_ambient_save(void);
void audio_ambient_load(void);
void audio_save(void);
void audio_load(void);

/* save.c */
enum { KEY_VAR, KEY_MAP, KEY_PICTURE, KEY_SPRITE, KEY_CHARACTER, KEY_SONG, KEY_AMBIENT };
extern u8 persist_dirty;
void sv_put(u32 v);
u32 sv_get(void);
u32 key_of(u32 kind, u32 id);   /* 0 for NONE */
u16 key_find(u32 kind, u32 key); /* NONE if this build lacks it */
extern u8 language, language_known;
void language_set(u32 n);
extern u8 pref[PREFS];
void pref_set(u32 n, s32 v);
void gallery_show(u16 picture);
int gallery_seen(u32 i);
/* Which texts the player has finished, kept across games. */
void read_boot(void);
int read_get(u16 text);
void read_set(u16 text);
void read_update(void);
void persist_boot(void);
void persist_apply(void);
void persist_update(void);
int save_usable(u8 slot);
int save_game(u8 slot);
int load_game(u8 slot);
#endif
