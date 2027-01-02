# Architecture

```
apps/editor        React UI + Tauri shell           ─┐ edits
examples/*         projects: JSON + PNG              ─┤ PROJECT_FORMAT.md
packages/core      model, commands, compiler, images ─┤ produces a data pack
runtime            C game runtime ── GBA: runtime.bin  + pack = game.gba
                                  └─ WebAssembly: runtime.wasm + pack = preview
tools/mgba-runner  headless mGBA driver for tests
```

`packages/core` has no UI or Node dependency (except `node.ts` and `cli.ts`), so the editor, the
command line and the tests all use one compiler.

## Decisions

**Prebuilt runtime plus appended data pack.** The runtime is compiled once. Exporting a game converts
assets, writes a pack, and appends it to `runtime.bin` at the address stored in a marker at ROM offset
0xD0. Writers need no toolchain and exports take well under a second. The cost: games cannot contain
custom C code without rebuilding the runtime (see Extending).

**One runtime, two targets.** The preview is not a reimplementation. The same C sources compile to
WebAssembly, with `runtime/sim/ppu.c` replacing display hardware behind `rv_hw.h`. Event semantics
therefore cannot diverge; only drawing can, and tests compare it with mGBA pixel by pixel.

**Bare-metal C instead of Butano or libgba.** Butano is a good engine, but its assets are compiled into
C++ projects at build time, which conflicts with the prebuilt runtime, and it officially builds on
devkitARM or Wonderful Toolchain rather than Arch's packaged compiler. Its abstractions would also
have to be reproduced for the WebAssembly target. libgba offers little beyond register definitions.
The runtime needs about 20 KiB of code and Arch's `arm-none-eabi-gcc`; devkitARM works via `PREFIX=`.

**Own audio mixer instead of Maxmod.** Maxmod is ARM assembly and could not play in the WebAssembly preview, which
would then need a second player that sounds different. `runtime/src/audio.c` is one C mixer used by both. The
compiler (`tracker.ts` for MOD and XM, `impulse.ts` for S3M and IT) performs a song in advance and stores voice changes per tick, so effects cost the
console nothing and live in testable TypeScript. Price: larger song data than Maxmod's.
`tests/tracker.test.ts` and `tests/impulse.test.ts` compare each effect with openmpt123; `tests/audio.test.ts` compares mGBA's output with the preview's.

**Song files.** Other composing tools can hand over a song as what their own player does (`songfile.ts`): samples and
voice changes over time, the same model the compiler uses for tracker songs. Reverie then needs no knowledge of the tool, and
the console no new code.

**Mode 0 for everything.** See HARDWARE.md.

**TypeScript run directly by Node.** No build step for the core or CLI; Node ≥ 24 strips types.

## Event pipeline

```
command JSON → registry entry's compile() → IR (ir.ts) → bytecode → vm.c
```

`commands.ts` defines each command once: form fields, one-line summary, and lowering. The editor builds
its palette, inspector and reference checks from the same entry. The planned node editor and
screenplay view must produce the same command lists or the same IR.

The title screen is not special to the runtime: `titleScreen` in `commands.ts` compiles `meta.title` to a script of
ordinary operations that becomes the start script. Box layout is in `RvUi`; `menuSize()` and `menuTiles()` in `text.ts`
mirror `text.c`, so the compiler can reject menus that fit neither the screen nor the 512 text tiles.

The dialogue history (`text.c`) keeps string numbers and the inserted values of the last 64 lines. While it is open it
borrows the whole text canvas, which is copied back on closing. Each visible line owns fixed tiles, so scrolling
changes the tile map and draws one line. Read marks are one bit per string, in two alternating 1 KiB blocks of SRAM
that exist only in games with `skip: read`; they belong to one exact set of strings, identified by `text_key`.

Every string has one encoded form per language, wrapped and checked separately; the pack holds one offset table per
language and the code is the same for all. The chosen language is stored with the persistent variables. Translations
(`languages.ts`) remember the original they were made from, so changes of the original are noticed.

Colour filters (`effects.c`) keep the colours of the game apart from palette memory and compute what is shown; all
palettes except that of the text go through `video_palette()`. Weather computes each drop from a clock, without the random
numbers of the game, so it never changes what happens.

Replaced colours (`recolor.ts`) belong to the project, not the file. In pictures, characters and sheets the finished palette
is changed, so tiles stay identical and a copy of an asset shares them. Tilesets are changed before conversion, because their
palettes are made for each map, and so are the parts of a face, which share one palette. All views of the editor use the same
function. A shared palette has two parts: the colours that pixels are matched with, and what these turn into. A new colour
therefore changes no tiles. An asset's own changes come before those of its palette, and cycling colours are never matched.

Cycling colours are chosen by value: conversion keeps them exact and lists the palette entries where they ended up, in any
bank. Cycling changes the colours before the filter, so both work together. The text system remembers the letters of the
page; lines with `{shake on}` or `{garble}` are drawn again from that list, one line a frame. `effectClashes()` finds
commands that need the same hardware at the same time; it reports only what is certain from one list of commands.

Walking pictures follow the distance, not the time, so feet and ground agree at every speed.

A frame picture (`frame.ts`) becomes nine tiles in the palette entries of the interface. Its middle stands for the box
colour. The runtime copies the tiles around each window and draws the history from the same nine.

The settings menu and the gallery are compiled from ordinary operations (`commands.ts`), plus a few that read and
change preferences (`PREF`, `SET_PREF`), tell whether a picture was shown (`SEEN`) and wait for a button (`BROWSE`).
Preferences and seen pictures are stored with the persistent variables, by key, so they survive new versions of a game.

Fonts (`fontfile.ts`) are converted at build time. The pack holds the 95 ASCII characters and those the texts use,
numbered by first use; what a font lacks comes from the built-in one, with a warning. The first 208 glyphs take one
byte in a string, others two, up to 4288. Glyphs wider than 8 pixels are stored in 16-bit rows and drawn in two
halves. Chinese and Japanese text breaks between characters, except around brackets and closing marks.

Execution history comes from `hw_trace()` in the VM: a ring of executed operations in the simulator, nothing at all on
the console. `history.ts` turns it into commands with their results.

The scene composer (`stage.ts`) works out what is on screen at a command without playing, and which command is
responsible for each part. It draws that as a tiny game in the real runtime (about 3 ms), and edits the responsible
command. Where branches disagree it assumes the first and says so. A new command that changes the picture, the
characters or the text box needs a case in `stageAt`; `tests/stage.test.ts` compares the result with the running game.

The node view (`logic.ts`) derives boxes, arrows and their places from the command list each time; nothing about it is
stored. An arrow drawn by the author becomes a jump to a label, so both views compile to the same IR.

The screenplay view (`screenplay.ts`) is text made from the command list, never stored. Commands without a text form are
`[[… #id]]` lines pointing at the original. Edited lines keep their ids, because saved games refer to them.

The VM is a stack machine with 32-bit values. One script tells the story and blocks on waits. At most 2000
opcodes run per frame, so a runaway loop cannot freeze the console. Division by zero gives 0. Choice,
switch and loop state uses hidden variables, so a loop that calls its own scene recursively shares its counter.

Beside the story, up to 8 map objects run events of their own (`beside[]` in `vm.c`), 64 opcodes each per frame, in
the order they started and only while the map is on screen. They use the same interpreter; the compiler refuses
commands that need the one text box, screen, camera or player (`besideProblem()`). They share no hidden variables with the
story: names carry the event's key, and scenes they call are compiled once more for them. What they move (`Actor.beside`)
waits for whoever is in the way, and yields to the story. They are not saved: a loaded map starts them again, and objects
they moved are saved at their original place. Only the author's variables (`n_named`) make conditions be evaluated again.

Everything that flickers asks `burst()` in `effects.c`, which starts bursts at least 40, 20 or 8 frames apart. It counts from
the start of the effect and uses no random numbers of the game, so effects never change how the story goes.

Conditions of object states and map variations are bytecode expressions, re-evaluated when any variable
changes. The last matching state wins.

## Saving

`save.c` writes 32 KiB SRAM. Saves hold keys (hashes of authoring ids), never indexes or offsets: variables,
map, objects, picture, characters, and the script position as the keys of the SAVE command and of every pending call.
The compiler emits the key tables. Adding, removing or reordering content therefore keeps old saves
working; deleting or moving the command a save resumes at makes that save unusable, and *Check save* says so.

There is one block more than there are slots. A save goes to a block no slot needs, with a sequence number
and CRC-32, and is read back. Persistent variables have two alternating 1 KiB blocks of their own and are
written when they change. Variables equal to their initial value are not stored.

A save resumes directly after its *Save game* command. Loading restores the screen in the dark and fades in. Open
text windows are not stored. START calls the menu scene with the start of the visible text as return
address, so the text is shown again afterwards and is also where a save made in the menu resumes.

## Story graph

`graph.ts` derives it from the commands each time; only positions of boxes that were moved are stored.

## Frame

`input → text → script → world → effects → wait for VBlank → commit`. Everything visible is prepared in
RAM and copied during VBlank. Large copies go through a queue with a byte budget and may span frames.

## Editor

Compiling runs in a worker (`compiling.ts`, `compile.worker.ts`), which keeps scenes, maps and converted art between builds.

`store.ts` holds one immutable project; `edit()` is the only way to change it and provides undo,
autosave (changed files only) and background checking. `backend.ts` hides Tauri versus browser. The Rust
shell only does file access confined to the opened folder and the library folder, folder dialogs, and starting mGBA. The
browser version's file access exists only in the Vite development server, on 127.0.0.1.

`backup.ts` copies a project through the same `ProjectFS`. Files are stored by checksum before the list that names them,
so an interrupted copy is never listed, and restoring reads and checks everything before it writes. The first copy of a
session holds the files as read, before any upgrade. Copies run in the same queue as saves. `pieces.ts` finds every
reference through the field kinds of the command registry, so new commands need nothing extra there. `starters.ts` makes the
built-in templates, pictures included, with `draw.ts`.

## Extending

- **Command from existing opcodes:** add one entry to `commands.ts`. Nothing else changes.
- **New opcode:** append to the enum in `rv_format.h`, to `OPS` in `ir.ts` in the same position (a test
  compares them), handle it in `vm.c`, then add a command.
- **Asset kind:** `model.ts`, a converter in `image.ts`, a section in `compiler.ts`, a loader in the runtime.
- **Pack layout change:** raise `RV_FORMAT_VERSION`, the marker in `crt0.s`, and the checks in `compiler.ts`.
