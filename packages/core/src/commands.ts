/** Command registry. A command is defined once, here: its form fields drive the
 *  editor and reference checking, and `compile` lowers it to IR. Adding a command
 *  that uses existing opcodes needs no change to the editor or the compiler. */
import { DIRECTIONS, LAYERS, type LayerName, type Command, type Direction, type Expr, type Gallery, type SettingsMenu, type TitleScreen } from './model.ts'
import type { Label, OpName } from './ir.ts'
import { hex15 } from './image.ts'
import { menuSize } from './text.ts'

export type FieldKind =
  | 'text' | 'longtext' | 'number' | 'bool' | 'enum' | 'character' | 'expression' | 'picture' | 'scene' | 'map'
  | 'variable' | 'expr' | 'condition' | 'color' | 'object' | 'tile' | 'music' | 'sound' | 'commands' | 'options' | 'cases' | 'branches'
export interface Field {
  key: string; label: string; kind: FieldKind; default: unknown
  options?: readonly string[]; min?: number; max?: number; optional?: boolean
  /** The command changes this variable without reading it. */
  writes?: boolean
  /** Names a map or scene without leading there. */
  passive?: boolean
  /** Text the player sees, so it can be translated. */
  shown?: boolean
  /** Hide the field unless this returns true. */
  when?: (c: Command) => boolean
}

/** Text with the key of its translations (languages.ts); without one it is the same in every language. */
export interface Line { text: unknown; key?: string; suffix?: string; /** Follows the suffix, with its own translation. */ and?: Line }

/** What `compile` may use. Implemented by the compiler. */
export interface Emitter {
  op(name: OpName, ...args: (number | Label)[]): void
  label(): Label
  place(l: Label): void
  expr(e: Expr): void
  block(commands: unknown): void
  /** Runs `body` with `l` as the target of Break. */
  loop(l: Label, body: () => void): void
  breakTarget(): Label | undefined
  hiddenVar(name: string): number
  saveSlot(n: unknown): number
  counter(): number
  ref(kind: 'character' | 'scene' | 'map' | 'variable' | 'picture' | 'music' | 'sound' | 'background', id: unknown): number
  expression(character: unknown, expression: unknown): number
  /** Names of all languages, the original first. */
  languages: string[]
  /** Calls a scene; an event beside the story gets a copy of it, so that the two never share counters. */
  call(scene: unknown): void
  /** In an event that runs beside the story. */
  beside: boolean
  /** In an event of a map, not in a scene. */
  onMap: boolean
  /** Some picture or tileset has cycling colours. */
  hasCycles: boolean
  /** Of the game's font, in pixels. */
  lineHeight: number
  dialogue(line: Line, append: boolean): number
  line(line: Line): number
  /** Large centred text. */
  caption(line: Line, y: number, size: number): void
  /** Checks that a menu fits, by default next to the dialogue box. */
  menu(options: Line[], y?: number): void
  /** Tiles the widest of these options needs as a menu, in any language. */
  menuWidth(options: Line[]): number
  settings: SettingsMenu
  /** `run`: its commands are about to be run by the story. */
  object(id: unknown, run?: boolean): number
  /** Declares or jumps to a named place in the same script. */
  mark(name: unknown): void
  jump(name: unknown): void
  /** Changes a map cell; `map` empty means the map this script belongs to. */
  cell(map: unknown, x: number, y: number, layer: LayerName | 'collision', value: number): void
  spawnCheck(map: unknown, x: number, y: number): void
  error(message: string): void
  warn(message: string): void
}

export interface CommandDef {
  type: string; label: string; group: 'Dialogue' | 'Scene' | 'Logic' | 'Exploration' | 'Audio' | 'Saving' | 'Comment'
  fields: Field[]
  /** Shown below the fields. */
  hint?: string
  /** One-line description for the event list. */
  summary(c: any): string
  compile(c: any, e: Emitter): void
}

const NONE = 0xffff
const f = (key: string, label: string, kind: FieldKind, def: unknown, extra: Partial<Field> = {}): Field => ({ key, label, kind, default: def, ...extra })
/** Ways to cover the screen and show it again; the order of FADE_* in rv_format.h. */
const STYLES = ['plain', 'pixels', 'wipe', 'curtain', 'box'] as const
const SIDES_OF = ['left', 'center', 'right'], panOf = (s: unknown) => ({ left: 16, center: 64, right: 112 })[s as string] ?? 64
const styleOf = (s: unknown) => Math.max(0, STYLES.indexOf(s as (typeof STYLES)[number])) << 4
const TRANSITIONS = ['cut', 'fade', 'fade white', 'pixels', 'wipe', 'curtain', 'box'] as const
const transition = () => f('transition', 'Transition', 'enum', 'fade', { options: TRANSITIONS })
/** Runs `change` while the screen is covered; `wait` lets the new picture load. */
function covered(e: Emitter, how: unknown, n: number, wait: number, change: () => void): void {
  if (how === 'cut') { change(); return }
  const look = styleOf(how) | (how === 'fade white' ? 1 : 0), k = look > 1 ? n * 2 : n // shapes need longer to be seen
  e.op('HIDE_BOX'); e.op('FADE', 0, look, k); change(); e.op('WAIT', wait); e.op('FADE', 1, look, k)
}
/** What a filter does: grey and inverted in 16ths, and the colour everything is seen through. */
const LOOKS: Record<string, { grey?: number; invert?: number; color?: string }> = { none: {}, colour: {}, 'black and white': { grey: 16 }, sepia: { grey: 16, color: '#ffd8a0' }, night: { color: '#5870d0' }, inverted: { invert: 16 }, silhouette: { color: '#000000' } }
const WEATHERS = ['none', 'rain', 'snow', 'petals', 'embers'] as const, AMOUNTS: Record<string, number> = { light: 14, medium: 28, heavy: 48 }

const WAVES = ['none', 'waves', 'torn'] as const, WAVE_SIZES = ['small', 'medium', 'large'] as const, SPEEDS = ['slow', 'medium', 'fast'] as const
/** Pixels the picture or map continues beyond the edges of the screen; `room` in effects.c. */
const ROOM = { scene: 8, map: 4 }
const CYCLE_SPEEDS: Record<string, number> = { normal: 16, slow: 8, fast: 32, stopped: 0 }, SHAKEN = ['picture', 'text', 'everything'] as const
const LIT = ['everything', 'scenery', 'characters'] as const, litOf = (v: unknown) => v === 'scenery' ? 1 : v === 'characters' ? 2 : 3
const FLICKERS = ['none', 'failing light', 'pulsing'] as const, GLITCHES = ['none', 'mixed', 'torn lines', 'wrong blocks', 'wrong colours'] as const, GLITCH_BITS = [0, 7, 1, 2, 4], STRENGTHS = ['light', 'medium', 'heavy'] as const
const SAFE = 'At most three times a second with slow and medium; fast flashes more often, which can be harmful to people with photosensitive epilepsy.'
const tooFast = (e: Emitter, what: string) => e.warn(`${what} at this pace can flash more than three times a second, which can trigger seizures in people with photosensitive epilepsy. Use medium or slow, or warn players at the start of the game`)
const pace = (when: (c: any) => boolean) => f('pace', 'Pace', 'enum', 'medium', { options: SPEEDS, when }), paceOf = (v: unknown) => Math.max(0, SPEEDS.indexOf(v as (typeof SPEEDS)[number]))
const ends = (def: number, when: (c: any) => boolean) => f('frames', 'Ends after (frames, 0 = goes on)', 'number', def, { min: 0, max: 3600, when })
const lasting = (c: any) => c.frames ? ` (${c.frames})` : ', goes on'

const frames = (def: number, label = 'Duration (frames)') => f('frames', label, 'number', def, { min: 0, max: 3600 })
const dirIndex = (d: Direction) => Math.max(0, DIRECTIONS.indexOf(d))

export const POSITIONS = { 'far left': 40, left: 64, center: 120, right: 176, 'far right': 200, custom: -1 } as const
const posX = (c: any) => (c.position === 'custom' ? c.x : POSITIONS[c.position as keyof typeof POSITIONS] ?? 120)
const position = [
  f('position', 'Position', 'enum', 'center', { options: Object.keys(POSITIONS) }),
  f('x', 'X (centre)', 'number', 120, { min: -64, max: 304, when: (c) => c.position === 'custom' }),
  f('y', 'Y (feet)', 'number', 160, { min: 0, max: 224 }),
]

export function exprText(e: Expr | null | undefined): string {
  if (e === null || e === undefined) return 'always'
  if (typeof e === 'number') return String(e)
  if ('var' in e) return e.var || '?'
  const sym: Record<string, string> = { add: '+', sub: '-', mul: '*', div: '/', mod: '%', and: 'and', or: 'or', eq: '=', ne: '≠', lt: '<', le: '≤', gt: '>', ge: '≥' }
  if (e.op === 'not') return `not (${exprText(e.args[0])})`
  if (e.op === 'neg') return `-${exprText(e.args[0])}`
  if (e.op === 'rand') return `random 0..${typeof e.args[0] === 'number' ? e.args[0] - 1 : exprText(e.args[0]) + '-1'}`
  const nested = (x: Expr) => (typeof x === 'object' && 'op' in x && (e.op === 'and' || e.op === 'or') && (x.op === 'and' || x.op === 'or') ? `(${exprText(x)})` : exprText(x))
  return e.args.map(nested).join(` ${sym[e.op]} `)
}
const quote = (t: string) => `“${(t ?? '').replace(/\n/g, ' ↵ ')}”`

function say(c: any, e: Emitter, speaker: number) {
  e.op('SAY', speaker, e.dialogue({ text: c.text, key: c.id }, !!c.append), (c.append ? 1 : 0) | (c.noWait ? 2 : 0))
}
const sayFlags = [
  f('append', 'Continue previous text', 'bool', false),
  f('noWait', 'Do not wait for A', 'bool', false),
]

const slot = f('slot', 'Slot', 'number', 1, { min: 1, max: 6 })

function languageMenu(e: Emitter, y?: number) {
  const names = e.languages.map((text) => ({ text }))
  e.menu(names, y); e.op('CHOICE_BEGIN'); if (y !== undefined) e.op('MENU_AT', y, 1)
  names.forEach((n, i) => e.op('CHOICE_ADD', e.line(n), i))
  e.op('CHOICE_SHOW', 0, 0); e.op('LANGUAGE')
}

/** Each entry shows its value and changes with A, LEFT and RIGHT. */
function settingsMenu(e: Emitter, at?: number) {
  const s = e.settings, text = (k: keyof SettingsMenu): Line => ({ text: s[k], key: `settings/${k}` }), v = e.hiddenVar('setting'), top = e.label(), done = e.label()
  const volume = (k: 'music' | 'sound') => [0, 25, 50, 75, 100].map((n) => ({ ...text(k), suffix: `: ${n}%` }))
  const rows = [[...(['slow', 'normal', 'fast', 'instant'] as const).map((k) => ({ ...text('textSpeed'), suffix: ': ', and: text(k) }))], volume('music'), volume('sound')].map((values, pref) => ({ values, pref })).filter((r) => String(r.values[0]!.text).trim())
  if (!rows.length) { e.warn('The settings menu is empty. Name its entries in Interface'); return }
  const h = menuSize(0, rows.length + 1, e.lineHeight).height, y = at === undefined ? Math.max(0, (20 - h) >> 1) : Math.max(0, Math.min(at, 20 - h)), all = rows.flatMap((r) => r.values)
  e.menu([...rows.map((r) => r.values[0]!), text('back')], y)
  e.op('PUSH', rows[0]!.pref); e.op('STORE', v); e.place(top)
  e.op('CHOICE_BEGIN'); e.op('MENU_AT', y, 1); e.op('LOAD', v); e.op('MENU_TURN', 3, e.menuWidth([...all, text('back')]))
  for (const r of rows) r.values.forEach((l, i) => { const no = e.label(); e.op('PREF', r.pref); e.op('PUSH', i); e.op('EQ'); e.op('JZ', no); e.op('CHOICE_ADD', e.line(l), r.pref); e.place(no) })
  e.op('CHOICE_ADD', e.line(text('back')), 3); e.op('CHOICE_SHOW', 0, 3); e.op('STORE', v)
  e.op('LOAD', v); e.op('PUSH', 3); e.op('NE'); e.op('JZ', done)
  for (const r of rows) for (const left of [0, 128]) {
    const no = e.label(), n = r.values.length
    e.op('LOAD', v); e.op('PUSH', r.pref + left); e.op('EQ'); e.op('JZ', no)
    e.op('PREF', r.pref); e.op('PUSH', left ? n - 1 : 1); e.op('ADD'); e.op('PUSH', n); e.op('MOD'); e.op('SET_PREF', r.pref)
    e.op('PUSH', r.pref); e.op('STORE', v); e.op('JMP', top); e.place(no)
  }
  e.place(done)
}

/** One picture at a time: LEFT and RIGHT turn the pages, B goes back. */
function gallery(e: Emitter, g: Gallery) {
  const v = e.hiddenVar('gallery'), key = e.hiddenVar('title'), n = g.pictures.length, top = e.label(), show = e.label(), out = e.label(), on = e.label()
  e.op('PUSH', 0); e.op('STORE', v); e.place(top); e.op('FADE', 0, 0, 8); e.op('HIDE_BOX')
  g.pictures.forEach((id, i) => {
    const next = e.label(), locked = e.label()
    e.op('LOAD', v); e.op('PUSH', i); e.op('EQ'); e.op('JZ', next); e.op('SEEN', i); e.op('JZ', locked)
    e.op('PICTURE', e.ref('picture', id)); e.op('JMP', show)
    e.place(locked); e.op('PICTURE', NONE); e.caption({ text: g.locked, key: 'gallery/locked', suffix: ` ${i + 1}/${n}` }, 9, 1); e.op('JMP', show); e.place(next)
  })
  e.place(show); e.op('WAIT', 2); e.op('FADE', 1, 0, 8); e.op('BROWSE'); e.op('STORE', key)
  e.op('LOAD', key); e.op('JZ', out)
  e.op('LOAD', key); e.op('PUSH', 1); e.op('EQ'); e.op('JZ', on); e.op('LOAD', v); e.op('PUSH', n - 1); e.op('ADD'); e.op('PUSH', n); e.op('MOD'); e.op('STORE', v); e.op('JMP', top)
  e.place(on); e.op('LOAD', v); e.op('PUSH', 1); e.op('ADD'); e.op('PUSH', n); e.op('MOD'); e.op('STORE', v); e.op('JMP', top)
  e.place(out); e.op('FADE', 0, 0, 8)
}

const DEFS: CommandDef[] = [
  { type: 'say', label: 'Dialogue', group: 'Dialogue',
    fields: [f('speaker', 'Speaker', 'character', ''), f('expression', 'Expression', 'expression', '', { optional: true }), f('text', 'Text', 'longtext', '', { shown: true }), ...sayFlags],
    summary: (c) => `${c.speaker || '?'}${c.expression ? ` (${c.expression})` : ''}: ${quote(c.text)}`,
    compile(c, e) {
      const who = e.ref('character', c.speaker)
      if (c.expression) e.op('EXPRESSION', who, e.expression(c.speaker, c.expression))
      say(c, e, who)
    } },
  { type: 'narration', label: 'Narration', group: 'Dialogue',
    fields: [f('text', 'Text', 'longtext', '', { shown: true }), ...sayFlags],
    summary: (c) => quote(c.text), compile: (c, e) => say(c, e, NONE) },
  { type: 'choice', label: 'Choice', group: 'Dialogue',
    fields: [
      f('options', 'Options', 'options', []),
      f('timeout', 'Time limit (frames, 0 = none)', 'number', 0, { min: 0, max: 3600 }),
      f('fallback', 'Option when time runs out (1 = first)', 'number', 1, { min: 1, max: 6, when: (c) => Number(c.timeout) > 0 }),
    ],
    summary: (c) => `Choice${c.timeout ? ` (${c.timeout} frames)` : ''}`,
    compile(c, e) {
      const opts = (c.options ?? []) as { text: string; condition?: Expr | null; commands: Command[] }[]
      if (!opts.length) { e.error('Choice has no options'); return }
      if (opts.length > 6) e.error('A choice can show at most 6 options')
      if (opts.every((o) => o.condition)) e.warn('Every option is conditional; if none applies the choice is skipped')
      e.menu(opts.map((o, i) => ({ text: o.text, key: `${c.id}/${i}` })))
      e.op('CHOICE_BEGIN')
      opts.forEach((o, i) => {
        const skip = e.label()
        if (o.condition !== null && o.condition !== undefined) { e.expr(o.condition); e.op('JZ', skip) }
        e.op('CHOICE_ADD', e.line({ text: o.text, key: `${c.id}/${i}` }), i)
        e.place(skip)
      })
      const fallback = c.timeout ? Math.min(Number(c.fallback) || 1, opts.length) - 1 : 255
      e.op('CHOICE_SHOW', c.timeout || 0, fallback)
      const t = e.hiddenVar('choice'), end = e.label()
      e.op('STORE', t)
      opts.forEach((o, i) => {
        const next = e.label()
        e.op('LOAD', t); e.op('PUSH', i); e.op('EQ'); e.op('JZ', next)
        e.block(o.commands); e.op('JMP', end); e.place(next)
      })
      e.place(end)
    } },
  { type: 'textSpeed', label: 'Text speed', group: 'Dialogue',
    fields: [f('speed', 'Frames per character (0 = instant)', 'number', 2, { min: 0, max: 60 })],
    summary: (c) => `Text speed ${c.speed}`, compile: (c, e) => e.op('TEXT_SPEED', c.speed) },
  { type: 'hideBox', label: 'Hide dialogue box', group: 'Dialogue', fields: [], summary: () => 'Hide dialogue box', compile: (_, e) => e.op('HIDE_BOX') },

  { type: 'background', label: 'Background', group: 'Scene',
    fields: [f('picture', 'Picture (none = black)', 'picture', '', { optional: true }), transition(), f('keepCharacters', 'Keep characters', 'bool', false)],
    summary: (c) => `Background ${c.picture || 'black'} (${c.transition})`,
    compile(c, e) {
      const pic = c.picture ? e.ref('picture', c.picture) : NONE
      if (c.picture) e.op('PREPARE', pic, c.transition === 'cut' ? 1 : 0) // characters go in the same frame, and a fade is time to load
      covered(e, c.transition, 16, 2, () => {
        if (!c.keepCharacters) e.op('HIDE', NONE)
        e.op('PICTURE', pic)
      })
    } },
  { type: 'caption', label: 'Large text', group: 'Scene',
    fields: [f('text', 'Text', 'text', '', { shown: true }), f('size', 'Size', 'enum', 'large', { options: ['normal', 'large'] }), f('y', 'Height (0 = top, 8 pixels each)', 'number', 8, { min: 0, max: 18 })],
    summary: (c) => quote(c.text), compile: (c, e) => e.caption({ text: c.text, key: c.id }, c.y, c.size === 'normal' ? 1 : 2) },
  { type: 'showCharacter', label: 'Show character', group: 'Scene',
    fields: [f('character', 'Character', 'character', ''), f('expression', 'Expression', 'expression', ''), ...position,
      f('layer', 'Layer (0 = front)', 'number', 1, { min: 0, max: 3 }),
      f('entrance', 'Entrance', 'enum', 'none', { options: ['none', 'from left', 'from right'] }), frames(24)],
    summary: (c) => `Show ${c.character || '?'} ${c.expression} at ${c.position}`,
    compile(c, e) {
      const n = c.entrance === 'none' ? 0 : c.frames
      e.op('SHOW', e.ref('character', c.character), e.expression(c.character, c.expression), posX(c), c.y, c.layer, n, c.entrance === 'from left' ? -80 : c.entrance === 'from right' ? 80 : 0)
    } },
  { type: 'hideCharacter', label: 'Hide character', group: 'Scene',
    fields: [f('character', 'Character (none = all)', 'character', '', { optional: true })],
    summary: (c) => `Hide ${c.character || 'all characters'}`, compile: (c, e) => e.op('HIDE', c.character ? e.ref('character', c.character) : NONE) },
  { type: 'expression', label: 'Change expression', group: 'Scene',
    fields: [f('character', 'Character', 'character', ''), f('expression', 'Expression', 'expression', '')],
    summary: (c) => `${c.character || '?'} looks ${c.expression}`,
    compile: (c, e) => e.op('EXPRESSION', e.ref('character', c.character), e.expression(c.character, c.expression)) },
  { type: 'characterFlicker', label: 'Flickering character', group: 'Scene', hint: `Lasts until it ends, or the character is shown again or hidden. ${SAFE}`,
    fields: [f('character', 'Character (none = all)', 'character', '', { optional: true }), f('how', 'Flickers', 'enum', 'in and out', { options: ['in and out', 'between expressions', 'no more'] }),
      f('expression', 'Other expression', 'expression', '', { when: (c) => c.how === 'between expressions' }), pace((c) => c.how !== 'no more'), ends(60, (c) => c.how !== 'no more')],
    summary: (c) => `${c.character || 'All characters'} ${c.how === 'no more' ? 'steady again' : c.how === 'between expressions' ? `flickering to ${c.expression || '?'}, ${c.pace}${lasting(c)}` : `flickering in and out, ${c.pace}${lasting(c)}`}`,
    compile(c, e) {
      const who = c.character ? e.ref('character', c.character) : NONE, off = c.how === 'no more'
      if (c.how === 'between expressions' && !c.character) { e.error('Choose the character whose expression flickers'); return }
      if (!off && c.pace === 'fast') tooFast(e, 'A flickering character')
      e.op('BLINK', who, c.how === 'between expressions' ? e.expression(c.character, c.expression) : NONE, off ? 255 : paceOf(c.pace), off ? 0 : c.frames)
    } },
  { type: 'characterLayer', label: 'Change layer', group: 'Scene',
    fields: [f('character', 'Character', 'character', ''), f('layer', 'Layer (0 = front)', 'number', 0, { min: 0, max: 3 })],
    summary: (c) => `${c.character || '?'} to layer ${c.layer}`, compile: (c, e) => e.op('LAYER', e.ref('character', c.character), c.layer) },
  { type: 'moveCharacter', label: 'Move character', group: 'Scene',
    fields: [f('character', 'Character', 'character', ''), ...position, frames(30), f('wait', 'Wait until done', 'bool', true)],
    summary: (c) => `Move ${c.character || '?'} to ${c.position}`,
    compile: (c, e) => e.op('MOVE', e.ref('character', c.character), posX(c), c.y, c.frames, c.wait ? 1 : 0) },
  { type: 'fade', label: 'Fade screen', group: 'Scene',
    fields: [f('direction', 'Direction', 'enum', 'out', { options: ['out', 'in'] }), f('color', 'Colour', 'enum', 'black', { options: ['black', 'white'] }), f('style', 'Style', 'enum', 'plain', { options: STYLES }), frames(30)],
    summary: (c) => `Fade ${c.direction} (${c.color}, ${c.style && c.style !== 'plain' ? `${c.style}, ` : ''}${c.frames})`,
    compile: (c, e) => e.op('FADE', c.direction === 'in' ? 1 : 0, (c.color === 'white' ? 1 : 0) | styleOf(c.style), c.frames) },
  { type: 'flash', label: 'Flash', group: 'Scene', fields: [frames(12)], summary: (c) => `Flash (${c.frames})`, compile: (c, e) => e.op('FLASH', c.frames) },
  { type: 'shake', label: 'Shake', group: 'Scene',
    fields: [f('strength', 'Strength (pixels)', 'number', 2, { min: 1, max: 8 }), f('target', 'Shakes', 'enum', 'picture', { options: SHAKEN }), frames(20)],
    summary: (c) => `Shake ${c.target && c.target !== 'picture' ? `${c.target} ` : ''}${c.strength}px (${c.frames})`, compile: (c, e) => e.op('SHAKE', c.strength | Math.max(0, SHAKEN.indexOf(c.target)) << 4, c.frames) },
  { type: 'waves', label: 'Distortion', group: 'Scene', hint: 'Bends the picture or map line by line, and goes on until it is set to none. Characters and text stay straight.',
    fields: [f('kind', 'Distortion', 'enum', 'waves', { options: WAVES }), f('strength', 'Strength (pixels)', 'number', 3, { min: 1, max: 8, when: (c) => c.kind !== 'none' }),
      f('size', 'Size of the waves', 'enum', 'medium', { options: WAVE_SIZES, when: (c) => c.kind !== 'none' }), f('speed', 'Speed', 'enum', 'medium', { options: SPEEDS, when: (c) => c.kind !== 'none' }), frames(30, 'Comes or goes over (frames)')],
    summary: (c) => c.kind === 'none' ? `Distortion ends (${c.frames})` : `${c.kind === 'torn' ? 'Torn picture' : 'Waves'} ${c.strength}px, ${c.size}, ${c.speed} (${c.frames})`,
    compile(c, e) {
      const on = c.kind !== 'none'
      if (on && e.onMap && c.strength > ROOM.map) e.warn(`On a map only ${ROOM.map} pixels are possible, because the console keeps no more of the map beside the screen. The distortion will have ${ROOM.map}`)
      e.op('WAVE', Math.max(0, WAVES.indexOf(c.kind)), on ? c.strength : 0, Math.max(0, WAVE_SIZES.indexOf(c.size)), Math.max(0, SPEEDS.indexOf(c.speed)), c.frames)
    } },
  { type: 'flicker', label: 'Flickering light', group: 'Scene', hint: `Text stays as it is. ${SAFE}`,
    fields: [f('kind', 'Light', 'enum', 'failing light', { options: FLICKERS }), f('strength', 'Darkness (%)', 'number', 60, { min: 5, max: 100, when: (c) => c.kind !== 'none' }), pace((c) => c.kind !== 'none'),
      f('target', 'Applies to', 'enum', 'everything', { options: LIT, when: (c) => c.kind !== 'none' }), ends(0, (c) => c.kind !== 'none')],
    summary: (c) => c.kind === 'none' ? 'Light steady again' : `${c.kind === 'pulsing' ? 'Pulsing' : 'Failing'} light ${c.strength}%, ${c.pace}, on ${c.target}${lasting(c)}`,
    compile(c, e) {
      if (c.kind === 'failing light' && c.pace === 'fast') tooFast(e, 'A failing light')
      e.op('FLICKER', litOf(c.target), Math.max(0, FLICKERS.indexOf(c.kind)), Math.max(1, Math.round(c.strength * 16 / 100)), paceOf(c.pace), c.kind === 'none' ? 0 : c.frames)
    } },
  { type: 'blackout', label: 'Blackout', group: 'Scene', hint: 'Dark at once, without a fade. Text stays readable, and pictures, maps and characters can change unseen.',
    fields: [f('light', 'Light', 'enum', 'goes out', { options: ['goes out', 'comes back'] }), f('target', 'Goes dark', 'enum', 'everything', { options: LIT, when: (c) => c.light !== 'comes back' }),
      f('frames', 'For (frames, 0 = until it comes back)', 'number', 0, { min: 0, max: 3600, when: (c) => c.light !== 'comes back' }), f('wait', 'Wait until it is back', 'bool', true, { when: (c) => c.light !== 'comes back' && Number(c.frames) > 0 })],
    summary: (c) => c.light === 'comes back' ? 'The light comes back' : `Blackout${c.target === 'everything' ? '' : ` of ${c.target}`}${c.frames ? ` (${c.frames})` : ', until the light comes back'}`,
    compile(c, e) { if (c.light === 'comes back') { e.op('BLACKOUT', 0, 0); return } e.op('BLACKOUT', litOf(c.target), c.frames); if (c.frames && c.wait) e.op('WAIT', c.frames) } },
  { type: 'glitch', label: 'Glitch', group: 'Scene', hint: `Short bursts of a broken picture. Text stays readable; {garble 30} breaks that too. ${SAFE}`,
    fields: [f('kind', 'Glitch', 'enum', 'mixed', { options: GLITCHES }), f('strength', 'Strength', 'enum', 'medium', { options: STRENGTHS, when: (c) => c.kind !== 'none' && c.kind !== 'wrong colours' }), pace((c) => c.kind !== 'none'), ends(30, (c) => c.kind !== 'none')],
    summary: (c) => c.kind === 'none' ? 'Glitches end' : `Glitch: ${c.kind}${c.kind === 'wrong colours' ? '' : `, ${c.strength}`}, ${c.pace}${lasting(c)}`,
    compile(c, e) {
      const bits = GLITCH_BITS[GLITCHES.indexOf(c.kind)] ?? 0
      if (bits & 4 && c.pace === 'fast') tooFast(e, 'A glitch with wrong colours')
      e.op('GLITCH', bits, Math.max(0, STRENGTHS.indexOf(c.strength)) + 1, paceOf(c.pace), bits ? c.frames : 0)
    } },
  { type: 'slide', label: 'Slide apart', group: 'Scene', hint: 'The picture moves one way, the characters the other. On a map the top layer goes with the characters.',
    fields: [f('strength', 'Apart (pixels, 0 = together again)', 'number', 8, { min: 0, max: 16 }), f('direction', 'Direction', 'enum', 'sideways', { options: ['sideways', 'up and down'], when: (c) => Number(c.strength) > 0 }), frames(4, 'Comes or goes over (frames)'),
      f('hold', 'Back after (frames, 0 = stays)', 'number', 20, { min: 0, max: 3600, when: (c) => Number(c.strength) > 0 })],
    summary: (c) => c.strength ? `Slide ${c.strength}px apart, ${c.direction}${c.hold ? ` (${c.hold})` : ', stays'}` : `Slide together (${c.frames})`,
    compile(c, e) {
      const most = 2 * (e.onMap && c.direction !== 'up and down' ? ROOM.map : ROOM.scene)
      if (c.strength > most) e.warn(`On a map only ${most} pixels apart are possible sideways, because the console keeps no more of the map beside the screen. It will be ${most}`)
      e.op('SLIDE', c.strength, c.direction === 'up and down' ? 1 : 0, c.frames, c.strength ? c.hold : 0)
    } },
  { type: 'colorCycle', label: 'Moving colours and tiles', group: 'Scene', hint: 'Cycling colours and animated tiles are chosen for each picture and tileset under Assets. They move by themselves as soon as the picture or map is shown.',
    fields: [f('speed', 'Speed', 'enum', 'stopped', { options: Object.keys(CYCLE_SPEEDS) }), f('backwards', 'Backwards', 'bool', false, { when: (c) => c.speed !== 'stopped' })],
    summary: (c) => `Moving colours and tiles ${c.speed}${c.backwards && c.speed !== 'stopped' ? ', backwards' : ''}`,
    compile(c, e) {
      if (!e.hasCycles) e.warn('No picture or tileset has cycling colours or animated tiles, so this does nothing. Choose them under Assets')
      e.op('CYCLE', (CYCLE_SPEEDS[c.speed] ?? 16) | (c.backwards ? 128 : 0))
    } },
  { type: 'filter', label: 'Colour filter', group: 'Scene',
    fields: [f('look', 'Look', 'enum', 'night', { options: Object.keys(LOOKS) }), f('color', 'Seen through', 'color', '#ff8080', { when: (c) => c.look === 'colour' }),
      f('strength', 'Strength (%)', 'number', 100, { min: 0, max: 100, when: (c) => c.look !== 'none' }), f('target', 'Applies to', 'enum', 'everything', { options: ['everything', 'scenery', 'characters'] }), frames(30)],
    summary: (c) => c.look === 'none' ? `No colour filter${c.target === 'everything' ? '' : ` on ${c.target}`} (${c.frames})` : `${c.look === 'colour' ? c.color : c.look}${c.strength === 100 ? '' : ` ${c.strength}%`} on ${c.target} (${c.frames})`,
    compile(c, e) {
      const look = LOOKS[c.look]; if (!look) { e.error('Unknown look'); return }
      const color = c.look === 'colour' ? String(c.color) : look.color ?? '#ffffff'; if (!/^#[0-9a-f]{6}$/i.test(color)) { e.error('The colour must be written like #ff8080'); return }
      const s = Number(c.strength) / 100, away = 0x7fff - hex15(color), part = (k: number) => Math.round((away >> k & 31) * s) << k
      e.op('FILTER', c.target === 'scenery' ? 1 : c.target === 'characters' ? 2 : 3, Math.round((look.grey ?? 0) * s), Math.round((look.invert ?? 0) * s), part(0) | part(5) | part(10), c.frames)
    } },
  { type: 'weather', label: 'Weather', group: 'Scene',
    fields: [f('kind', 'Weather', 'enum', 'rain', { options: WEATHERS }), f('amount', 'Amount', 'enum', 'medium', { options: Object.keys(AMOUNTS), when: (c) => c.kind !== 'none' })],
    summary: (c) => c.kind === 'none' ? 'Weather ends' : `${String(c.amount)[0]?.toUpperCase()}${String(c.amount).slice(1)} ${c.kind}`,
    compile: (c, e) => e.op('WEATHER', Math.max(0, WEATHERS.indexOf(c.kind)), c.kind === 'none' ? 0 : AMOUNTS[c.amount] ?? 28) },
  { type: 'wait', label: 'Wait', group: 'Scene', fields: [frames(60, 'Frames (60 = 1 second)')], summary: (c) => `Wait ${c.frames} frames`, compile: (c, e) => e.op('WAIT', c.frames) },

  { type: 'setVariable', label: 'Set variable', group: 'Logic',
    fields: [f('variable', 'Variable', 'variable', ''), f('operation', 'Operation', 'enum', 'set', { options: ['set', 'add', 'subtract', 'toggle'] }), f('value', 'Value', 'expr', 1, { when: (c) => c.operation !== 'toggle' })],
    summary: (c) => c.operation === 'toggle' ? `Toggle ${c.variable || '?'}` : `${c.variable || '?'} ${{ set: '=', add: '+=', subtract: '-=' }[c.operation as string]} ${exprText(c.value)}`,
    compile(c, e) {
      const v = e.ref('variable', c.variable)
      if (c.operation === 'toggle') { e.op('LOAD', v); e.op('NOT') }
      else if (c.operation === 'set') e.expr(c.value)
      else { e.op('LOAD', v); e.expr(c.value); e.op(c.operation === 'add' ? 'ADD' : 'SUB') }
      e.op('STORE', v)
    } },
  { type: 'if', label: 'If / else', group: 'Logic',
    fields: [f('condition', 'Condition', 'condition', 1), f('then', 'Then', 'commands', []), f('else', 'Else', 'commands', [])],
    summary: (c) => `If ${exprText(c.condition)}`,
    compile(c, e) {
      const no = e.label(), end = e.label()
      e.expr(c.condition); e.op('JZ', no); e.block(c.then)
      if ((c.else as Command[] | undefined)?.length) { e.op('JMP', end); e.place(no); e.block(c.else) } else e.place(no)
      e.place(end)
    } },
  { type: 'switch', label: 'Switch', group: 'Logic',
    fields: [f('variable', 'Variable', 'variable', ''), f('cases', 'Cases', 'cases', []), f('default', 'Otherwise', 'commands', [])],
    summary: (c) => `Switch on ${c.variable || '?'}`,
    compile(c, e) {
      const v = e.ref('variable', c.variable), end = e.label(), t = e.hiddenVar('switch')
      e.op('LOAD', v); e.op('STORE', t)
      for (const k of (c.cases ?? []) as { value: number; commands: Command[] }[]) {
        const next = e.label()
        e.op('LOAD', t); e.op('PUSH', k.value); e.op('EQ'); e.op('JZ', next)
        e.block(k.commands); e.op('JMP', end); e.place(next)
      }
      e.block(c.default); e.place(end)
    } },
  { type: 'random', label: 'Random branch', group: 'Logic',
    fields: [f('branches', 'Branches', 'branches', [])], summary: () => 'Random branch',
    compile(c, e) {
      const bs = (c.branches ?? []) as { weight: number; commands: Command[] }[]
      const total = bs.reduce((n, b) => n + Math.max(0, b.weight), 0)
      if (!total) { e.error('Random branch needs at least one branch with weight above 0'); return }
      const t = e.hiddenVar('random'), end = e.label()
      e.op('PUSH', total); e.op('RAND'); e.op('STORE', t)
      let acc = 0
      for (const b of bs) {
        acc += Math.max(0, b.weight)
        const next = e.label()
        e.op('LOAD', t); e.op('PUSH', acc); e.op('LT'); e.op('JZ', next)
        e.block(b.commands); e.op('JMP', end); e.place(next)
      }
      e.place(end)
    } },
  { type: 'repeat', label: 'Repeat', group: 'Logic',
    fields: [f('mode', 'Mode', 'enum', 'times', { options: ['times', 'while', 'forever'] }), f('times', 'Times', 'number', 3, { min: 1, max: 10000, when: (c) => c.mode === 'times' }),
      f('condition', 'While', 'condition', 1, { when: (c) => c.mode === 'while' }), f('commands', 'Commands', 'commands', [])],
    summary: (c) => c.mode === 'times' ? `Repeat ${c.times} times` : c.mode === 'while' ? `While ${exprText(c.condition)}` : 'Repeat forever',
    compile(c, e) {
      const top = e.label(), end = e.label()
      if (c.mode === 'times') {
        const n = e.counter()
        e.op('PUSH', c.times); e.op('STORE', n); e.place(top)
        e.op('LOAD', n); e.op('JZ', end)
        e.op('LOAD', n); e.op('PUSH', 1); e.op('SUB'); e.op('STORE', n)
      } else { e.place(top); if (c.mode === 'while') { e.expr(c.condition); e.op('JZ', end) } }
      e.loop(end, () => e.block(c.commands))
      if (c.mode !== 'times' && !e.beside && !yields(c.commands)) e.warn('This loop never waits for time or input; the game will appear frozen while it runs')
      e.op('JMP', top); e.place(end)
    } },
  { type: 'break', label: 'Break', group: 'Logic', fields: [], summary: () => 'Break out of loop',
    compile(_, e) { const l = e.breakTarget(); if (l) e.op('JMP', l); else e.error('Break is not inside a Repeat') } },
  { type: 'label', label: 'Label', group: 'Logic', fields: [f('name', 'Name', 'text', 'here')], summary: (c) => c.name || '?', compile: (c, e) => e.mark(c.name) },
  { type: 'jump', label: 'Jump to label', group: 'Logic', fields: [f('name', 'Label (in the same scene or event)', 'text', 'here')], summary: (c) => `Jump to ${c.name || '?'}`, compile: (c, e) => e.jump(c.name) },
  { type: 'callScene', label: 'Call scene', group: 'Logic', fields: [f('scene', 'Scene', 'scene', '')], summary: (c) => `Call ${c.scene || '?'}`, compile: (c, e) => e.call(c.scene) },
  { type: 'gotoScene', label: 'Go to scene', group: 'Logic', fields: [f('scene', 'Scene', 'scene', '')], summary: (c) => `Go to ${c.scene || '?'}`, compile: (c, e) => e.op('GOTO', e.ref('scene', c.scene)) },
  { type: 'return', label: 'Return', group: 'Logic', fields: [], summary: () => 'Return', compile: (_, e) => e.op('RET') },
  { type: 'endGame', label: 'End game', group: 'Logic', fields: [], summary: () => 'End game (restart)',
    compile(_, e) { e.op('HIDE_BOX'); e.op('FADE', 0, 0, 40); e.op('END_GAME') } },

  { type: 'changeMap', label: 'Change map', group: 'Exploration',
    fields: [f('map', 'Map', 'map', ''), f('x', 'X (cell)', 'number', 0, { min: 0, max: 511 }), f('y', 'Y (cell)', 'number', 0, { min: 0, max: 511 }),
      f('direction', 'Facing', 'enum', 'keep', { options: ['keep', ...DIRECTIONS] }), transition(), f('hidePlayer', 'Without the player', 'bool', false)],
    summary: (c) => `Go to map ${c.map || '?'} (${c.x}, ${c.y})${c.hidePlayer ? ', player hidden' : ''}`,
    compile(c, e) {
      const m = e.ref('map', c.map)
      e.spawnCheck(c.map, c.x, c.y)
      covered(e, c.transition, 12, 3, () => {
        e.op('MAP', m, c.x, c.y, c.direction === 'keep' ? 255 : dirIndex(c.direction))
        if (c.hidePlayer) e.op('VISIBLE', 0, 0)
      })
    } },
  { type: 'enterExploration', label: 'Enter exploration mode', group: 'Exploration',
    fields: [transition()], summary: () => 'Return to the map',
    compile(c, e) {
      covered(e, c.transition, 12, 3, () => e.op('EXPLORE'))
    } },
  { type: 'enterNarrative', label: 'Enter narrative mode', group: 'Scene', fields: [], summary: () => 'Leave the map (black screen)', compile: (_, e) => e.op('NARRATIVE') },
  { type: 'walk', label: 'Walk', group: 'Exploration',
    fields: [f('object', 'Who', 'object', 'player'), f('direction', 'Direction', 'enum', 'down', { options: DIRECTIONS }), f('cells', 'Cells', 'number', 1, { min: 1, max: 255 }), f('wait', 'Wait until done', 'bool', true)],
    summary: (c) => `${c.object} walks ${c.direction} ×${c.cells}`,
    compile: (c, e) => e.op('WALK', e.object(c.object), dirIndex(c.direction), c.cells, c.wait ? 1 : 0) },
  { type: 'face', label: 'Turn', group: 'Exploration',
    fields: [f('object', 'Who', 'object', 'player'), f('direction', 'Direction', 'enum', 'down', { options: [...DIRECTIONS, 'toward player'] })],
    summary: (c) => `${c.object} faces ${c.direction}`,
    compile: (c, e) => e.op('FACE', e.object(c.object), c.direction === 'toward player' ? 254 : dirIndex(c.direction)) },
  { type: 'teleport', label: 'Teleport', group: 'Exploration',
    fields: [f('object', 'Who', 'object', 'player'), f('x', 'X (cell)', 'number', 0, { min: 0, max: 511 }), f('y', 'Y (cell)', 'number', 0, { min: 0, max: 511 })],
    summary: (c) => `${c.object} jumps to (${c.x}, ${c.y})`, compile: (c, e) => e.op('TELEPORT', e.object(c.object), c.x, c.y) },
  { type: 'showObject', label: 'Show or hide object', group: 'Exploration',
    fields: [f('object', 'Who', 'object', 'self'), f('visible', 'Visible', 'bool', false)],
    summary: (c) => `${c.visible ? 'Show' : 'Hide'} ${c.object}`, compile: (c, e) => e.op('VISIBLE', e.object(c.object), c.visible ? 1 : 0) },
  { type: 'runObject', label: 'Run object events', group: 'Exploration',
    fields: [f('object', 'Object', 'object', '')],
    summary: (c) => `Run the events of ${c.object || '?'}`,
    compile(c, e) { if (c.object === 'player') e.error('The player has no events to run'); e.op('INTERACT', e.object(c.object, true)) } },
  { type: 'changeTile', label: 'Change tile', group: 'Exploration',
    fields: [f('map', 'Map', 'map', '', { optional: true, passive: true }), f('x', 'X (cell)', 'number', 0, { min: 0, max: 511 }), f('y', 'Y (cell)', 'number', 0, { min: 0, max: 511 }),
      f('layer', 'Layer', 'enum', 'ground', { options: [...LAYERS, 'none'] }), f('tile', 'New tile', 'tile', -1, { when: (c) => c.layer !== 'none' }),
      f('wall', 'Wall', 'enum', 'keep', { options: ['keep', 'solid', 'free'] })],
    summary: (c) => `${c.map ? `${c.map} ` : ''}(${c.x}, ${c.y})${c.layer === 'none' ? '' : ` ${c.layer}: ${c.tile < 0 ? 'empty' : `tile ${c.tile}`}`}${c.wall === 'keep' ? '' : `, ${c.wall}`}`,
    compile(c, e) {
      if (c.layer !== 'none') e.cell(c.map, c.x, c.y, c.layer, c.tile)
      if (c.wall !== 'keep') e.cell(c.map, c.x, c.y, 'collision', c.wall === 'solid' ? 1 : 0)
      if (c.layer === 'none' && c.wall === 'keep') e.warn('This command changes nothing')
    } },
  { type: 'panCamera', label: 'Move camera', group: 'Exploration',
    fields: [f('x', 'X (cell)', 'number', 0, { min: 0, max: 511 }), f('y', 'Y (cell)', 'number', 0, { min: 0, max: 511 }), frames(60), f('wait', 'Wait until done', 'bool', true)],
    summary: (c) => `Camera to (${c.x}, ${c.y}) in ${c.frames}`, compile: (c, e) => e.op('CAMERA', 255, c.x * 16 + 8, c.y * 16 + 8, c.frames, c.wait ? 1 : 0) },
  { type: 'followCamera', label: 'Camera follows', group: 'Exploration',
    fields: [f('object', 'Who', 'object', 'player'), frames(30), f('wait', 'Wait until there', 'bool', true)],
    summary: (c) => `Camera follows ${c.object}`, compile: (c, e) => e.op('CAMERA', e.object(c.object), 0, 0, c.frames, c.wait ? 1 : 0) },
  { type: 'playMusic', label: 'Play music', group: 'Audio',
    fields: [f('music', 'Music', 'music', ''), f('frames', 'Fade out the old music (frames)', 'number', 30, { min: 0, max: 3600 })],
    summary: (c) => `Play ${c.music || '?'}`, compile: (c, e) => e.op('MUSIC', e.ref('music', c.music), c.frames) },
  { type: 'stopMusic', label: 'Stop music', group: 'Audio', fields: [frames(60, 'Fade out (frames)')],
    summary: (c) => `Stop the music (${c.frames})`, compile: (c, e) => e.op('MUSIC', NONE, c.frames) },
  { type: 'musicVolume', label: 'Music volume', group: 'Audio',
    fields: [f('volume', 'Volume (percent)', 'number', 50, { min: 0, max: 100 }), frames(30)],
    summary: (c) => `Music volume ${c.volume}%`, compile: (c, e) => e.op('MUSIC_VOLUME', c.volume, c.frames) },
  { type: 'playSound', label: 'Play sound', group: 'Audio',
    fields: [f('sound', 'Sound', 'sound', ''), f('volume', 'Volume (percent)', 'number', 100, { min: 0, max: 100 }), f('side', 'Side', 'enum', 'center', { options: SIDES_OF })],
    summary: (c) => `Sound ${c.sound || '?'}`, compile: (c, e) => e.op('SOUND', e.ref('sound', c.sound), c.volume, panOf(c.side)) },
  { type: 'backgroundSound', label: 'Background sound', group: 'Audio',
    fields: [f('sound', 'Sound', 'sound', ''), f('layer', 'Layer', 'enum', '1', { options: ['1', '2'] }), f('volume', 'Volume (percent)', 'number', 60, { min: 0, max: 100 }), f('side', 'Side', 'enum', 'center', { options: SIDES_OF }), frames(60, 'Fade (frames)')],
    summary: (c) => `Background sound ${c.sound || '?'}, layer ${c.layer}, ${c.volume}%`, compile: (c, e) => e.op('AMBIENT', c.layer === '2' ? 1 : 0, e.ref('background', c.sound), c.volume, panOf(c.side), c.frames) },
  { type: 'stopBackgroundSound', label: 'Stop background sound', group: 'Audio',
    fields: [f('layer', 'Layer', 'enum', 'both', { options: ['1', '2', 'both'] }), frames(60, 'Fade out (frames)')],
    summary: (c) => `Stop the background sound${c.layer === 'both' ? 's' : ` of layer ${c.layer}`} (${c.frames})`,
    compile(c, e) { for (const k of [0, 1]) if (c.layer === 'both' || c.layer === String(k + 1)) e.op('AMBIENT', k, NONE, 0, 64, c.frames) } },
  { type: 'saveGame', label: 'Save game', group: 'Saving',
    fields: [slot, f('saved', 'After saving', 'commands', []), f('failed', 'If saving failed', 'commands', [])],
    summary: (c) => `Save to slot ${c.slot}`,
    compile(c, e) {
      const t = e.hiddenVar('save'), bad = e.label(), end = e.label()
      e.op('SAVE', e.saveSlot(c.slot)); e.op('STORE', t)
      // 2 means the player has just loaded this save: go straight on.
      e.op('LOAD', t); e.op('PUSH', 2); e.op('EQ'); e.op('NOT'); e.op('JZ', end)
      e.op('LOAD', t); e.op('JZ', bad); e.block(c.saved); e.op('JMP', end)
      e.place(bad); e.block(c.failed); e.place(end)
    } },
  { type: 'loadGame', label: 'Load game', group: 'Saving',
    fields: [slot, f('failed', 'If there is no usable save', 'commands', [])],
    summary: (c) => `Load slot ${c.slot}`,
    compile(c, e) {
      const s = e.saveSlot(c.slot), bad = e.label()
      e.op('HAS_SAVE', s); e.op('JZ', bad)
      e.op('HIDE_BOX'); e.op('FADE', 0, 0, 16); e.op('RESTORE', s); e.op('POP'); e.op('FADE', 1, 0, 16)
      e.place(bad); e.block(c.failed)
    } },
  { type: 'checkSave', label: 'Check save', group: 'Saving',
    fields: [slot, f('variable', 'Store 1 if a save exists, else 0, in', 'variable', '', { writes: true })],
    summary: (c) => `${c.variable || '?'} = slot ${c.slot} has a save`,
    compile(c, e) { e.op('HAS_SAVE', e.saveSlot(c.slot)); e.op('STORE', e.ref('variable', c.variable)) } },
  { type: 'chooseLanguage', label: 'Choose language', group: 'Saving', fields: [], summary: () => 'Let the player choose the language',
    compile(_, e) { if (e.languages.length < 2) e.warn('The game has only one language, so there is nothing to choose'); else languageMenu(e) } },
  { type: 'settingsMenu', label: 'Settings menu', group: 'Saving', fields: [], summary: () => 'Let the player change text speed and volume',
    compile(_, e) { e.op('HIDE_BOX'); settingsMenu(e) } },
  { type: 'comment', label: 'Comment', group: 'Comment', fields: [f('text', 'Text', 'longtext', '')], summary: (c) => `// ${c.text}`, compile() {} },
]

const YIELDS = new Set(['say', 'narration', 'choice', 'wait', 'fade', 'background', 'changeMap', 'walk', 'moveCharacter', 'enterExploration', 'gotoScene', 'callScene', 'return', 'break', 'endGame', 'jump', 'runObject', 'chooseLanguage', 'settingsMenu', 'panCamera', 'followCamera'])
function yields(cmds: unknown): boolean {
  return ((cmds as Command[]) ?? []).some((c) => YIELDS.has(c.type) || (c.type === 'blackout' && c.light !== 'comes back' && Number(c.frames) > 0 && !!c.wait) || childLists(c).some((l) => yields(l.commands)))
}

/** Commands for events beside the story. Dialogue, pictures, fades, the camera, saving and changing map belong
 *  to the story: there is one screen and one player. */
const BESIDE = new Set(['wait', 'setVariable', 'if', 'switch', 'random', 'repeat', 'break', 'label', 'jump', 'callScene', 'return', 'walk', 'face', 'teleport', 'showObject', 'changeTile',
  'flash', 'shake', 'filter', 'weather', 'waves', 'colorCycle', 'flicker', 'blackout', 'glitch', 'slide', 'playMusic', 'stopMusic', 'musicVolume', 'playSound', 'comment'])
/** Why a command cannot run beside the story, or null if it can. */
export function besideProblem(c: { type: string; object?: unknown }): string | null {
  if (!BESIDE.has(c.type)) return `“${COMMANDS.get(c.type)?.label ?? c.type}” belongs to the story and cannot be used in an event that runs beside it`
  if (c.object === 'player' && ['walk', 'face', 'teleport', 'showObject'].includes(c.type)) return 'An event beside the story cannot move, turn or hide the player, who is free to walk meanwhile'
  return null
}

/** Effects that need the same part of the hardware at the same time. Only what is certain from one
 *  list of commands is reported: anything that waits for the player ends the search. */
export function effectClashes(list: Command[], onMap: boolean, again = false): Map<Command, string[]> {
  const out = new Map<Command, string[]>(), say = (c: Command, m: string) => { const l = out.get(c) ?? []; if (!l.includes(m)) out.set(c, [...l, m]) }
  const room = onMap ? ROOM.map : ROOM.scene
  let flash = 0, shake = 0, strong = 0, wave = 0, dark = false, black = false, apart = 0, slide = 0, time = 0, lights: number[] = []
  const both = (c: Command) => {
    if (wave && shake && wave + strong > room) say(c, `Waves of ${wave} and shaking of ${strong} pixels together move the picture further than the ${room} pixels the console has beside it. The waves will be cut off; use at most ${room} together, or one after the other`)
    const others = (wave || 0) + (shake ? strong : 0)
    if (slide && others && apart + others > room) say(c, `Sliding apart moves the picture by ${apart} pixels, and ${[wave && 'waves', shake && 'shaking'].filter(Boolean).join(' and ')} by ${others} more, further than the ${room} the console has beside it. The movement will be cut off; use less of one, or one after the other`)
  }
  /** Light that changes for the whole screen, as in a strobe. */
  const light = (c: Command) => { lights = [...lights.filter((t) => time - t < 60), time]; if (lights.length > 3) say(c, 'This is the fourth flash or blackout within a second. More than three can trigger seizures in people with photosensitive epilepsy. Wait longer between them') }
  // What repeats is looked at twice, so that its end meets its beginning.
  for (const c of again ? [...list, ...list] : list) {
    const covers = c.type === 'fade' ? Number(c.frames) > 0 : (c.type === 'background' || c.type === 'changeMap') && c.transition !== 'cut'
    if (covers && flash > 0) say(c, `The flash before this still has ${flash} frames to go. The console can only change the brightness once at a time, so it is cut short. Wait ${flash} frames first`)
    if (c.type === 'flash') { if (dark) say(c, 'The screen is faded out here, so the flash cannot be seen. Fade in first'); else { flash = Number(c.frames) || 0; light(c) } }
    else if (c.type === 'blackout') {
      black = c.light !== 'comes back'; if (black) light(c)
      const n = Number(c.frames) || 0; if (black && n) { black = false; if (c.wait) { time += n; flash = Math.max(0, flash - n); shake = Math.max(0, shake - n); slide = Math.max(0, slide - n) } }
    }
    else if (black && c.type === 'flicker' && c.kind !== 'none') say(c, 'It is dark here, so the flickering cannot be seen until the light comes back')
    else if (c.type === 'slide') { apart = Math.min(room, Number(c.strength) >> 1); slide = !apart ? 0 : Number(c.hold) ? Number(c.hold) + 2 * Number(c.frames) : Infinity; if (c.direction !== 'up and down') both(c) }
    else if (c.type === 'shake' && c.target !== 'text') { shake = Number(c.frames) || 0; strong = Number(c.strength) || 0; both(c) }
    else if (c.type === 'waves') { wave = c.kind === 'none' ? 0 : Math.min(room, Number(c.strength) || 0); both(c) }
    else if (c.type === 'wait') { const n = Number(c.frames) || 0; flash = Math.max(0, flash - n); shake = Math.max(0, shake - n); slide = Math.max(0, slide - n); time += n }
    else if (YIELDS.has(c.type) || childLists(c).length || c.type === 'label') { flash = shake = 0; lights = []; if (slide !== Infinity) slide = 0; if (c.type !== 'fade') dark = false; if (childLists(c).length || c.type === 'label' || c.type === 'callScene') { wave = slide = 0; black = false } }
    if (c.type === 'fade') dark = c.direction === 'out'
  }
  return out
}

/** Not offered to authors: the compiler builds it from the project's title screen. */
const TITLE: CommandDef = { type: 'titleScreen', label: 'Title screen', group: 'Scene', fields: [], summary: () => 'Title screen',
  compile(c, e) {
    const t = c.title as TitleScreen, slots = c.slots as number, text = (k: keyof TitleScreen, suffix?: string): Line => ({ text: t[k], key: `title/${k}`, suffix }), top = e.label(), again = e.label(), fresh = e.label(), menu = e.label(), load = e.label(), v = e.hiddenVar('title')
    const begin = (y: number) => { e.op('CHOICE_BEGIN'); e.op('MENU_AT', y, 1) }
    const restore = (s: number) => { e.op('HIDE_BOX'); e.op('FADE', 0, 0, 16); e.op('RESTORE', s); e.op('POP'); e.op('JMP', top) }
    e.place(top)
    e.op('HIDE_BOX'); e.op('FADE', 0, 0, 0); e.op('HIDE', NONE); e.op('PICTURE', t.picture ? e.ref('picture', t.picture) : NONE)
    if (t.music) e.op('MUSIC', e.ref('music', t.music), 0)
    e.op('WAIT', 2); e.op('FADE', 1, 0, 24)
    e.place(again)
    if (t.heading.trim()) e.caption(text('heading'), t.headingY, t.headingSize)
    e.place(menu)
    const more = e.languages.length > 1, g = c.gallery as Gallery | null, extra: [Line, number][] = [...(g?.pictures.length ? [[{ text: g.label, key: 'gallery/label' }, 4] as [Line, number]] : []), ...(e.settings.title ? [[{ text: e.settings.label, key: 'settings/label' }, 3] as [Line, number]] : [])]
    const entries = [...(slots ? [text('continueGame')] : []), text('newGame'), ...extra.map((x) => x[0]), ...(more ? [text('language')] : [])], h = menuSize(0, entries.length, e.lineHeight).height
    const menuY = Math.max(0, Math.min(t.menuY, 20 - h)) // a menu that became longer, or got a taller font, moves up
    if (menuY < t.menuY && t.heading.trim() && menuY < t.headingY + t.headingSize * 2 && t.headingY < menuY + h) e.warn('The menu of the title screen is so long that it covers the name of the game. Move the name up, or offer less')
    e.menu(entries, menuY)
    begin(menuY)
    if (slots) {
      const none = e.label()
      if (!c.sample) { for (let s = 0; s < slots; s++) { e.op('HAS_SAVE', s); if (s) e.op('OR') } e.op('JZ', none) }
      e.op('CHOICE_ADD', e.line(text('continueGame')), 0); e.place(none)
    }
    e.op('CHOICE_ADD', e.line(text('newGame')), 1)
    for (const [l, n] of extra) e.op('CHOICE_ADD', e.line(l), n)
    if (more) e.op('CHOICE_ADD', e.line(text('language')), 2)
    e.op('CHOICE_SHOW', 0, 1); e.op('STORE', v); e.op('LOAD', v); e.op('JZ', load)
    for (const [, n] of extra) { const no = e.label(); e.op('LOAD', v); e.op('PUSH', n); e.op('EQ'); e.op('JZ', no); if (n === 3) { settingsMenu(e, t.menuY); e.op('JMP', again) } else if (!c.sample) { gallery(e, g!); e.op('JMP', top) } e.place(no) }
    if (more) { e.op('LOAD', v); e.op('PUSH', 2); e.op('EQ'); e.op('JZ', fresh); languageMenu(e, Math.min(t.menuY, 20 - menuSize(0, e.languages.length, e.lineHeight).height)); e.op('JMP', again) }
    e.place(fresh)
    e.op('HIDE_BOX'); if (t.music) e.op('MUSIC', NONE, 30)
    e.op('FADE', 0, 0, 16); e.op('PICTURE', NONE); e.op('FADE', 1, 0, 0); e.op('GOTO', c.start)
    e.place(load)
    if (slots === 1) restore(0)
    else if (slots) {
      const names = Array.from({ length: slots }, (_, s) => text('slot', ` ${s + 1}`))
      const y = Math.min(t.menuY, 20 - menuSize(0, slots + 1, e.lineHeight).height) // a longer list moves up
      e.menu([...names, text('back')], y); begin(y)
      names.forEach((n, s) => { const none = e.label(); e.op('HAS_SAVE', s); e.op('JZ', none); e.op('CHOICE_ADD', e.line(n), s); e.place(none) })
      e.op('CHOICE_ADD', e.line(text('back')), slots); e.op('CHOICE_SHOW', 0, slots); e.op('STORE', v)
      names.forEach((_, s) => { const next = e.label(); e.op('LOAD', v); e.op('PUSH', s); e.op('EQ'); e.op('JZ', next); restore(s); e.place(next) })
      e.op('JMP', menu)
    }
  } }

/** The question at the very first start. */
const FIRST: CommandDef = { type: 'firstLanguage', label: 'Language', group: 'Scene', fields: [], summary: () => 'Language',
  compile(c, e) { const go = e.label(); e.op('HAS_LANGUAGE'); e.op('NOT'); e.op('JZ', go); languageMenu(e, 6); e.place(go); e.op('GOTO', c.start) } }

export const COMMANDS = new Map([...DEFS, TITLE, FIRST].map((d) => [d.type, d]))
export const COMMAND_LIST: readonly CommandDef[] = DEFS

export interface ChildList { label: string; commands: Command[]; path: (string | number)[] }
/** All nested command lists of a command, in display order. */
export function childLists(c: Command): ChildList[] {
  const def = COMMANDS.get(c.type), out: ChildList[] = []
  for (const fd of def?.fields ?? []) {
    const v = c[fd.key]
    if (fd.kind === 'commands') out.push({ label: fd.label, commands: (v as Command[]) ?? [], path: [fd.key] })
    if (fd.kind === 'options') ((v as any[]) ?? []).forEach((o, i) => out.push({ label: `“${o.text}”${o.condition ? ` if ${exprText(o.condition)}` : ''}`, commands: o.commands, path: [fd.key, i, 'commands'] }))
    if (fd.kind === 'cases') ((v as any[]) ?? []).forEach((o, i) => out.push({ label: `Case ${o.value}`, commands: o.commands, path: [fd.key, i, 'commands'] }))
    if (fd.kind === 'branches') ((v as any[]) ?? []).forEach((o, i) => out.push({ label: `Weight ${o.weight}`, commands: o.commands, path: [fd.key, i, 'commands'] }))
  }
  return out
}
export function walkCommands(list: Command[], visit: (c: Command) => void): void {
  for (const c of list) { visit(c); for (const l of childLists(c)) walkCommands(l.commands, visit) }
}

/** Evaluates an expression in the editor, with the runtime's semantics. */
export function evalExpr(e: Expr | null, get: (id: string) => number): number {
  if (e === null) return 1
  if (typeof e === 'number') return e
  if ('var' in e) return get(e.var)
  const v = e.args.map((a) => evalExpr(a, get)), [a = 0, b = 0] = v
  switch (e.op) {
    case 'add': return v.reduce((x, y) => (x + y) | 0)
    case 'sub': return (a - b) | 0
    case 'mul': return Math.imul(a, b)
    case 'div': return b ? (a / b) | 0 : 0
    case 'mod': return b ? a % b : 0
    case 'neg': return -a | 0
    case 'not': return a ? 0 : 1
    case 'and': return v.every((x) => x) ? 1 : 0
    case 'or': return v.some((x) => x) ? 1 : 0
    case 'eq': return +(a === b)
    case 'ne': return +(a !== b)
    case 'lt': return +(a < b)
    case 'le': return +(a <= b)
    case 'gt': return +(a > b)
    case 'ge': return +(a >= b)
    case 'rand': return 0
  }
}
