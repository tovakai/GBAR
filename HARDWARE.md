# Hardware use and limits

## Rendering

Both presentation modes use **video mode 0** (four tiled backgrounds). Bitmap modes were rejected:
mode 4 leaves no second background for text and halves sprite memory. A 240×160 picture as 600
eight-bit tiles costs the same 38,400 bytes and keeps three more layers available.

| Layer | Narrative mode | Exploration mode |
|---|---|---|
| BG0, front | text windows | text windows |
| BG1 | – | foreground (hides actors) |
| BG2 | picture, 8 bits per pixel | detail |
| BG3 | – | ground |
| Objects | standing characters (above BG1) | actors (between BG1 and BG2), and characters |

| VRAM | Contents |
|---|---|
| 0x0000–0x9FFF | picture tiles **or** map tiles, reloaded on mode change |
| 0xA000–0xBFFF | tile maps of BG0–BG3 |
| 0xC000–0xFFFF | text canvas, 512 tiles; never touched by mode changes |
| 0x10000–0x17FFF | object tiles: 16 actors × 16 tiles, 4 characters × 192 tiles |

Palettes: BG 0 backdrop, 1–239 picture; or banks 0–14 for maps; bank 15 always text. Objects: banks 0–11
walking sheets, 12–15 standing characters.

The map stays in EWRAM while narrative mode shows a picture, so returning restores position, camera and
objects exactly; only VRAM is reloaded.

## Sound

Two 8-bit DirectSound channels (left and right) at 18157 Hz, exactly 304 samples per frame, clocked by timer 0 and
fed by DMA 1 and 2 from a ring of four frames in IWRAM. The VBlank interrupt restarts the DMA at the start of the ring.
The mixer works two frames ahead, so one long frame does not interrupt the sound. It begins with the second update: the
first one does all the loading, and if it crossed into the next frame, every sound would be a frame late for the music.

There are 20 voices: 12 for music, 3 for sounds, 4 for the two layers of background sounds (two each, so that one sound can
cross over into the next) and 1 for text. Text sounds are at least three frames apart.

## Lines

For waves, DMA 0 writes the scroll positions of BG1–BG3 at the end of every line, from a table in IWRAM. Two tables take
turns: one is on screen while the next is computed. The VBlank interrupt restarts the DMA, also when the game is late.
Text (BG0) and objects are not affected, so standing characters stay straight.

Torn lines of a glitch use the same table. Misplaced blocks are written over the tile map in VBlank, after the map itself;
when a burst ends, the map is copied again. Flickering, blackouts and wrong colours are computed into the palettes, like
colour filters, so they work during fades and flashes, which use the one brightness unit.

## Limits enforced by the compiler

| What | Limit | Reason |
|---|---|---|
| Picture colours | 239 | palette entry 0 and the text bank are reserved |
| Character sprite | 15 colours, 192 tiles, 48 objects | one palette bank, VRAM slot, 128 objects total |
| Moving layers of an expression | up to 4 pictures besides the first; the same limits as a sprite for all looks together | size on the cartridge, time in VBlank |
| Characters on screen | 4 | VRAM slots; a certain fifth is a build error, a possible one a warning |
| Sprites | 128 at once, 1210 pixels wide together in any line | object memory and drawing time; more gives a warning |
| Walking sheet | 15 colours; frame up to 32×32 or 16×32 | 16-tile slot |
| Music | 12 channels; MOD, XM, S3M, IT, WAV or song file | mixing time |
| Map | 8192 cells, 1024 unique tiles, 15 palettes of 15 colours | EWRAM and VRAM budget |
| Map objects | 64, of which 16 visible including the player | VRAM slots |
| Cells changed by *Change tile* | 64 per map | memory, and room in saves |
| Map variations | 32 | bit mask |
| Choice options | 6 | canvas size |
| Events beside the story | 8 per map, 64 operations each per frame | processor time, EWRAM |
| Variables | 2048 | 8 KiB EWRAM |
| Save slots | 1 to 6, sharing 30 KiB | SRAM; 3 slots hold 7680 bytes each, 1 slot 15360 |
| Persistent variables | 120 | 1 KiB per copy |
| Weather | 48 drops; on maps one walking character and one walking sheet less | object tiles and palettes are all in use |
| Distortion, sliding apart | 8 pixels with a picture, 4 on a map; shaking counts too | the tile map is 256 pixels wide, the screen 240 |
| Cycling colours | 4 cycles of 2 to 16 colours, 96 palette entries together | time in VBlank |
| Animated tiles | 128 tiles of 8×8 with up to 16 pictures each, 8 different timings, per map | time in VBlank |
| Frame picture | 24×24 pixels, 4 colours of its own, edges 4 pixels thick | the text palette has 16 entries, shared with text |
| Gallery pictures | 64; with twice the persistent variables at most 243 | the same 1 KiB |
| ROM | 32 MiB | cartridge |

If a map's art needs more colours than the palettes hold, it is reduced stepwise and a warning says so.

**Pictures** are compressed without loss (`lz.ts`): drawn ones to about a quarter, photo-like ones to between half and three
quarters. Those that would shrink by less than a tenth stay as they are. The console unpacks a picture into EWRAM with a fixed
amount of work in each frame, at most 88 of 228 lines in mGBA, so music and effects go on. That takes 3 to 4 frames for the
demo's pictures and up to 13 for noisy ones, twice as long with weather, waves or a changing filter; the old picture stays until then, and a fade hides it. The finished picture is
copied last in a commit. The copy may go on after VBlank, but it stays ahead of the beam, because tiles are numbered from the
top down. Maps, characters and sounds are not compressed; equal data is stored once.

**Layered expressions.** The compiler draws all layers into one sprite. Tiles that change with the eyes, the mouth, or both are
stored once for every look, and only those are copied when a face moves: in at most 8 pieces for each of the three. All looks
share the 15 colours and the outline of the sprite, so layers add no objects beyond what the largest look needs.

**Animated tiles.** Animated blocks get tiles of their own in VRAM. Those with the same timing lie next to each other, and so do
their pictures on the cartridge, so a step is one copy in VBlank. All pictures of a tile share one palette of 15 colours.

**Sprites in one line.** The console has 1210 cycles per line for sprites, and each costs its width, also where it is
transparent or covered. What does not fit is left out, from the back: weather first, then figures on the map, then
standing characters. The preview leaves out the same and says so (compared with mGBA, not with a console).

`packages/core/src/screen.ts` works out the fullest moments without playing. It follows every way through the finished event
code, including calls, map events, the START menu and weather, and takes every condition as open. So it can warn about a
moment the author's variables rule out. All pieces of a picture are counted as if they shared its widest line and all
figures as if they stood in one row. Very large games are followed with less detail, and the report says when it gave up.

## Measured

In mGBA 0.10.5, by the test suite:

- Worst case (two incompressible pictures, four 192-tile characters, text box and six-option menu
  changing together): longest commit 64 of 68 VBlank lines, 2 dropped frames, no differing pixels.
- Demo playthrough: longest commit 42 lines, 4 dropped frames (1 before there was music), where scenes load.
- Sound: 12 voices at high pitch with constant saving and text, 400 frames: no dropped frames, no gaps. A sound
  is heard about 70 ms after its command.
- All 20 voices together, with text at one frame per letter and sounds changing all the time, 400 frames: no dropped
  frames, and the same sound as in the preview.
- Memory: about 171 KiB of 256 KiB EWRAM and about 15 KiB of 32 KiB IWRAM, all static. No heap.

A picture takes one VBlank; one that arrives together with characters may finish a frame or two later. Use
a fade, which hides this, or accept the brief transition with `cut`.

## Simulation versus emulation

The preview draws with `runtime/sim/ppu.c`, which covers only what the runtime uses. It has no timing, so
dropped frames never appear there. During fades mGBA's brightness rounding differs from the formula in
GBATEK, which the simulator follows, by one step in 31; tests allow exactly that.

Transitions follow mGBA's drawing of mosaic on objects, including blocks that reach past the right edge. Whether a
real console draws these edges the same is not tested.

## Starting on a real console

A first attempt with a flash cartridge (format 8, 2027-01-01) ended in a white screen after the logo. Two causes were
addressed; whether they were the reason is not confirmed yet:

- The menu of a cartridge can leave interrupts, DMA, timers and sound running. The runtime now silences all of them
  first. Tests repeat such a start in mGBA (`REVERIE_DIRTY=1`), where the old runtime crashed.
- Some cartridges cannot deliver the ROM at 3/1 cycles. At start the runtime compares checksums of itself read at
  several speeds, and takes the fastest that gives the same as the slowest (`rom_speed` in `hw_gba.c`).

`make -C runtime boot-test` builds a runtime that shows each step for a second: blue, program runs; green, full ROM
speed (yellow slower, red slowest); magenta, hardware set up; cyan, game and save memory read; orange, first picture ready.

The ROM contains `SRAM_V113` so that emulators and flash cartridges select 32 KiB SRAM; some need this set by hand.
