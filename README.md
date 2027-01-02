# Reverie Engine

Make narrative games for the Game Boy Advance without writing code: visual-novel scenes, branching
dialogue and top-down exploration, exported as a standalone `.gba` ROM.

**Status:** early. Milestones 1 and 2 work, and parts of 3 and 4; see [ROADMAP.md](ROADMAP.md) and [PROGRESS.md](PROGRESS.md).
ROMs are tested in mGBA, not yet on a physical console.

## Install (Arch Linux)

```sh
sudo pacman -S --needed nodejs npm rustup webkit2gtk-4.1 mgba-qt
rustup default stable
npm install
```

To change the GBA runtime or run all tests, also install:

```sh
sudo pacman -S --needed arm-none-eabi-gcc clang lld libmgba chromium libopenmpt
```

devkitPro is not needed. Authors do not need a compiler at all: the runtime is prebuilt.

## Use

```sh
npm run desktop                          # desktop editor (first start compiles the shell)
npm run editor                           # same editor in a browser, http://127.0.0.1:5199, projects in examples/
npm run demo                             # build the demo to build/last-tram.gba
npm run reverie -- new my-game           # command line: new, check, build, run
npm run reverie -- new my-story --template novel   # or map, both, or the folder of another project
npm run reverie -- run examples/last-tram
```

In the preview: arrows move, Z is A, X is B (hold to skip text), Enter is START.

### A first game

A new project can start empty, as a small visual novel, as a map to walk around in, or as both. The last three are
complete little games with pictures to replace. To begin with nothing:

1. **Assets:** drop in images. Say what each one is: picture, character sprite, walking sheet or tileset.
2. **Characters:** create one and give it expressions from your sprites. Under *Layers* an expression gets eyes that
   blink and a mouth that talks: small pictures, dragged into place on top.
3. **Story:** pick commands on the right. In a text box, Ctrl+Enter starts the next line. The stage beside the list
   shows the screen at the selected command; drag characters there, and add people and backgrounds.
4. **Maps:** paint tiles, mark walls, double-click with the Objects tool to place things to interact with.
   An object can have several *states*, and a map several *variations*, chosen by conditions.
   *Runs when: All the time* repeats an event beside the story, while the player walks and reads: a flickering lamp, a machine.
   *Movement: Follows a path* lets a figure patrol: click the cells it should walk to, and set where it waits and looks.
   Whether the player walks cell by cell, also diagonally or freely is chosen in Project Settings.
5. **Saving:** make a scene with a choice that runs *Save game*, and select it as the START menu in Project
   Settings. In the first scene, *Check save* and *Load game* offer to continue. The demo does exactly this.
6. **Nodes** in the Story tab shows the same commands as boxes and arrows; events on maps have a switch for it. Commands
   that follow each other share a box. Drag from the dot below a box to another box to continue there, or to an empty place
   to add a command. Dashed arrows are jumps: click one and press Delete to remove it.
7. **Screenplay** in the Story tab shows a scene as plain text: `Mira: Hello.` is dialogue, `- Go in` a choice. Other
   commands appear as `[[…]]` lines that can be moved or deleted.
8. **Audio:** import music (MOD, XM, S3M, IT, and `.rvsong` files from composing tools that export them) and
   recordings (WAV, and what your browser can decode). *Play music* and *Play
   sound* start them; *Background sound* lets rain or a hum go on until it is stopped. Text can be heard too: choose a *Text
   sound* for each character, and one for the narration in the Interface tab.
9. **Graph** in the Story tab shows how scenes and maps lead to each other; drag between boxes to connect them.
10. **Interface** sets the place, size, frame and colours of the dialogue box, where names and menus go, and the title
   screen with *New game* and *Continue*. Drag the parts in the picture. It also decides what holding B skips and which
   buttons open the dialogue history and switch auto-advance.
11. **Languages** holds translations. Write them there, or export a spreadsheet (`texts.csv`), fill it in and import it.
    The player chooses at the first start, on the title screen, or through the command *Choose language*.
12. **Fonts** are imported under Assets, as a BDF file or a picture of characters in a grid. *Font template* writes the
    built-in font as a picture to change in a paint program. Characters are at most 16×12 pixels.
13. **Settings menu and gallery** are made in the Interface tab. Players choose text speed and volume, from the title
    screen or wherever the command *Settings menu* stands, and look again at pictures the game has shown them.
14. **Frames** of windows can come from a picture of 24×24 pixels, three by three blocks of 8. Choose *Own picture* as the
    frame in the Interface tab; *Frame template* gives you one to draw on.
15. **Effects:** *Colour filter* tints the scenery, the characters or both; *Weather* brings rain, snow, petals or embers.
    *Distortion* bends the picture or map in waves or tears it. All go on during dialogue until another such command ends
    them. *Background*, *Change map* and *Fade screen* can cover the screen as pixels, a wipe, a curtain or a box.
    **Colour cycling** makes water, lights and fire move: under Assets, give a picture or tileset a cycle and click its
    colours in order. **Animated tiles** do the same with whole pictures: choose *+ Animation* in a tileset, click its pictures
    in order, and paint maps with the first one. In dialogue, `{shake on}` and `{garble 30}` make letters tremble or come out wrong, until
    `{shake off}` and `{garble off}`. *Shake* moves the picture, the text or both. Combinations that the console cannot
    show are reported.
    *Flickering light*, *Flickering character*, *Blackout*, *Glitch* (torn lines, misplaced blocks, wrong colours) and
    *Slide apart* unsettle a scene. With `{cut}` in a line, somebody interrupts: the line breaks off there and the next
    command follows without a key. Fast flashing gets a warning, because it can trigger seizures; the other speeds start
    at most three flashes a second. That is a precaution, not a medical test of your game.
    **Colours**: under Assets, click a colour in the converted picture and choose another one. The file stays as it is.
    *Make a copy* uses the same file again, for example for a second passer-by in another coat; that costs hardly any room.
    **Shared palettes** let a whole cast or scene use the same colours: *Share them* makes one from a picture, *Add a picture*
    lets others join, and *Find them* looks for the colours that suit all of them. Replace a colour there, and it changes in
    every picture.
16. **Test setups** in Build and Test start the game at a chosen place with chosen variable values. *Keep as setup*
   stores the current moment while playing. **History** under the preview lists what ran and how it turned out.
17. **Backups** are made by themselves, when you open a project and while you work. Project Settings lists them with what has
    changed since; bring back one scene, map or character, or everything. They are in the project folder
    (`.reverie/backups`), so they do not help if the disk fails: copy the project elsewhere too.
18. **For other games:** *Save for other games* keeps a scene, a command with those after it, or a map object, with the
    pictures, characters and variables it needs. *Insert* puts it into any project and asks what should stand for them
    there. *Save as template* in Project Settings keeps a whole project for new ones to start from.
19. **Where is it used?** Variables, characters, pictures and audio list their places; click one to go there. Build and Test
    shows the fullest moments of the game and warns if the console could not draw them.
20. **Play** (F5) runs a quick preview; **Run in mGBA** (F9) builds the real ROM.

## Develop

`npm run check` builds the runtime and test runner, type-checks, and runs every test.
Read [ARCHITECTURE.md](ARCHITECTURE.md) first, then [AGENTS.md](AGENTS.md) for working rules.
Licence: MIT. The demo's art and text are original and under the same licence.
