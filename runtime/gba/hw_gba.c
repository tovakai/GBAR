#include "rv_hw.h"

/* Read by the compiler to find where to append the pack. See crt0.s */
extern const u8 __pack_start[];
const u8 *hw_pack(void) { return __pack_start; }

void hw_init(void) {
    REG16(0x204) = 0x4317;          /* WAITCNT: ROM 3/1, prefetch, SRAM 8 */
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
/* Called from the interrupt handler on every VBlank, also during long updates. */
IWRAM_CODE void hw_vblank(void) {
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
void hw_save_read(void *dst, u32 off, u32 n) { u8 *d = dst; for (u32 i = 0; i < n; i++) d[i] = SRAM[off + i]; }
void hw_save_write(u32 off, const void *src, u32 n) { const u8 *s = src; for (u32 i = 0; i < n; i++) SRAM[off + i] = s[i]; }

/* GCC may emit calls to these; the runtime links without a C library. */
void *memcpy(void *d, const void *s, size_t n) {
    u8 *a = d; const u8 *b = s;
    if (!(((uintptr_t)a | (uintptr_t)b) & 3)) for (; n >= 4; n -= 4, a += 4, b += 4) *(u32 *)a = *(const u32 *)b;
    while (n--) *a++ = *b++;
    return d;
}
void *memset(void *d, int c, size_t n) { u8 *a = d; while (n--) *a++ = (u8)c; return d; }
