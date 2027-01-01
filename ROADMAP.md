# Roadmap

Each milestone ends in something usable. Details and open issues: [PROGRESS.md](PROGRESS.md).

| Milestone | State |
|---|---|
| 1. Hardware proof of concept | done, verified in mGBA |
| 2. Minimal usable editor | done, verified end to end |
| 3. Narrative authoring | started: story graph, screenplay view, scene composer, object states, map variations, variable manager with usage counts, compound conditions |
| 4. Production features | started: saving, audio, picture conversion, basic budget report |
| 5. Refinement | started: demo game, automated tests |

## 3. Narrative authoring

1. ~~Story graph~~ done
2. ~~Screenplay view~~ done for scenes; not for map objects
3. ~~Scene composer~~ done for scenes; not over maps
4. Node editor for logic, producing the same IR
5. ~~Remaining commands~~ done, except parallel events
6. Debugging: ~~test setups, execution history, tried commands~~ done; list of variable uses is missing
7. Localisation: string ids, CSV export and import

## 4. Production features

1. ~~Saving to SRAM~~ done, except read-text tracking
2. ~~Audio~~ done: MOD, XM, WAV, own mixer
3. UI designer: ~~title screen, layout of box, name and menus, frames, large text~~ done; missing: custom fonts and frame
   pictures, dialogue history, skip and auto-advance, button settings, settings menu, gallery
4. Effects: palette cycling, mosaic, scanline waves, text shake and corruption, with conflict checks
5. Conversion: compression, palette editing, layered expressions, animated tiles
6. Full budget analyser, including sprites per scanline; compile in a worker; virtual lists

## 5. Refinement

Real hardware testing, templates, packaging (AUR), backups, author guide.
