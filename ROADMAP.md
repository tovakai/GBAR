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
4. ~~Node editor for logic~~ done; missing: reusable blocks with parameters
5. ~~Remaining commands, events beside the story~~ done
6. Debugging: ~~test setups, execution history, tried commands, where things are used~~ done
7. ~~Localisation: string ids, CSV export and import~~ done

## 4. Production features

1. ~~Saving to SRAM~~ done
2. ~~Audio~~ done: MOD, XM, S3M, IT, WAV, song files of other tools, own mixer, background sounds, text sounds
3. UI designer: ~~title screen, layout of box, name and menus, frames, large text, dialogue history,
   skipping read text, auto-advance~~ done; ~~custom fonts~~ done; ~~settings menu, gallery, frame pictures~~ done
4. Effects: ~~colour filters, weather, transitions, palette cycling, scanline waves, text shake and corruption, with conflict checks~~ done; ~~flickering, blackout, glitches, sliding apart, interrupted dialogue~~ done
5. Conversion: ~~compression of pictures~~ done, ~~palette editing, shared palettes~~ done, ~~layered expressions, animated tiles~~ done
6. ~~Full budget analyser, including sprites per scanline~~ done; ~~compile in a worker; virtual lists~~ done

## 5. Refinement

Real hardware testing, templates (done), backups (done). Postponed: packaging (AUR), author guide.
