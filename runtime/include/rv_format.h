/* Reverie data pack layout. Mirrors packages/core/src/compiler.ts.
 * All offsets are relative to the start of the pack unless noted; the pack is
 * little-endian and every structure below is naturally aligned. */
#ifndef RV_FORMAT_H
#define RV_FORMAT_H
#include "rv_types.h"

#define RV_MAGIC 0x45525652u /* "RVRE" */
#define RV_FORMAT_VERSION 20
#define RV_NONE16 0xFFFFu
#define RV_NONE32 0xFFFFFFFFu

typedef struct {
    u32 magic;
    u16 version, start_script;
    u32 total_size;
    u16 n_strings, n_scripts, n_pictures, n_sprites;
    u16 n_maps, n_sheets, n_vars, n_speakers;
    u32 o_strings;   /* u32[n]: offset of encoded string */
    u32 o_scripts;   /* u32[n]: offset into code */
    u32 o_pictures;  /* u32[n]: offset of RvPicture */
    u32 o_sprites;   /* u32[n]: offset of RvSprite */
    u32 o_maps;      /* u32[n]: offset of RvMap */
    u32 o_sheets;    /* u32[n]: offset of RvSheet */
    u32 o_vars;      /* s32[n]: initial values */
    u32 o_speakers;  /* RvSpeaker[n] */
    u32 o_font;      /* RvFont */
    u32 o_ui;        /* RvUi */
    u32 o_code, code_size;
    u16 player_sheet; u8 player_speed, player_walk; /* WALK_* */
    u32 o_keys;      /* u32[]: save keys, see save.c */
    u32 o_sites, n_sites; /* RvSite[n]: places a save can resume */
    u32 o_persist;   /* u16[n]: persistent variables */
    u16 n_persist, menu_script; /* menu: run on START, or NONE */
    u32 game_key;
    u8 save_slots, pad1;
    u16 n_named;     /* variables of the author; those after them belong to the compiler */
    u16 n_songs, n_sounds;
    u32 o_songs;     /* u32[n]: offset of a song stream */
    u32 o_sounds;    /* RvSound[n] */
    u32 o_samples;   /* RvSample[] */
    u32 o_languages; /* u32[n]: keys; o_strings has one table of n_strings after another */
    u8 n_languages, language; /* language: always start with this one, 0xFF = the player's */
    u16 n_gallery;
    u32 o_gallery;   /* u16[n]: pictures the player unlocks by seeing them, at most 64 */
    u16 n_ambient, pad2;
    u32 o_ambient;   /* RvSound[n]: background sounds */
    u32 o_voices;    /* RvVoice[n_speakers + 1]: the last is for text without a speaker */
} RvHeader;

/* Signed 8-bit mono. Loops run from `loop` to the end; RV_NONE32 = play once. */
typedef struct { u32 o_data, length, loop; } RvSample;
typedef struct { u16 sample, step; u8 volume, pad[3]; } RvSound; /* step: 4096 = 18157 Hz */

/* Song stream: per tick a u16 mask. SONG_END: u32 offset to continue at (from the
 * stream start) or RV_NONE32. SONG_TEMPO: u16 samples per tick * 32. Then for each voice
 * in the mask a u8 of NOTE_* flags with operands in this order: START u8 sample,
 * OFFSET u32, STEP u16, VOL u8 left, u8 right. The u16 four bytes before the stream
 * is added to sample numbers. */
enum { SONG_END = 0x8000, SONG_TEMPO = 0x4000 };
enum { NOTE_START = 1, NOTE_OFFSET = 2, NOTE_STEP = 4, NOTE_VOL = 8, NOTE_STOP = 16 };

/* `off` follows a CALL or SAVE, or is the start of a SAY or CHOICE_BEGIN. */
typedef struct { u32 off, key; } RvSite;

typedef struct { u16 name, color; } RvSpeaker;
/* Heard while text appears. sample NONE = silent; every: letters from one sound to the next; vary: pitch, in 1/256. */
typedef struct { u16 sample, step; u8 volume, every, vary, pad; } RvVoice;

typedef struct {
    u16 count;
    u8 height, line_height; /* height at most 12 */
    u8 wide, pad[3];        /* wide: rows are u16, for glyphs of up to 16 pixels */
    /* u8 widths[count]; (wide: aligned to 2) u8 or u16 rows[count][height]  (bit 0 = leftmost pixel)
     * Glyphs 0..94 are ASCII from the space on. In strings, glyph g < 208 is the byte
     * 0x20 + g; others are 0xF0 + (g - 208) / 255, then 1 + (g - 208) % 255. */
    u8 data[];
} RvFont;

typedef struct {
    u16 palette[16];
    u8 frames_per_char, box_col, box_row, box_cols; /* in tiles */
    u8 box_rows, pad_x, pad_y;
    u8 name_side, menu_side; /* 0 left, 1 centre, 2 right */
    u8 frame;                /* 0 double, 1 single, 2 rounded, 3 none, 4 picture */
    u8 skip;                 /* holding B: 0 nothing, 1 skips all text, 2 text read before */
    u8 auto_delay;           /* frames, plus 2 for each character */
    u16 auto_keys, history_keys; /* button masks, 0 = off */
    u32 text_key;            /* identifies the set of strings that read marks refer to */
    u16 n_texts;             /* strings with a read mark: the first n */
    u8 frame_inset, pad0;    /* pixels a picture frame takes up at the sides */
    u32 o_frame;             /* nine 4bpp tiles in palette entries of the interface */
} RvUi;

/* Colours that take each other's places, a step every `frames` frames. Entry (i, k): palette
 * entry i shows colour k at first. */
#define MAX_CYCLES 4
#define MAX_CYCLED 96 /* entries of all cycles of a picture or map together */
typedef struct { u8 n_colors, frames; u16 n_entries; u32 o_colors, o_entries; } RvCycle; /* u16[], u8[][2] */

/* Full-screen 240x160 8bpp illustration using BG palette entries 0..239. */
typedef struct {
    u16 n_tiles, n_colors, n_cycles;
    u16 packed;      /* the tiles are compressed, see lz.ts */
    u32 o_palette, o_tiles, o_map; /* map: u16[600]; tiles are numbered from the top of the screen down */
    u32 o_cycles;    /* RvCycle[n] */
} RvPicture;

typedef struct { s16 x, y; u16 tile; u8 shape, size; } RvPiece;

/* Tiles that change with the eyes (0), the mouth (1) or both (2, eyes first). Every look has all its tiles in one piece. */
typedef struct { u8 by, n_runs; u16 n_tiles; u32 o_tiles, o_runs; } RvFacePart; /* runs: u16[2], first tile and number */
typedef struct { u8 eyes, mouth, n_parts, pad; RvFacePart parts[]; } RvFace;

/* Standing character art, 4bpp, cut into hardware objects by the compiler. */
typedef struct {
    u16 w, h, n_pieces, n_tiles;
    u32 o_palette, o_tiles;
    u32 o_face;      /* RvFace, or 0 */
    RvPiece pieces[];
} RvSprite;

/* Overworld sheet: frames for each direction are consecutive. */
typedef struct {
    u8 w, h, frames, dirs;
    u8 shape, size, tiles_per_frame, stride; /* stride: pixels walked with one frame */
    u32 o_palette, o_tiles;
} RvSheet;

/* Map tiles with several pictures, which change together every `frames` frames. */
#define MAX_MOVES 8
typedef struct { u8 steps, frames; u16 n_tiles, first, pad; u32 o_tiles; } RvTileMove; /* all tiles of step 0, of step 1, ... */

typedef struct {
    u16 w, h, n_tiles, n_meta;
    u8 n_palettes, n_cycles; u16 n_objects;
    u16 n_patches, enter_script;
    u32 o_palette, o_tiles;
    u32 o_meta;      /* u16[n_meta][4]: hardware map entries */
    u32 o_layers;    /* u16[3][w*h]: ground, detail, foreground */
    u32 o_collision; /* u8[w*h] */
    u32 o_objects;   /* RvObject[n] */
    u32 o_patches;   /* RvPatch[n] */
    u32 o_tile_ids;  /* u16[n_meta]: number of each block in the tileset image */
    u32 o_cycles;    /* RvCycle[n] */
    u32 o_moving;    /* RvTileMove[n] */
    u16 n_moving, pad;
} RvMap;

typedef struct { s16 x, y; u8 w, h, n_pages, pad; u32 o_pages, key; } RvObject;

enum { TRIG_ACTION, TRIG_ENTER, TRIG_LEAVE, TRIG_AUTO, TRIG_NONE, TRIG_BESIDE };
enum { PAGE_SOLID = 1, PAGE_FACE_PLAYER = 2, PAGE_FIXED_DIR = 4 };
enum { WALK_GRID, WALK_DIAGONAL, WALK_FREE }; /* cell by cell, the same with diagonals, by pixels */
enum { MOVE_STILL, MOVE_WANDER, MOVE_PATH };
enum { PATH_CIRCLE, PATH_BACK, PATH_ONCE };
/* One point lies straight ahead of the last; `face`: direction while waiting, or 4. */
typedef struct { s16 x, y; u16 wait; u8 face, pad; } RvPathPoint;
typedef struct { u8 mode, n; u16 pad; /* then RvPathPoint[n] */ } RvPath;

typedef struct {
    u32 cond;   /* offset into code, or RV_NONE32 = always */
    u32 script; /* offset into code, or RV_NONE32 */
    u16 sheet;
    u8 dir, trigger, flags, move, speed, pad;
    u32 o_path; /* RvPath, or 0 */
} RvPage;

/* Conditional overlay of map cells: the "world state" mechanism. */
typedef struct { u32 cond; u32 n_cells; u32 o_cells; } RvPatch;
typedef struct { u16 layer, cell, value, pad; } RvPatchCell; /* layer 3 = collision */

/* Text speed 0 slow, 1 as the author set it, 2 fast, 3 at once; volumes in quarters. */
enum { PREF_TEXT, PREF_MUSIC, PREF_SOUND, PREFS };

/* String control codes. Bytes >= 0x20 are glyph index + 0x20. */
enum { TC_END, TC_NEWLINE, TC_PAGE, TC_PAUSE, TC_COLOR, TC_VAR, TC_SPEED,
       TC_FX, /* u8: 0..100 percent of the letters that come out wrong, 128 stop shaking, 129 shake */
       TC_CUT /* u8 frames: the line breaks off; the next command follows without a key */ };

/* Bytecode. Operand kinds are listed after each opcode. Append only. */
enum {
    OP_END,          /* */
    OP_WAIT,         /* u16 frames */
    OP_PUSH,         /* s32 */
    OP_LOAD,         /* u16 var */
    OP_STORE,        /* u16 var */
    OP_POP,
    OP_ADD, OP_SUB, OP_MUL, OP_DIV, OP_MOD, OP_NEG,
    OP_NOT, OP_AND, OP_OR,
    OP_EQ, OP_NE, OP_LT, OP_LE, OP_GT, OP_GE,
    OP_RAND,         /* pops n, pushes 0..n-1 */
    OP_JMP,          /* u32 code offset */
    OP_JZ,           /* u32 code offset */
    OP_CALL,         /* u16 script */
    OP_RET,
    OP_GOTO,         /* u16 script: replaces the whole call stack */
    OP_SAY,          /* u16 speaker, u16 string, u8 flags */
    OP_CHOICE_BEGIN,
    OP_CHOICE_ADD,   /* u16 string, u8 value */
    OP_CHOICE_SHOW,  /* u16 timeout frames (0 = none), u8 default; pushes value */
    OP_HIDE_BOX,
    OP_TEXT_SPEED,   /* u8 frames per char */
    OP_PICTURE,      /* u16 picture (NONE = black); enters narrative mode */
    OP_SHOW,         /* u16 character, u16 sprite, s16 x, s16 y, u8 layer, u16 frames, s16 dx */
    OP_HIDE,         /* u16 character (NONE = all) */
    OP_EXPRESSION,   /* u16 character, u16 sprite */
    OP_MOVE,         /* u16 character, s16 x, s16 y, u16 frames, u8 wait */
    OP_FADE,         /* u8 0=out 1=in, u8 bit 0: white, bits 4..: FADE_*, u16 frames */
    OP_FLASH,        /* u16 frames */
    OP_SHAKE,        /* u8 magnitude, u16 frames */
    OP_MAP,          /* u16 map, u16 x, u16 y, u8 dir (0xFF keep) */
    OP_EXPLORE,      /* return to the loaded map */
    OP_NARRATIVE,    /* leave map display, black background */
    OP_WALK,         /* u8 object (0 = player), u8 dir, u8 cells, u8 wait */
    OP_FACE,         /* u8 object, u8 dir (0xFE toward player) */
    OP_TELEPORT,     /* u8 object, u16 x, u16 y */
    OP_END_GAME,
    OP_SAVE,         /* u8 slot; pushes 0 failed, 1 saved, 2 when resumed by a load */
    OP_HAS_SAVE,     /* u8 slot; pushes 1 if a load would succeed */
    OP_RESTORE,      /* u8 slot; continues after the OP_SAVE, or pushes 0 */
    OP_MUSIC,        /* u16 song (NONE = stop), u16 fade frames */
    OP_MUSIC_VOLUME, /* u8 percent, u16 frames */
    OP_SOUND,        /* u16 sound, u8 volume percent, u8 pan 0..128 */
    OP_LAYER,        /* u16 character, u8 layer */
    OP_VISIBLE,      /* u8 object, u8 visible */
    OP_TILE,         /* u16 map, u8 layer (3 = collision), u16 cell, u16 block or 0/1; NONE = empty */
    OP_CAMERA,       /* u8 object to follow or 0xFF, s16 x, s16 y (pixels, centre), u16 frames, u8 wait */
    OP_INTERACT,     /* u8 object: runs its active page like a call */
    OP_SKIP_ENTER,   /* the map just loaded does not run its arrival events */
    OP_CAPTION,      /* u16 string, u8 tile row, u8 size 1 or 2: large centred text */
    OP_MENU_AT,      /* u8 tile row of the menu being built, u8 1 = START confirms and opens no menu */
    OP_LANGUAGE,     /* pops the number of the language to use from now on */
    OP_HAS_LANGUAGE, /* pushes 1 if the language was chosen before */
    OP_PREF,         /* u8 preference: pushes what the player has set, see PREF_* */
    OP_SET_PREF,     /* u8 preference: pops its new value */
    OP_MENU_TURN,    /* u8 n, u8 min width in tiles: options with a value below n also answer to
                      * RIGHT, and to LEFT with 128 added. Pops the value the cursor starts at */
    OP_SEEN,         /* u8 place in the gallery: pushes 1 if its picture was shown before */
    OP_BROWSE,       /* waits; pushes 0 for B or START, 1 for LEFT, 2 for RIGHT or A */
    OP_FILTER,       /* u8 1 scenery + 2 characters, u8 grey 0..16, u8 inverted 0..16, u16 colour taken away, u16 frames */
    OP_WEATHER,      /* u8 kind 0 none 1 rain 2 snow 3 petals 4 embers, u8 drops */
    OP_WAVE,         /* u8 kind 0 none 1 waves 2 torn, u8 pixels, u8 size, u8 speed 0..2, u16 frames */
    OP_CYCLE,        /* u8 speed of colour cycling in 1/16, 128 = backwards */
    OP_FLICKER,      /* u8 1 scenery + 2 characters, u8 kind 0 none 1 failing 2 pulsing, u8 darkness 0..16, u8 pace 0..2, u16 frames (0 = goes on) */
    OP_BLACKOUT,     /* u8 1 scenery + 2 characters, 0 = light again; u16 frames (0 = goes on) */
    OP_BLINK,        /* u16 character (NONE = all), u16 other sprite (NONE = invisible), u8 pace 0..2, 255 = stop, u16 frames (0 = goes on) */
    OP_SLIDE,        /* u8 pixels apart, u8 1 = up and down, u16 frames to get there, u16 frames until it goes back (0 = stays) */
    OP_GLITCH,       /* u8 1 lines + 2 blocks + 4 colours, 0 = none; u8 strength 1..3, u8 pace 0..2, u16 frames (0 = goes on) */
    OP_PREPARE,      /* u16 picture that is shown next, u8 1 = go on when it is ready */
    OP_AMBIENT,      /* u8 layer 0..1, u16 background sound (NONE = stop), u8 volume percent, u8 pan 0..128, u16 fade frames */
    OP_COUNT
};
enum { FADE_PLAIN, FADE_PIXELS, FADE_WIPE, FADE_CURTAIN, FADE_BOX };
enum { SAY_APPEND = 1, SAY_NO_WAIT = 2 };
#endif
