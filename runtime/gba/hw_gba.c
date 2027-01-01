#include "rv_hw.h"

#define SLOWEST 0x0003 /* WAITCNT: ROM 4/2 as the console starts, SRAM 8 */
#ifndef REFUSE
#define REFUSE 0       /* tests: speeds to reject, as if the cartridge had failed */
#endif

/* Read by the compiler to find where to append the pack. See crt0.s */
extern const u8 __pack_start[];
const u8 *hw_pack(void) { return __pack_start; }

/* Cheap cartridges cannot deliver the ROM as fast as the original ones. Reads the
 * runtime in long bursts and in jumps at the given speed and returns a checksum. Runs
 * from RAM, because its own code must not be read wrongly. */
IWRAM_CODE __attribute__((noinline)) static u32 rom_sum(u32 waits) {
    u32 size = ((u32)__pack_start - 0x08000000) & ~0xFFu, sum = 0, j = 0;
    if (size > 0x8000) size = 0x8000;
    REG16(0x204) = waits;
    REG32(0xD4) = 0x08000000; REG32(0xD8) = 0x06000000; REG32(0xDC) = size >> 2 | 1u << 26 | 1u << 31;
    for (u32 i = 0; i < 4096; i++) {
        j = (j * 5 + 0x2BCD) & 0x7FFE;
        if (j < size) sum = (sum << 5 | sum >> 27) ^ *(vu16 *)(0x08000000 + j);
    }
    REG16(0x204) = SLOWEST;
    for (u32 i = 0; i < size; i += 4) sum = (sum << 5 | sum >> 27) ^ *(vu32 *)(0x06000000 + i);
    return sum;
}
/* The fastest setting at which the cartridge answers the same as at the slowest. */
static void rom_speed(void) {
    static const u16 TRY[] = {0x4317, 0x4303, 0x0303}; /* 3/1 and prefetch, 4/2 and prefetch, 4/2 */
    u32 right = rom_sum(SLOWEST);
    for (u32 i = 0; i < 3; i++) {
        u32 n = 0;
        while (n < 3 && rom_sum(TRY[i]) == right) n++;
        if (n == 3 && !(REFUSE >> i & 1)) { REG16(0x204) = TRY[i]; return; }
    }
}
#ifdef RV_BOOT_TEST
/* Diagnostic build: a colour for each step that was reached, a second each. */
void hw_step(u32 color) {
    PALRAM[0] = color; REG16(R_DISPCNT) = 0;
    for (u32 f = 0; f < 60; f++) { while (REG16(6) >= 160) {} while (REG16(6) < 160) {} }
}
#endif

void hw_init(void) {
    hw_step(0x7C00);                /* blue: the program runs */
    rom_speed();
    hw_step(REG16(0x204) == 0x4317 ? 0x03E0 : REG16(0x204) == SLOWEST ? 0x001F : 0x03FF); /* green: full speed; yellow: slower; red: slowest */
    REG16(R_DISPCNT) = 1 << 7;      /* forced blank until the first commit */
    hw_fill(VRAM, 0, 0x18000);
    hw_fill(OAMRAM, 0x02000200, 0x400);
    REG16(0x84) = 1 << 7;           /* sound on */
    REG16(0x82) = 0x9A0C;           /* A left, B right, full volume, timer 0 */
    REG16(0x100) = 65536 - 924;     /* 304 samples per frame: 280896 / 924 */
    REG16(0x102) = 1 << 7;
    REG16(0x04) = 1 << 3;           /* DISPSTAT: VBlank IRQ */
    REG16(0x200) = 1;               /* IE: VBlank */
    REG16(0x208) = 1;               /* IME */
}
u16 hw_keys(void) { return ~REG16(0x130) & 0x3FF; }

void hw_vsync(void) {
    /* SWI 5: VBlankIntrWait. Sleeps the CPU, which matters for battery life. */
    __asm__ volatile("swi 0x05" ::: "r0", "r1", "r2", "r3", "memory");
}

static void dma3(vu32 *dst, const void *src, u32 words, u32 ctrl) {
    if (!words) return;
    REG32(0xD4) = (u32)src;
    REG32(0xD8) = (u32)dst;
    REG32(0xDC) = words | ctrl | 1u << 26 | 1u << 31;
    (void)REG32(0xDC); /* it starts two cycles later */
}
void hw_copy(void *dst, const void *src, u32 bytes) { dma3(dst, src, bytes >> 2, 0); }
void hw_fill(void *dst, u32 value, u32 bytes) {
    vu32 v = value;
    dma3(dst, (const void *)&v, bytes >> 2, 2u << 23);
    __asm__ volatile("" ::: "memory");
}

/* Sound DMA. Starts one frame before a ring boundary, so the first VBlank rewinds. */
static volatile u32 played = AUDIO_FRAMES - 1;
u32 hw_audio_frame(void) { return played; }
/* DMA 0 sets the scroll positions of the next line at the end of every line. It has to start
 * again in each VBlank, also when the game is late, or it would read beyond the table. */
static const u32 *volatile line_table;
IWRAM_CODE static void lines_start(void) {
    const u32 *t = line_table;
    REG16(0xBA) = 0;
    if (!t) return;
    for (u32 b = 0; b < 3; b++) REG32(R_BGHOFS(1) + b * 4) = t[b];
    REG32(0xB0) = (u32)(t + 3); REG32(0xB4) = 0x04000000 + R_BGHOFS(1);
    REG16(0xB8) = 3;
    REG16(0xBA) = 0xA660; /* on, at HBlank, words, repeat, same destination each time */
}
void hw_lines(const u32 *t) { line_table = t; lines_start(); }

/* Called from the interrupt handler on every VBlank, also during long updates. */
IWRAM_CODE void hw_vblank(void) {
    if (line_table) lines_start();
    if (++played % AUDIO_FRAMES) return;
    REG16(0xC6) = 0; REG16(0xD2) = 0;
    REG32(0xBC) = (u32)audio_ring[0]; REG32(0xC0) = 0x040000A0;
    REG32(0xC8) = (u32)audio_ring[1]; REG32(0xCC) = 0x040000A4;
    REG16(0xC6) = 0xB640; REG16(0xD2) = 0xB640;
}

/* SRAM sits on an 8-bit bus. The marker tells emulators and flash cartridges
 * which kind of save memory the game expects. */
#define SRAM ((volatile u8 *)0x0E000000)
__attribute__((section(".savetype"), aligned(4), used)) static const char save_type[12] = "SRAM_V113";
IWRAM_CODE void hw_save_read(void *dst, u32 off, u32 n) { u8 *d = dst; for (u32 i = 0; i < n; i++) d[i] = SRAM[off + i]; }
IWRAM_CODE void hw_save_write(u32 off, const void *src, u32 n) { const u8 *s = src; for (u32 i = 0; i < n; i++) SRAM[off + i] = s[i]; }

/* GCC may emit calls to these; the runtime links without a C library. */
void *memcpy(void *d, const void *s, size_t n) {
    u8 *a = d; const u8 *b = s;
    if (!(((uintptr_t)a | (uintptr_t)b) & 3)) for (; n >= 4; n -= 4, a += 4, b += 4) *(u32 *)a = *(const u32 *)b;
    while (n--) *a++ = *b++;
    return d;
}
void *memset(void *d, int c, size_t n) { u8 *a = d; while (n--) *a++ = (u8)c; return d; }
