/** Project data model. This is what is stored on disk; see PROJECT_FORMAT.md. */
export const PROJECT_VERSION = 22

export type Direction = 'down' | 'left' | 'right' | 'up'
export const DIRECTIONS: Direction[] = ['down', 'left', 'right', 'up']

/** Expressions are structured, never source text, so references survive renames. */
export type Expr = number | { var: string } | { op: ExprOp; args: Expr[] }
export type ExprOp =
  | 'add' | 'sub' | 'mul' | 'div' | 'mod' | 'neg' | 'not' | 'and' | 'or'
  | 'eq' | 'ne' | 'lt' | 'le' | 'gt' | 'ge' | 'rand'

/** `type` selects an entry in the command registry; other keys are its fields. */
export interface Command { id: string; type: string; [field: string]: unknown }

export interface ProjectMeta {
  format: 'reverie-project'; version: number
  id: string; name: string; romTitle: string; gameCode: string
  startScene: string
  /** `walking`: cell by cell, the same with diagonals, or freely by pixels. */
  player: { sheet: string | null; speed: number; walking: Walking }
  /** `sound`: for narration. */
  text: { framesPerChar: number; sound?: TextSound }
  theme: Theme
  ui: UiLayout
  /** Font asset; null is the built-in font. */
  font: string | null
  /** Shown when the game starts and after it ends. Null: the first scene starts at once. */
  title: TitleScreen | null
  settings: SettingsMenu
  /** Opened from the title screen. */
  gallery: Gallery | null
  reading: Reading
  /** Name of the language the project is written in. */
  language: string
  /** With several languages: ask when the game is started for the first time. */
  askLanguage: boolean
  /** Number of save slots. Fewer slots leave more room in each. */
  saves: { slots: number }
  /** Scene that runs when START is pressed while exploring. */
  menuScene: string | null
  palettes: SharedPalette[]
}
export interface Theme { box: string; text: string; shadow: string; border: string; outline: string; accent: string; selection: string }
export const DEFAULT_THEME: Theme = {
  box: '#181828', text: '#f0f0e8', shadow: '#383850', border: '#7878a0', outline: '#080810', accent: '#f8c860', selection: '#303058',
}

export type Side = 'left' | 'center' | 'right'
export const SIDES: Side[] = ['left', 'center', 'right']
export const FRAMES = ['double', 'single', 'rounded', 'none', 'picture'] as const
/** Positions and sizes in tiles of 8 pixels on a screen of 30 by 20; padding in pixels. */
export interface UiLayout {
  box: { x: number; y: number; width: number; height: number; padX: number; padY: number }
  frame: (typeof FRAMES)[number]; name: Side; menu: Side
  /** Asset for the frame 'picture'. */
  framePicture: string | null
}
export const DEFAULT_UI: UiLayout = { box: { x: 0, y: 14, width: 30, height: 6, padX: 10, padY: 6 }, frame: 'double', name: 'left', menu: 'right', framePicture: null }
export const BUTTONS = ['none', 'select', 'l', 'r'] as const
export type Button = (typeof BUTTONS)[number]
export const SKIPS = ['none', 'all', 'read'] as const
/** Comforts for the player while text is shown. */
export interface Reading {
  /** What holding B skips. `read` needs 2 KiB of save memory. */
  skip: (typeof SKIPS)[number]
  /** Turns advancing by itself on and off; it waits `autoDelay` frames, plus 2 for each character. */
  auto: Button; autoDelay: number
  /** Opens the last 64 lines. */
  history: Button
}
/** What games had before this could be chosen. */
export const OLD_READING: Reading = { skip: 'all', auto: 'none', autoDelay: 60, history: 'none' }
export interface TitleScreen {
  picture: string | null; music: string | null
  /** Empty when the picture already shows the name. */
  heading: string; headingSize: 1 | 2; headingY: number; menuY: number
  newGame: string; continueGame: string
  /** With several save slots: the word before each number, and the way back. */
  slot: string; back: string
  /** Shown when the game has several languages. */
  language: string
}
/** What players can set for themselves. An entry without a name is left out. */
export interface SettingsMenu {
  /** Offered on the title screen. The command `settingsMenu` opens it anywhere. */
  title: boolean
  label: string; textSpeed: string; slow: string; normal: string; fast: string; instant: string; music: string; sound: string; back: string
}
export const DEFAULT_SETTINGS: SettingsMenu = { title: false, label: 'Settings', textSpeed: 'Text speed', slow: 'Slow', normal: 'Normal', fast: 'Fast', instant: 'Instant', music: 'Music', sound: 'Sound', back: 'Back' }
/** Pictures (asset ids) the player can look at again once the game has shown them. */
export interface Gallery { label: string; locked: string; pictures: string[] }
export const newGallery = (): Gallery => ({ label: 'Gallery', locked: 'Not seen yet', pictures: [] })
/** Lines the menu of the title screen can have. */
export const titleRows = (p: Project): number => 2 + (p.meta.gallery?.pictures.length ? 1 : 0) + (p.meta.settings.title ? 1 : 0) + (p.languages.length ? 1 : 0)
export const newTitle = (heading: string): TitleScreen => ({ picture: null, music: null, heading, headingSize: 2, headingY: 3, menuY: 13, newGame: 'New game', continueGame: 'Continue', slot: 'Save', back: 'Back', language: 'Language' })

export interface Variable { id: string; name: string; kind: 'flag' | 'number' | 'enum'; initial: number; values?: string[]; note?: string
  /** Shared by all save slots and kept when the game restarts. */
  persistent?: boolean }
/** A character sprite on top of the expression's picture, `x`, `y` pixels from its top left corner. `blinks`: shows `others` for a
 *  moment now and then; `talks`: while letters of this character appear. An empty `asset` shows nothing at rest. */
export interface ExpressionLayer { asset: string; x: number; y: number; moves: 'no' | 'blinks' | 'talks'; others: string[] }
export interface Expression { id: string; name: string; asset: string; layers?: ExpressionLayer[] }
/** Heard while text appears. `volume`, `pitch` and `vary`, how much the pitch changes up or down, are percentages. `every`:
 *  letters from one sound to the next. */
export interface TextSound { sound: string; volume: number; pitch: number; every: number; vary: number }
export const DEFAULT_TEXT_SOUND = { volume: 60, pitch: 100, every: 2, vary: 4 }
export interface Character { id: string; name: string; displayName: string; color: string; expressions: Expression[]; textSound?: TextSound }
export interface Scene { id: string; name: string; commands: Command[] }

export type LayerName = 'ground' | 'detail' | 'foreground'
export const LAYERS: LayerName[] = ['ground', 'detail', 'foreground']
/** `beside`: again and again while the state is active, without stopping the story or the player. */
export type Trigger = 'action' | 'enter' | 'leave' | 'auto' | 'none' | 'beside'
export const TRIGGERS: Trigger[] = ['action', 'enter', 'leave', 'auto', 'none', 'beside']

export type Walking = 'grid' | 'diagonal' | 'free'
export const WALKING: Walking[] = ['grid', 'diagonal', 'free']

export interface ObjectPage {
  id: string; condition: Expr | null; sheet: string | null; direction: Direction; trigger: Trigger
  solid: boolean; facePlayer: boolean; movement: 'still' | 'wander' | 'path'; path?: ObjectPath; speed: number; commands: Command[]
}
/** `circle`: from the last point to the first again; `back`: there and back; `once`: stays at the last point. */
export interface ObjectPath { mode: 'circle' | 'back' | 'once'; points: PathPoint[] }
/** Cells from the place of the object. The figure waits `wait` frames and looks in direction `face`, if there is one. */
export interface PathPoint { x: number; y: number; wait?: number; face?: Direction }
export interface MapObject { id: string; name: string; x: number; y: number; width: number; height: number; pages: ObjectPage[] }
export interface PatchCell { layer: LayerName | 'collision'; x: number; y: number; tile: number }
export interface MapPatch { id: string; name: string; condition: Expr; cells: PatchCell[] }
/** Layer cells index 16x16 blocks of the tileset image, left-to-right; -1 = empty. */
export interface GameMap {
  id: string; name: string; tileset: string; width: number; height: number
  layers: Record<LayerName, number[][]>; collision: number[][]
  objects: MapObject[]; patches: MapPatch[]; onEnter: Command[]
}

interface AssetBase { id: string; name: string; file: string }
/** Colours (#rrggbb) of the image that take each other's places, in this order, a step every `frames` frames. */
export interface ColorCycle { colors: string[]; frames: number }
/** `from`, as the GBA shows it, becomes `to`. In tilesets `from` is a colour of the image. */
export interface ColorChange { from: string; to: string }
/** Colours that several pictures have in common: they can use only these. Pictures are matched with `colors`, and `recolor`
 *  then replaces some of them, so that a new colour does not change which parts of a picture get it. */
export interface SharedPalette { id: string; name: string; colors: string[]; recolor?: ColorChange[] }
export interface PictureAsset extends AssetBase { kind: 'picture'; dither: boolean; colors: number; cycles?: ColorCycle[]; recolor?: ColorChange[]; palette?: string }
export interface SpriteAsset extends AssetBase { kind: 'sprite'; dither: boolean; recolor?: ColorChange[]; palette?: string }
export interface SheetAsset extends AssetBase { kind: 'sheet'; frameWidth: number; frameHeight: number; /** Pixels walked before the next picture; 8 gives one step per cell. */ stride: number; recolor?: ColorChange[]; palette?: string }
/** Blocks that run through several pictures: numbers of 16×16 blocks (the top left one if it covers more), each shown for
 *  `frames` frames. Maps are painted with the first. */
export interface TileAnimation { blocks: number[]; frames: number; width: number; height: number }
export interface TilesetAsset extends AssetBase { kind: 'tileset'; cycles?: ColorCycle[]; animations?: TileAnimation[]; recolor?: ColorChange[]; palette?: string }
/** A picture with characters in a grid, or a BDF file, which needs none of the options but lineGap. */
export interface FontAsset extends AssetBase {
  kind: 'font'; cellWidth: number; cellHeight: number
  /** In the order of the picture; line breaks are ignored. */
  characters: string
  /** Each character as wide as it is drawn, plus `spacing`. Otherwise as wide as its cell. */
  proportional: boolean; spacing: number; spaceWidth: number
  /** Free rows between lines. */
  lineGap: number
}
/** 24×24 pixels, see frame.ts. */
export interface FrameAsset extends AssetBase { kind: 'frame' }
/** MOD, XM, S3M, IT, WAV or a song file (songfile.ts). Volumes are percentages. */
export interface MusicAsset extends AssetBase { kind: 'music'; loop: boolean; volume: number }
/** WAV. `blend`: milliseconds in which its end goes over into its beginning when it is a background sound. */
export interface SoundAsset extends AssetBase { kind: 'sound'; volume: number; blend?: number }
export type Asset = PictureAsset | SpriteAsset | SheetAsset | TilesetAsset | FontAsset | FrameAsset | MusicAsset | SoundAsset
export type AssetKind = Asset['kind']

/** A prepared start for trying the game. Not part of the exported game. */
export interface TestSetup {
  id: string; name: string
  place: { kind: 'start' } | { kind: 'scene'; id: string } | { kind: 'map'; id: string; x: number; y: number }
  values: Record<string, number>
  /** Start without the preview's saved games. */
  emptySaves: boolean
}

/** A translation. Keys: see collectTexts(). `source` is the text it was made from. */
export interface Language { id: string; name: string; texts: Record<string, { source: string; text: string }> }

export interface Project {
  meta: ProjectMeta; variables: Variable[]; characters: Character[]; scenes: Scene[]; maps: GameMap[]; assets: Asset[]; tests: TestSetup[]; languages: Language[]
  /** Story graph positions of boxes the author has moved, by `scene/<id>` or `map/<id>`. */
  graph: Record<string, [number, number]>
}

let counter = 0
export function newId(): string {
  const r = globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36).padStart(7, '0')
  return `c${r}${(counter++ % 1296).toString(36).padStart(2, '0')}`
}

/** Readable stable id: derived from the first name, then never changed. */
export function slug(name: string, taken: Iterable<string>): string {
  const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'item'
  const set = new Set(taken)
  let id = base
  for (let n = 2; set.has(id); n++) id = `${base}_${n}`
  return id
}

export function emptyPage(): ObjectPage {
  return { id: newId(), condition: null, sheet: null, direction: 'down', trigger: 'action', solid: true, facePlayer: true, movement: 'still', speed: 1, commands: [] }
}

export function emptyMap(id: string, name: string, tileset: string, width = 15, height = 10): GameMap {
  const grid = (v: number) => Array.from({ length: height }, () => Array<number>(width).fill(v))
  return { id, name, tileset, width, height, layers: { ground: grid(-1), detail: grid(-1), foreground: grid(-1) }, collision: grid(0), objects: [], patches: [], onEnter: [] }
}

export function emptyProject(name: string): Project {
  return {
    meta: {
      format: 'reverie-project', version: PROJECT_VERSION, id: slug(name, []), name,
      romTitle: name.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 12), gameCode: 'BRVE',
      startScene: 'opening', player: { sheet: null, speed: 2, walking: 'grid' }, text: { framesPerChar: 2 }, theme: { ...DEFAULT_THEME }, ui: structuredClone(DEFAULT_UI), font: null, title: null, palettes: [], settings: { ...DEFAULT_SETTINGS }, gallery: null, reading: { skip: 'all', auto: 'select', autoDelay: 60, history: 'l' }, language: 'English', askLanguage: true,
      saves: { slots: 3 }, menuScene: null,
    },
    variables: [], characters: [], maps: [], assets: [], tests: [], languages: [], graph: {},
    scenes: [{ id: 'opening', name: 'Opening', commands: [{ id: newId(), type: 'narration', text: 'Once upon a time...' }] }],
  }
}
