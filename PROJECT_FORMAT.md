# Project format, version 12

A project is a folder of JSON, PNG, BDF, XM, MOD and WAV files, made for Git. All TypeScript types are in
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
assets/*.xm|mod|wav   music and sounds; source files are never modified by the engine
characters/<id>.json
scenes/<id>.json
maps/<id>.json        layers, walls, objects with states, variations
build/                generated; do not commit
```

## Rules

- **Ids** match `[a-z0-9_]+`, come from the first name an item is given, and never change. Renaming changes
  only `name`. The file name equals the id.
- **Paths** are relative to the project folder and use `/`.
- **Serialisation is deterministic**: two-space indent, fixed key order, numeric arrays on one line. One map
  row is one line, so painting a tile is a one-line diff. Only changed files are written, atomically.
- **Text** is UTF-8. Inline tags: `{variable_id}`, `{pause 30}`, `{speed 4}`, `{color text|dim|accent|name}`.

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
or 1. An object's `pages` are its states: the last whose `condition` holds is active, `null` always holds. `patches`
are variations: cells replaced while their condition holds, later ones on top.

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

`project.json` stores `version`. Older projects are upgraded in memory by `migrations` in `project-io.ts` and written
back on the next save. Newer versions are refused. Any change to stored data needs a version step.
