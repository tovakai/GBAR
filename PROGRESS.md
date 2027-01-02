# Progress

Last updated: 2027-01-02

## Done and verified

**Milestone 1.** All items: toolchain, bootable ROM, picture, characters, proportional text with ÅÄÖåäö, advancing
with A, choices, variables, exploration, movement, interaction, dialogue from a map and back. Two full playthroughs of
the demo, one per ending, are replayed in mGBA and compared with the simulator: pixels, variables, map, position.

**Milestone 2.** All items. `tests/editor.test.ts` starts from an empty folder and makes a small game only through
the interface: import, character, flag, dialogue, choice, painted map, object, export, mGBA launch (with a
stand-in program). It then plays the ROM in emulated mGBA. The desktop shell passed `--smoke-test` in its WebKit
view on a virtual display: project loaded, preview ran, exported ROM identical to the command line build.

**Saving (milestone 4).** Commands Save game, Load game, Check save; 1 to 6 slots; persistent variables; a START
menu scene on maps and during dialogue and untimed choices. Tested in mGBA with real save files and identical SRAM
contents in the preview: resuming inside called scenes and loops, moved objects, power loss at sampled points throughout a
save, damaged bytes, saves from an older version of a game, a full 900-variable save. The demo uses all of it.

**Story graph (milestone 3).** Derived from commands, with labels, unreachable markers and error counts; drag to
connect, arrows lead to their commands, stored positions. Tested in Chromium; laying out 2000 scenes takes about 0.1 s.

**Audio (milestone 4).** MOD, XM and WAV music, WAV sounds; commands Play music, Stop music, Music volume, Play
sound; Audio tab with import and listening; sound in the preview; music position in saves. 20 MOD and 32 XM effects are
compared with openmpt123. Largest differences: tremolo and looping envelopes, up to 8% of the 25 ms windows.
mGBA's recorded output matches the preview (similarity above 0.97 per quarter second). Checked by program, not by ear.
Song files (`.rvsong`, PROJECT_FORMAT.md) bring in songs that another composing tool has played already. Tested: the same
samples and sound as from the XM they were made of, in mGBA too; cut and damaged files are errors; import in Chromium; 14
songs exported by a real tool, some of them random data, played without late frames. One of them played on a console: clean, and it repeats cleanly (author's report, 2027-01-01).

**S3M and IT import (milestone 4).** Commands, instruments with envelopes, notes that go on under the next one, loops that end
with the key, 8 and 16 bit, stereo and packed samples. 34 S3M and 117 IT songs, one per feature, are compared with
openmpt123 in 25 ms windows: at most 3.3% differ, 6.2% where a song switches envelopes off and on; 54 more tick by tick in pitch and loudness. Two whole songs made by others
(1:18 and 1:53) match too: spectra alike to 0.998 (median). One song of each format in mGBA sounds as in the preview,
without late frames, and so do the first 28 seconds of the two whole songs. About 2000 cut or damaged files were either explained or played. Import in Chromium. Not yet heard on a console.

**Screenplay view (milestone 3).** Scenes as text and back. All demo scenes and events and 3000 random lists survive
unchanged; typed in Chromium. Unfinished text is marked, kept while the editor is open, and not applied.

**Scene composer (milestone 3).** The stage shows the screen at the selected command; characters can be dragged,
nudged, added, moved, hidden and given expressions, and backgrounds chosen. Its picture is identical to the running
game at all 13 comparable lines of the demo and 211 lines of random scenes. Used in Chromium by a test.

**Map commands (milestone 3).** Show or hide object, Run object events, Change tile (with walls), Move camera, Camera
follows, Change layer, Label and Jump, Change map without the player. All replayed in mGBA with identical pictures; the
results are kept in saves. A save made with the previous version loads (tried once by hand with the demo).

**Testing tools (milestone 3).** Named test setups stored with the project, *Keep as setup* while playing, a history of
executed commands with results (value stored, option chosen, condition true or not), ✓ on commands that have run, and a
count per scene and map. Used in Chromium by a test. The runtime on the cartridge is unchanged by it.

**Interface designer (milestone 4, first part).** Place, size, padding, frame and colours of the dialogue box; side of names
and menus; a title screen with picture, music, name, *New game* and *Continue* (with a list when there are several save
slots); the command *Large text*. Four layouts, large text and the title are compared with mGBA; the tab is used in
Chromium by a test. Fixed on the way: a menu of six very wide options wrote past the text buffer. Menus are now checked
by the compiler. Drawing text from fast memory reduced dropped frames in the demo playthrough from 4 to 1.

**Reading comforts.** A history of the last 64 lines with names, answers and the numbers as they were; holding B can skip
everything, only text read before (remembered on the cartridge) or nothing; auto-advance. Compared with mGBA, including
the contents of save memory; the history drops no frames in its test.

**Languages (milestone 3).** Up to six per game. Translating in the editor or through a CSV file; missing, outdated and
faulty translations are listed; the player's choice is kept on the cartridge. The demo is also in Swedish. Tested: a
translated game draws the same pictures in mGBA as a game written in that language.

**Fonts.** One font per game from a BDF file or a grid picture, with a template to start from and a live sample. Checked
in mGBA: the built-in font through both ways (the same pictures), and 12×12 characters from a set of 400 (pixel by pixel).
Text drawing now runs in fast memory. The Interface and Languages tabs could not be scrolled to their end with the
mouse wheel; fixed and tested.

**Settings menu and gallery.** Text speed in four steps, music and sound volume in quarters, pictures unlocked by being
shown. Measured: typing takes half, double or no time, and volumes change by the stated share. Compared with mGBA,
including save memory and a second session. The gallery opens only from the title screen, and has no captions.

**Frame pictures.** One 24×24 picture for all windows. Checked: the template draws exactly the built-in double line, and an
uneven frame with four colours appears pixel by pixel around the box, in mGBA too, with time limit and history.

**Node view.** The same commands as boxes and arrows, for scenes and events on maps. Checked: 40 random scripts with loops,
branches and jumps only take ways that are drawn when they run; no boxes overlap; a browser test adds, connects, removes
and undoes with the mouse. Boxes are arranged automatically and cannot be moved by hand.

**Effects.** Colour filters, weather, five more transitions. Checked in mGBA: every frame of each transition, all looks and
kinds of weather, filters over later pictures and maps, text unchanged, exact colours afterwards, kept in saved games; a
save made before this version loads. Worst case 61/68 lines, no dropped frames.
Distortion (waves, torn lines), colour cycling in pictures and tilesets, shaking and wrong letters, shaking of the text.
Checked in mGBA: every wave line is only moved, by no more than asked, with filled edges; text and characters stay
straight; colours take turns in the chosen order, also backwards, under a filter and in several palettes; plain letters
beside moving ones stay as they are; all of it at once with weather and each transition, 61/68 lines, no dropped frames.
Warnings for waves with shaking beyond the edge, a flash cut short by a fade or hidden by one, too strong waves on a map.
The composer's stage shows neither filters, weather, waves, glitches nor moving colours; the preview does.

**Walking.** The author found walking floaty. Cause: pictures changed by time, so one pose slid 14 pixels, and a step began
with the standing picture. Now they follow the distance: one step per cell from its first frame, at all speeds, with
alternating feet. A direction pressed between two cells now wins over the older one, and A is not lost there. Checked frame
by frame in mGBA. The demo's figures got a longer stride and a shadow. The author tried the result and
approved it, effects included (2027-01-01).

**Events beside the story.** An object's event can repeat while its state is active, also during walking, dialogue and
choices: up to 8 per map. Checked in mGBA: each keeps its own pace; states switch them on and off; pictures pause them; a
patrol waits for the player in its way and stands still while talked to; the same scene called by the story and two events at
once counts correctly; loading starts them over without moving anyone off their place. 8 events with rain, waves, shaking and
music: 30/68 lines, no dropped frames. This first dropped 29 frames, because each changed tile redrew the whole map;
now only its cell is redrawn. Commands that belong to the story are errors, also inside called scenes, and are not
offered in the editor. The demo's tram stop has a broken lamp.

**Flickering and glitches.** Flickering light and characters, blackouts, glitches, picture and characters sliding apart,
lines that break off with `{cut}`. Checked frame by frame in mGBA: bursts start at least 40, 20 or 8 frames apart; text never
changes; the picture is exactly the same afterwards, also on maps; expressions changed during a flicker are kept; a line that
breaks off stays long enough to be read even when hurried or shown at once; effects without an end are kept in saved games.
All of it with rain, waves, filters, shaking and every transition: 59/68 lines, no dropped frames. Fast flashing and more than
three flashes or blackouts within a second give warnings; flashes spread over several scenes or events are not counted.
Maps that fill the screen now continue beyond their edges, so waves and sliding show no black there.

**Backups.** Made on opening, at most every 10 minutes (5 to 60) while working, before an upgrade and before restoring;
also by hand with a name. Tested: each file version is stored once; restoring gives back every byte and can itself be
undone; a damaged copy is refused before anything is written; a project that no longer opens offers its copies; thinning
leaves about 100 copies after a year. In Chromium: comparing, one scene back with undo, everything back, a broken map file.
The desktop self-test makes a copy and compares it.

**Templates and pieces.** Four starters, each played to its end in mGBA with the same pictures as in the preview. Own
templates; scenes, commands and map objects saved with what they need and inserted in other games in one undo step.
Tested: variables renamed in conditions, calculations and texts; equal pictures shared, different ones with the same name
kept apart; missing expressions added to a character; translations; references that lead nowhere become errors; a chest
inserted twice works in mGBA; the library is upgraded with the project format.

**Limits of the screen and uses.** The compiler follows every way through the events and reports a fifth character, more
than 128 sprites, or too many in one line, before anybody plays; Build and Test shows the fullest moments with a way
there. Tested: hand-made cases (branches, loops, calls, jumps, maps, menu, weather); 1,200 random games played in the
simulator never showed more than was worked out; overfull lines look the same in mGBA. 2,000 scenes compile in under
half a second here, but with that many branches the analysis gives up early and says so.
Variables, characters, pictures and audio list every place where they are used, with a way there.

**Continued text.** *Continue previous text* stays inside the box after other commands, choices, branches and the START
menu; before, it could run over the edge after any command in between. Tested: fixed cases, also in mGBA; 1,000 random
scenes in the simulator without a letter on the frame.

**Animated tiles.** Blocks of a tileset run through up to 16 pictures wherever a map, a variation or *Change tile* uses them;
several blocks can move as one. Under Assets the pictures are picked from the image and move at once; the map editor marks
such blocks. *Moving colours and tiles* (before: Colour cycling) changes speed and direction. Tested against mGBA: order and
timing, walking, saved games, returning from a picture, and 128 animated tiles with rain and waves (26/68 lines, no
dropped frames); 60 random conversions show exactly the pictures of the image.

**Layered expressions.** An expression can have small pictures on top: eyes that blink, a mouth that talks while letters of
that character appear, and layers that stay. In Characters, under *Layers*, they are dragged into place on a moving preview and
can be copied to the other expressions. Saved scenes bring the pictures along. The demo's characters blink and talk. Tested
against mGBA: blinking, only the speaker talking, pauses, changes during flickering, saved games, and four faces of the largest
size with rain, waves and a song (60/68 lines, no dropped frames); 400 random pictures in layers show exactly what was drawn.

**Large projects.** The editor compiles in a worker, sends it only what changed, and draws only the near part of long event
lists. A selected command is scrolled into view. Measured here in Chromium with 42,000 commands, 60 more maps and a scene of
1,500 lines: compiling takes 1.6 s, which used to freeze the window after every edit; typing in that scene now stalls for 66 ms
at most (before: 1,772 ms), opening Languages with a command selected for 0.2 s (before: 5.8 s). Tested: moving, writing,
deleting and undoing far down a long scene gives the same ROM as the saved files do, also after a picture was changed.
A box in the story graph no longer loses its size when a build finishes while it is being dragged.

**Compressed pictures.** Pictures take less room without any loss: the demo's went from 60 to 16 KiB, its ROM from 231 to
189 KiB. Equal data is stored once, for example the tiles of maps that use the same blocks. Tested: 400 random pieces of data
come back exactly; in mGBA each picture appears once and complete, characters leave in the same frame, two changes in one frame
and saved games work. In the hardest test (a new picture about every ten frames with music, rain, waves, a filter and typing)
two frames are dropped, as many as before.

**Replacing colours (project format 18).** Under Assets, every colour of a converted picture, character, walking sheet or
tileset can be replaced: click it in the picture or the palette. All views show the new colours, cycles follow along, and the
file stays as it is. *Make a copy* uses the same file again in other colours; a second copy of a demo picture took less than
2 KB. A replaced colour that is no longer in the picture is reported. Tested in the editor and, for all four kinds and faces,
against mGBA.

**Shared palettes (project format 19).** A list of colours that several pictures, characters, sheets and tilesets use, made
from one of them, found for all of them (each counting the same) or put together by hand. A colour replaced in the palette
changes in all of them; one of them can still differ. If a character needs more than 15 colours of it, those missed least are
left out. Pieces bring their palette along. Tested in the editor and against mGBA, also for faces.

**Background and text sounds (project format 20).** *Background sound* repeats a recording without a gap on one of two layers,
across scenes and maps, until *Stop background sound*; another sound on the same layer crosses over, and the end of a recording
can be blended into its beginning. Saved games bring them back. Each character and the narration can have a sound that is heard
while text appears, with its own pitch, volume and rhythm. Tested in the editor and against mGBA: with all 20 voices busy the
ROM plays what the preview plays and no frame is dropped. The demo has wind at the tram stop and a voice for each character;
its playthrough drops one frame, when the menu at the tram stop opens (none before).

**Paths for figures on maps (project format 21).** The movement *Follows a path* walks from point to point: in a circle, there and
back, or once. Points are clicked on the map and lead around walls; each can have a pause and a direction to look in. The path
moves along with its object and comes along in pieces. Figures wait for whoever blocks the way and for walls that a variation
may open, stand still during dialogue, and go on after loading a saved game in the same direction with the rest of their pause.
Tested in the editor and against mGBA, also with 15 figures at once without dropped frames. The demo has a cat at the tram stop.

**Ways of walking (project format 22).** The player walks cell by cell, cell by cell with diagonals, or freely by pixels (Project
Settings). Diagonally the speed is the same and the line straight; nobody cuts a corner. Free walking stops where the key is
released, slides along walls, goes around corners it only touches, and fits through gaps of one cell. Events go by the cell under
the feet, A reaches everything in the next cell, and a script that moves the player brings them back to the cells. Tested against
mGBA: 1500 frames of random keys in a maze with 51 objects, for both new ways at each speed, without dropped frames and never
inside a wall; the demo can be finished in all three ways. Existing games and the demo walk as before.

**Ahead of schedule:** conditional object states and map variations, compound conditions, variable usage counts, test
values, live variable editing, running-command highlight, reachability and reference warnings, basic budget report,
and the demo "The Last Tram" (three maps, two characters, puzzle, changing room, hidden flag, two endings).

## Not implemented

Every command in the specification now exists. *Change map* without the player hides the player; the author moves
back with a second *Change map*, since the previous place is not remembered.

## Known issues

- The start-up fix is confirmed: the demo starts on a flash cartridge, where it once stopped at a white screen, and sound is
  fine (author's report, 2027-01-01). The "If saving failed" branch (no save memory) has no automated test.
- On a flash cartridge, by eye: the snow at the tram stop looks right and saves survive a restart (author's report,
  2027-01-01).
- The demo with continued text and animated tiles (pack format 15) runs well on the flash cartridge (author's report,
  2027-01-01), and so does the one with blinking and talking faces (pack format 16) and, on 2027-01-02, the one
  with compressed pictures (pack format 17). Only the demo was looked at, not the limits.
- Background and text sounds have not been heard on a console yet.
- Text that is shown at once (instant, or hurried with a button) is silent. Text sounds follow the player's sound volume and
  share one voice, so a long recording is cut off by the next letter; the compiler warns from one second on.
- Unfinished screenplay text is lost if the editor is closed. Map events have no screenplay view.
- Music is limited to 12 channels; recordings take about 1 MiB per minute. Sound effects are not resumed from
  saves; background sounds begin from the start of the recording.
- The stage does not draw maps, does not know what was on screen before the scene began, and shows conditional
  choice options always. The screenplay view has no stage.
- The built-in font covers Western European languages; others need an imported font. Scripts that join letters or run from
  right to left, such as Arabic and Hebrew, are not supported, nor are vertical text and characters over 16×12 pixels. BDF
  import is tested with files made by the tests, not with published fonts. A game has one font. CSV files are tested
  with files in the form spreadsheet programs write, not with those programs. Pictures and sounds are the same in all
  languages. The stage and the Interface tab show the original language.
- Read marks are lost when any text of the game changes, and are written up to 5 seconds late. Switching *only read text* on
  or off moves the save slots, so existing saves are lost. Auto-advance shows its mark only when a text is complete.
- The title screen has one menu with fixed entries. B does not go back in menus. Large text is one line.
- History and ✓ marks exist only in the preview, not for games run in mGBA, and are forgotten when the project is closed.
  History keeps the last 500 entries and shows 60. *Keep as setup* returns to the start of a scene, not to the exact line.
- *Play scene* starts on the first map that leads to the scene, beside the object that runs it. Another place cannot be chosen.
- *Show or hide object*, *Change tile* and camera changes last until the map is left. Use object states and map
  variations for lasting changes.
- In scenes, commands for map objects act on the map that is loaded, even if the object chosen belongs to another.
- Saves do not store an open text window, a running flash or shake, or steps a character still has to walk.
- Projects are upgraded to format 22 on their next save; older copies of the editor then refuse to open them.
- Backups are in the project folder and do not protect against losing the disk. Thinning happens when a copy is made.
- Pieces: a map object comes without the tiles and variations drawn at its place; whole maps cannot be saved as pieces.
  Tile numbers in *Change tile* are not translated to another tileset (a note says so). Files of an insertion that was
  undone stay in `assets/`. Deleting from the library leaves an empty folder.
- The desktop window has not been checked by eye, only by the smoke test.
- Where ways with texts of different length meet, continued text may break its lines a little early, and the composer's stage
  can show it differently. After a label, a called scene or the start of a loop it starts on a new page (with a warning).
- Animated tiles always move together from the moment the map appears; they cannot be started one by one. The map editor
  itself shows only their first picture.
- A cut to another picture shows it 3 to 13 frames later than before compression, twice that with
  weather, waves or a changing filter. Maps, characters and sounds are not
  compressed: maps are small, and the others are needed at once.
- Replaced colours belong to one conversion: another number of colours can make some of them disappear, which is reported. In
  a tileset a colour changes in all blocks and maps; a copy of the tileset avoids that.
- Blinking and talking have fixed timing. Faces hold still in the composer's stage. A game saved while an expression had no
  layers comes back without that character once it has some, until it is shown again.
- The analysis of full moments ignores conditions, so some of its warnings cannot happen. In games too large to follow, a
  fifth character can go unreported; the preview then shows the runtime error. The limit for one line has been compared
  with mGBA, not with a console.
- Only the player can walk diagonally or freely, and looks in four directions while doing so. Figures go from cell to cell.
- After free walking, a saved game continues in the middle of the cell, up to 8 pixels from where the player stood.
- A figure that a script moved off its path walks straight back to the first point, not around walls, and can get stuck there.
  Two figures that meet on one path both wait. A figure never walks onto the player in a way that starts an event.
- Objects that wander or follow a path stand still while a script runs; those moved by an event beside the story go on.
- Events beside the story pass through walls if told to, like every *Walk*. They do not appear in the preview's history.
- IT and S3M: filters, random variation, surround and AdLib instruments are not played; the Audio tab then says so. At most
  12 notes sound at once, counting those that go on under others; beyond that the quietest end early, and a note says how often.
- Potential endless loops are detected only for `while`/`forever` blocks, not for scenes that jump to each other.
- With tens of thousands of lines, typing stalls for 0.1 to 0.2 s in Nodes and Screenplay (in a scene of 1,500 lines) and in
  Languages. No real project of that size has been made, and the desktop window was not measured.
- The browser version of the editor lists only projects in `examples/` (or `REVERIE_PROJECTS`).

## Decisions

See ARCHITECTURE.md. Main deviations from the brief: own runtime instead of Butano or libgba, Arch's compiler instead of
devkitARM, prebuilt runtime with appended data, WebAssembly preview from the same C code.

## Next

1. Listen to the background and text sounds on the flash cartridge, and look at the cat on its path.
2. Try diagonal and free walking on the flash cartridge. The demo stays with the grid (decided 2027-01-02).
3. Listen to an IT or S3M song on the flash cartridge.

Postponed: packaging (AUR), author guide.
