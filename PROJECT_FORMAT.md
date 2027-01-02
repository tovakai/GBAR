# Project format, version 15

A project is a folder of JSON, PNG, BDF, MOD, XM, S3M, IT, WAV and song files, made for Git. All TypeScript types are in
[`packages/core/src/model.ts`](packages/core/src/model.ts), which is authoritative.

```
project.json          name, cartridge title, start scene, player, text, theme, interface layout (`ui`), `font` (asset id or `null`), title screen (`title` or null), `settings`, `gallery` (or null), `reading`, `language`, `askLanguage`, save slots, START menu scene
variables.json        list of variables
assets.json           list of graphics, music and sounds with their settings
tests.json            test setups: start place and variable values, not part of the game
languages/<id>.json   translations: text key -> original it was made from, and translated text
story-graph.json      positions of graph boxes that were moved
assets/*.png          source images, also of fonts
assets/*.bdf          fonts
assets/*.xm|mod|s3m|it|wav|rvsong  music and sounds; source files are never modified by the engine
characters/<id>.json
scenes/<id>.json
maps/<id>.json        layers, walls, objects with states, variations
build/                generated; do not commit
.reverie/             backups made by the editor; not part of the project, kept out of Git
```

## Rules

- **Ids** match `[a-z0-9_]+`, come from the first name an item is given, and never change. Renaming changes
  only `name`. The file name equals the id.
- **Paths** are relative to the project folder and use `/`.
- **Serialisation is deterministic**: two-space indent, fixed key order, numeric arrays on one line. One map
  row is one line, so painting a tile is a one-line diff. Only changed files are written, atomically.
- **Text** is UTF-8. Inline tags: `{variable_id}`, `{pause 30}`, `{speed 4}`, `{color text|dim|accent|name}`,
  and in dialogue `{shake on|off}`, `{garble 30}` (percent of wrong letters), `{garble off}`,
  `{cut}` or `{cut 40}` (the line ends here; stays at least 20 or 40 frames; what follows is kept but not shown).

## Commands

```json
{ "id": "c0k2j9a01", "type": "say", "speaker": "mira", "expression": "", "text": "You're still awake?", "append": false, "noWait": false }
```

`type` names an entry in [`commands.ts`](packages/core/src/commands.ts), whose `fields` list documents the
other keys. Blocks nest command lists: `if` has `then` and `else`; `choice` has `options[].commands`.
Unknown types are kept as they are and reported as errors, never dropped.

## Expressions

A number, `{ "var": "trust" }`, or `{ "op": "ge", "args": [...] }`. Operators: `add sub mul div mod neg not and
or eq ne lt le gt ge rand`. `and` and `or` take any number of arguments.

## Maps

Layer cells number the 16×16 blocks of the tileset image from the top left; -1 is empty. `collision` is 0
or 1. An object's `pages` are its states: the last whose `condition` holds is active, `null` always holds. A page's `trigger` says when
its commands run: `action`, `enter`, `leave`, `auto`, `none`, or `beside` for again and again beside the story. `patches`
are variations: cells replaced while their condition holds, later ones on top.

## Song files

A `.rvsong` file holds a song that another tool has already played: short samples and, step by step, what each voice
does. It is for tools whose sounds or effects XM cannot hold. All numbers are little endian; `-1` is `0xffffffff`.

| Header | |
| --- | --- |
| 4 bytes | `RVSG` |
| u16 | version, 1 |
| u16 | voices, 1–31. A game can mix 12 that sound |
| u16 | number of samples; a game holds 256 that are used |
| u16 | length of the name in bytes |
| u32 | number of steps |
| u32 | step to go on with after the last one, or -1 if the song ends |
| bytes | name, UTF-8 |

Then each **sample**: u32 length, u32 position it repeats from until its end (or -1), and that many signed bytes. Use the
full range from -127 to 127 and make up for it with the volumes. Short loops should be repeated to about 1000 samples.

Then each **step**: a u32 whose lowest bits say which voices change (bit 0 = first voice). If bit 31 is set, a u32 follows
with the length of this and the following steps in nanoseconds. Then for each voice that changes, one byte of flags and,
in this order, the values of those that are set:

| Flag | Value | |
| --- | --- | --- |
| 1 | u16 | start this sample |
| 2 | u32 | start it at this position instead of 0 |
| 4 | f32 | samples per second; up to 290000 can be played |
| 8 | u16, u16 | volume left and right, 65535 = the sample at full amplitude |
| 16 | | stop |

What is not mentioned stays as it was. The step the song goes back to must set pitch and volume of every voice that
sounds, stop the others, and start the sample of any voice that plays a different one at the end. Samples are mixed at
18157 Hz without interpolation, so they should hold nothing above 9 kHz at the rate they are played. The song as a whole
is brought to the usual loudness. A damaged file is an error, never a shorter song.

## Backups

`.reverie/backups/<time>.json` lists the files of one copy as `"path": ["sha256", bytes]`, with `time`, `reason`, `note`,
`keep` and the project format of the files. The contents are in `.reverie/backups/objects/<sha256>`, once for each version
of a file, exactly as it was on disk. To restore by hand, copy them back to their paths.

## Library

Templates and pieces are project folders with an `about.json`: `format` (1), `kind` (`project`, `scene`, `commands` or
`object`), `name`, `time`, and `outside`, the scenes, maps and objects a piece refers to without containing them. The
start scene of a piece is the piece itself; an object is the only one on the only map. They are upgraded like projects.
The desktop editor keeps them in `~/.local/share/org.reverie.engine/library`, the browser version in `.library` among the projects.

## Versions

- 1: first version.
- 2: `saves.slots` and `menuScene` in `project.json`, optional `persistent` on variables, `story-graph.json`.
- 3: asset kinds `music` (`loop`, `volume`) and `sound` (`volume`).
- 4: commands `label`, `jump`, `characterLayer`, `showObject`, `runObject`, `changeTile`, `panCamera`, `followCamera`;
  optional `hidePlayer` on `changeMap`.
- 5: `tests.json`.
- 6: `ui` and `title` in `project.json`, command `caption`.
- 7: `reading` in `project.json`: what B skips, buttons for the dialogue history and auto-advance.
- 8: `languages/`, `language` and `askLanguage` in `project.json`, command `chooseLanguage`. Text keys: command id for
  dialogue and large text, `<command id>/<n>` for answers, `character/<id>`, `title/<field>`.
- 9: `font` in `project.json`, asset kind `font` (`cellWidth`, `cellHeight`, `characters`, `proportional`, `spacing`,
  `spaceWidth`, `lineGap`).
- 10: `settings` and `gallery` in `project.json`, command `settingsMenu`. Text keys `settings/<field>`, `gallery/<field>`.
- 11: asset kind `frame`; frame `picture` and `framePicture` in `ui`.
- 12: commands `filter` and `weather`; `style` in `fade`; transitions `fade white`, `pixels`, `wipe`, `curtain`, `box`.
- 22: `player.walking` in `project.json`: `grid`, `diagonal` or `free`.
- 21: movement `path` of map objects with `path`: `{ "mode": "circle", "points": [{ "x": 0, "y": 0, "wait": 60, "face": "up" }] }`.
  `mode` is `circle`, `back` or `once`; points count cells from the place of the object; `wait` and `face` are optional.
- 20: commands `backgroundSound` and `stopBackgroundSound`; optional `textSound` in characters and `text.sound` in `project.json`,
  both like `{ "sound": "blip", "volume": 60, "pitch": 100, "every": 2, "vary": 4 }`; optional `blend` (milliseconds) in sounds.
- 19: `palettes` in `project.json`, a list of `{ "id": "cast", "name": "The cast", "colors": ["#f8d8b0"], "recolor": [] }`, and optional
  `palette` with such an id in pictures, sprites, sheets and tilesets. `recolor` is optional and replaces some of `colors`.
- 18: optional `recolor` in pictures, sprites, sheets and tilesets, a list of `{ "from": "#f8d8b0", "to": "#b0d8f8" }`. `from` is
  a colour of the converted picture, in tilesets a colour of the image, both as the GBA shows them (5 bits for each part).
- 17: optional `layers` in expressions, a list of `{ "asset": "eyes", "x": 20, "y": 40, "moves": "blinks", "others": ["eyes_closed"] }`.
  `moves` is `no`, `blinks` or `talks`; `asset` may be empty.
- 16: optional `animations` in tilesets, a list of `{ "blocks": [4, 5, 6], "frames": 8, "width": 1, "height": 1 }`.
  Maps are painted with the first block; for larger animations the numbers are those of the top left blocks.
- 15: commands `flicker`, `characterFlicker`, `blackout`, `glitch` and `slide`; `{cut}` in dialogue
- 14: trigger `beside` of map objects
- 13: commands `waves` and `colorCycle`; `target` in `shake`; optional `cycles` in pictures and tilesets, a list of
  `{ "colors": ["#rrggbb", …], "frames": 8 }`. Walking sheets have `stride`, the pixels walked with one picture, instead of
  `frameTime`.

`project.json` stores `version`. Older projects are upgraded in memory by `migrations` in `project-io.ts` and written
back on the next save. Newer versions are refused. Any change to stored data needs a version step.
