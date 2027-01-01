/* Hardware seam. The runtime touches the machine only through this header.
 * On GBA the arrays are the real memories; in the simulator they are plain
 * buffers which sim/ppu.c turns into pixels. */
#ifndef RV_HW_H
#define RV_HW_H
#include "rv_types.h"

#ifdef RV_SIM
extern u32 sim_vram[0x18000 / 4], sim_oam[256];
extern u16 sim_pal[512], sim_io[0x200];
#define VRAM ((u8 *)sim_vram)
#define PALRAM sim_pal
#define OAMRAM ((u16 *)sim_oam)
#define REG16(o) sim_io[(o) >> 1]
#define EWRAM_BSS
#define IWRAM_CODE
#else
#define VRAM ((u8 *)0x06000000)
#define PALRAM ((u16 *)0x05000000)
#define OAMRAM ((u16 *)0x07000000)
#define REG16(o) (*(vu16 *)(0x04000000 + (o)))
#define REG32(o) (*(vu32 *)(0x04000000 + (o)))
#define EWRAM_BSS __attribute__((section(".ewram")))
#define IWRAM_CODE __attribute__((section(".iwram.text"), long_call, target("arm")))
#endif

#define AUDIO_FRAME 304  /* samples per video frame at 18157 Hz, exactly */
#define AUDIO_FRAMES 4
#define AUDIO_GUARD 64
extern s8 audio_ring[2][AUDIO_FRAME * AUDIO_FRAMES + AUDIO_GUARD]; /* left, right */
extern u32 audio_mixed;

#define R_DISPCNT 0x00
#define R_BGCNT(n) (0x08 + (n) * 2)
#define R_BGHOFS(n) (0x10 + (n) * 4)
#define R_BGVOFS(n) (0x12 + (n) * 4)
#define R_WIN0H 0x40
#define R_WIN0V 0x44
#define R_WININ 0x48
#define R_WINOUT 0x4A
#define R_MOSAIC 0x4C
#define R_BLDCNT 0x50
#define R_BLDALPHA 0x52
#define R_BLDY 0x54

enum { K_A = 1, K_B = 2, K_SELECT = 4, K_START = 8, K_RIGHT = 16, K_LEFT = 32,
       K_UP = 64, K_DOWN = 128, K_R = 256, K_L = 512 };

/* VRAM plan, identical in both presentation modes:
 *   0x0000 picture tiles (8bpp) OR map tiles (4bpp)
 *   0xA000 screenblocks 20..23 for BG0..BG3
 *   0xC000 text canvas (4bpp, 512 tiles)
 *   0x10000 OBJ tiles: 0..255 overworld (240.. weather), 256..1023 standing sprites */
#define SB_OF(bg) (20 + (bg))
#define SB_PTR(bg) ((u16 *)(VRAM + 0xA000 + (bg) * 0x800))
#define TEXT_TILES ((u32 *)(VRAM + 0xC000))
#define OBJ_TILES (VRAM + 0x10000)

const u8 *hw_pack(void);
void hw_init(void);
u16 hw_keys(void);
void hw_vsync(void);
void hw_copy(void *dst, const void *src, u32 bytes);  /* multiple of 4, aligned */
void hw_fill(void *dst, u32 value, u32 bytes);        /* multiple of 4, aligned */
/* Scroll positions for each line of the screen: LINES times BG1, BG2 and BG3, each x | y << 16.
 * Used again in every frame until the next call; NULL = the scroll registers count. */
#define LINES 161 /* the console reads one more than it shows */
void hw_lines(const u32 *table);
u32 hw_audio_frame(void);                             /* ring frame being played, ever increasing */
void hw_save_read(void *dst, u32 off, u32 bytes);     /* battery-backed SRAM, 32 KiB */
void hw_save_write(u32 off, const void *src, u32 bytes);
/* Start-up colours, only in the diagnostic build (make boot-test). */
#ifdef RV_BOOT_TEST
void hw_step(u32 color);
#else
#define hw_step(color) ((void)0)
#endif
/* Execution history for the preview; costs nothing on the console. */
#ifdef RV_SIM
void hw_trace(u32 pc, u8 op, s32 top);
#else
#define hw_trace(pc, op, top) ((void)0)
#endif
#endif
