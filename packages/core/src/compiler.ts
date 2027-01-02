/** Project -> diagnostics, data pack, budget report and ROM image. */
import { cellsOf, cornersOf } from './paths.ts'
import { COMMANDS, besideProblem, effectClashes, walkCommands, type Emitter, type Line } from './commands.ts'
import { BUILTIN, FONT_LIMITS, Face, type FontData } from './font.ts'
import { convertFont } from './fontfile.ts'
import { FRAME_COLORS, convertFrame, frameTiles, type FrameData } from './frame.ts'
import { PALETTE_COLORS, beforeRecolor, cycleColors, hexOf15, isRecolored, lookOf, recolored, type ColorLook, type Recolorable } from './recolor.ts'
import { convertPicture, convertSheet, convertSprite, convertTileset, decodePng, hex15, toPixels, type ConvertedSprite, type Rgba } from './image.ts'
import { SCREEN, screenUse, widestLine, type Program, type ScreenUse } from './screen.ts'
import { squeeze } from './lz.ts'
import { FACE, convertFace, type ConvertedFace, type DrawnLayer } from './faces.ts'
import { ANIMATION, blockAnimations } from './animation.ts'
import { Code, type IrItem, type Label } from './ir.ts'
import { MAX_LANGUAGES, translation } from './languages.ts'
import { BUTTONS, DIRECTIONS, FRAMES, LAYERS, SIDES, SKIPS, TRIGGERS, WALKING, type Asset, type AssetKind, type Character, type Command, type Expr, type Expression, type GameMap, type PathPoint, type PictureAsset, type Project, type TilesetAsset } from './model.ts'
import { convertMusic, convertBackground, convertSound, soundStep, type Sample8 } from './sound.ts'
import { CHOICE_TEXT_WIDTH, NAME_TEXT_WIDTH, encodeLine, layoutDialogue, menuSize, menuTiles, textArea } from './text.ts'

export interface Location { kind: 'project' | 'scene' | 'map' | 'character' | 'asset' | 'variable' | 'ui' | 'language' | 'palette'; id: string; object?: string; page?: string; command?: string }
export interface Diagnostic { severity: 'error' | 'warning'; message: string; at: Location }
export interface MapBudget { map: string; tiles: number; palettes: number; objects: number; sprites: number; ram: number }
export interface Report {
  /** Bytes a save can need at most, and the room one slot has. Null if the game never saves. */
  save: { need: number; room: number } | null
  romBytes: number; runtimeBytes: number; packBytes: number
  sections: Record<string, number>; assets: { id: string; /** Of an expression drawn in layers. */ name?: string; kind: AssetKind; bytes: number; tiles: number; colors: number }[]
  /** The most that can be on screen at once, and where. */
  screen: ScreenUse
  maps: MapBudget[]; variables: number; scripts: number; strings: number
}
export interface CompileResult {
  diagnostics: Diagnostic[]; ok: boolean; pack: Uint8Array | null; report: Report | null
  /** [code offset, command id], ascending. */
  sourceMap: [number, string][]
  /** Runtime variable index by id. */
  variables: Map<string, number>
}
export interface CompileOptions { readAsset(file: string): Promise<Uint8Array>; startScene?: string; startMap?: { map: string; x: number; y: number }; overrides?: Record<string, number>
  /** Draws the title menu as if there were a saved game. */
  sampleTitle?: boolean
  /** Starts in this language (0 = original) instead of the one the player chose. */
  language?: number
  /** Keeps converted art between builds. Drop entries of a file (key prefix `file|`) when it changes. */
  cache?: Map<string, unknown> }

/** Stands for the title screen in the source map. */
export const TITLE_ID = 'title_screen'
export const LANGUAGE_ID = 'first_language'

const NONE16 = 0xffff, NONE32 = 0xffffffff
export const LIMITS = { spriteTiles: 192, spritePieces: 48, mapTiles: 1024, mapCells: 8192, mapObjects: 64, mapSprites: 16, mapSheets: 12, patches: 32, mapEdits: 64, pathPoints: 64, cycles: 4, cycled: 96, beside: 8, readTexts: 7968, historyValues: 8, variables: 2048, persistent: 120, gallery: 64, romBytes: 32 * 1024 * 1024 }

class Writer {
  buf = new Uint8Array(1 << 16); len = 0
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.len + n)); b.set(this.buf.subarray(0, this.len)); this.buf = b
  }
  align(n = 4) { while (this.len % n) this.u8(0); return this.len }
  u8(v: number) { this.grow(1); this.buf[this.len++] = v & 255 }
  u16(v: number) { this.u8(v); this.u8(v >> 8) }
  u32(v: number) { this.u16(v & 0xffff); this.u16((v >>> 16) & 0xffff) }
  bytes(b: Uint8Array | number[]) { this.grow(b.length); this.buf.set(b, this.len); this.len += b.length }
  patch32(at: number, v: number) { for (let k = 0; k < 4; k++) this.buf[at + k] = (v >>> (8 * k)) & 255 }
  colors(p: number[]) { const at = this.align(); for (let i = 0; i < Math.ceil(p.length / 16) * 16; i++) this.u16(p[i] ?? 0); return at }
  private blobs = new Map<string, number[]>()
  /** Data that is there already, byte for byte, is not written again. */
  blob(b: Uint8Array) {
    let h = 2166136261; for (const v of b) h = Math.imul(h ^ v, 16777619)
    const k = `${b.length} ${h}`, l = this.blobs.get(k) ?? [], hit = l.find((x) => b.every((v, i) => this.buf[x + i] === v)); if (hit !== undefined && b.length) return hit
    const at = this.align(); this.bytes(b); this.align(); l.push(at); this.blobs.set(k, l); return at
  }
}

const WAITS = new Set<string>(['WAIT', 'SAY', 'CHOICE_SHOW', 'FADE', 'MOVE', 'WALK', 'CAMERA', 'CALL', 'INTERACT', 'SHOW'])
/** A map from which the game gets to this scene, and a free cell next to what runs it. */
export function mapBefore(p: Project, scene: string): { map: string; x: number; y: number } | null {
  const leads = (list: Command[], seen: Set<string>): boolean => {
    let hit = false
    walkCommands(list, (c) => {
      if (hit || (c.type !== 'callScene' && c.type !== 'gotoScene')) return
      const id = String(c.scene); if (id === scene) { hit = true; return }
      if (seen.has(id)) return
      seen.add(id); hit = leads(p.scenes.find((s) => s.id === id)?.commands ?? [], seen)
    })
    return hit
  }
  const near = (m: GameMap, x: number, y: number) => {
    const free = (a: number, b: number) => m.collision[b]?.[a] === 0 && !m.objects.some((o) => a >= o.x && b >= o.y && a < o.x + o.width && b < o.y + o.height)
    for (let d = 1; d < Math.max(m.width, m.height); d++) for (const [a, b] of [[x, y + d], [x - d, y], [x + d, y], [x, y - d]] as const) if (free(a, b)) return { map: m.id, x: a, y: b }
    return { map: m.id, x, y }
  }
  for (const m of p.maps) for (const o of m.objects) if (o.pages.some((g) => leads(g.commands, new Set()))) return near(m, o.x, o.y)
  const m = p.maps.find((k) => leads(k.onEnter, new Set()))
  return m ? near(m, m.width >> 1, m.height >> 1) : p.meta.menuScene === scene && p.maps[0] ? near(p.maps[0], p.maps[0].width >> 1, p.maps[0].height >> 1) : null
}

export async function compile(p: Project, opt: CompileOptions): Promise<CompileResult> {
  const diagnostics: Diagnostic[] = []
  let at: Location = { kind: 'project', id: p.meta.id }
  let copying = false // a scene is compiled once more, for an event beside the story
  const report = (severity: 'error' | 'warning', message: string, where: Location = at) => {
    if (copying && diagnostics.some((d) => d.severity === severity && d.message === message && JSON.stringify(d.at) === JSON.stringify(where))) return
    diagnostics.push({ severity, message, at: { ...where } })
  }

  // --- Index tables: position in the project lists is the runtime id.
  const index = <T extends { id: string }>(list: T[], what: Location['kind']) => {
    const m = new Map<string, number>()
    list.forEach((x, i) => { if (m.has(x.id)) report('error', `Duplicate id "${x.id}"`, { kind: what, id: x.id }); m.set(x.id, i) })
    return m
  }
  const scenes = index(p.scenes, 'scene'), maps = index(p.maps, 'map'), chars = index(p.characters, 'character'), vars = index(p.variables, 'variable')
  const assets = new Map(p.assets.map((a) => [a.id, a]))
  index(p.assets, 'asset')
  const varInit = p.variables.map((v) => opt.overrides?.[v.id] ?? v.initial)
  const hidden = new Map<string, number>()
  // Keys identify things in saved games across builds (FNV-1a; 0 means none).
  const key = (s: string) => { let h = 0x811c9dc5; for (const b of new TextEncoder().encode(s)) h = Math.imul(h ^ b, 0x01000193) >>> 0; return h || 1 }
  const slots = p.meta.saves.slots, sites: [Label, number][] = [], siteNames = new Map<string, number>()
  let saves = false
  const hiddenVar = (name: string) => {
    let i = hidden.get(name)
    if (i === undefined) { i = varInit.length; hidden.set(name, i); varInit.push(0) }
    return i
  }

  // --- Asset use is demand driven: only referenced art reaches the ROM.
  const used: Record<AssetKind, string[]> = { picture: [], sprite: [], sheet: [], tileset: [], font: [], frame: [], music: [], sound: [] }
  const KIND_NAMES: Record<AssetKind, string> = { picture: 'picture', sprite: 'character sprite', sheet: 'walking sheet', tileset: 'tileset', font: 'font', frame: 'frame', music: 'piece of music', sound: 'sound' }
  const useAsset = (kind: AssetKind, id: unknown): number => {
    const a = assets.get(String(id))
    if (!a) { report('error', id ? `Missing ${KIND_NAMES[kind]} "${id}"` : `No ${KIND_NAMES[kind]} selected`); return NONE16 }
    if (a.kind !== kind) { report('error', `"${a.name}" is a ${KIND_NAMES[a.kind]}, but a ${KIND_NAMES[kind]} is needed here`); return NONE16 }
    const list = used[kind]
    if (!list.includes(a.id)) list.push(a.id)
    return list.indexOf(a.id)
  }

  /** Background sounds are stored apart, as they are made to go on and on. */
  const background: string[] = []
  const useBackground = (id: unknown): number => {
    const a = assets.get(String(id))
    if (a?.kind !== 'sound') return useAsset('sound', id) // says what is wrong
    if (!background.includes(a.id)) background.push(a.id)
    return background.indexOf(a.id)
  }

  /** Expressions drawn in layers become sprites of their own, named after the character and the expression. */
  const faces = new Map<string, { who: Character; x: Expression }>()
  const layered = (who: Character, x: Expression): number => { const id = `${who.id}/${x.id}`; if (!faces.has(id)) { faces.set(id, { who, x }); used.sprite.push(id) } return used.sprite.indexOf(id) }

  // --- Strings (deduplicated)
  // Each has one encoded form per language, the original first.
  const strings: number[][][] = [], stringIds = new Map<string, number>()
  const names = [p.meta.language, ...p.languages.map((l) => l.name)], all = names.map((_, i) => i), missing = p.languages.map(() => new Set<string>()), old = p.languages.map(() => new Set<string>())
  index(p.languages, 'language')
  if (names.length > MAX_LANGUAGES) report('error', `The game has ${names.length} languages; the limit is ${MAX_LANGUAGES}`, { kind: 'language', id: p.languages.at(-1)!.id })
  if (new Set(names.map((n) => n.trim().toLowerCase())).size < names.length) report('error', 'Two languages have the same name', { kind: 'language', id: p.languages.at(-1)!.id })
  const textOf = (n: number, { text, key, suffix: end = '', and }: Line): string => {
    const source = String(text ?? ''), suffix = end + (and ? textOf(n, and) : '')
    if (!n || !key || !source.trim()) return source + suffix
    const t = translation(p.languages[n - 1]!, key, source)
    if (t.state !== 'ok') (t.state === 'old' ? old : missing)[n - 1]!.add(key)
    return (t.text || source) + suffix
  }
  /** Problems of a translation lead to it, not to the command. */
  const problem = (n: number, key: string | undefined, m: string) => (n && key ? report('error', `${names[n]}: ${m}`, { kind: 'language', id: p.languages[n - 1]!.id, command: key }) : n ? undefined : report('error', m))
  const addString = (b: number[][]) => {
    const k = b.join('/'); let i = stringIds.get(k)
    if (i === undefined) { i = strings.length; stringIds.set(k, i); strings.push(b) }
    return i
  }
  const varIndex = (id: string) => vars.get(id)

  // --- Interface
  const ui = p.meta.ui
  let data: FontData = BUILTIN
  if (p.meta.font) {
    const a = assets.get(p.meta.font), where: Location = { kind: 'ui', id: 'font' }
    if (a?.kind !== 'font') report('error', a ? `"${a.name}" is not a font` : `Missing font "${p.meta.font}"`, where)
    else {
      const k = `${a.file}|font|${JSON.stringify(a)}`
      try { data = (opt.cache?.get(k) as FontData | undefined) ?? convertFont(a, await opt.readAsset(a.file)); opt.cache?.set(k, data) }
      catch (e) { report('error', `The font cannot be used: ${(e as Error).message}`, { kind: 'asset', id: a.id }) }
      if (!Number.isInteger(a.lineGap) || a.lineGap < 0 || a.lineGap > 8) report('error', 'The space between lines must be 0 to 8 pixels', { kind: 'asset', id: a.id })
    }
  }
  let frame: FrameData | null = null
  if (ui.frame === 'picture') {
    const a = assets.get(ui.framePicture ?? ''), where: Location = { kind: 'ui', id: 'frame' }
    if (a?.kind !== 'frame') report('error', a ? `"${a.name}" is not a frame` : ui.framePicture ? `Missing frame "${ui.framePicture}"` : 'Choose a picture for the frame', where)
    else {
      try { frame = convertFrame(decodePng(await opt.readAsset(a.file)), p.meta.theme) } catch (e) { report('error', `The frame cannot be used: ${(e as Error).message}`, { kind: 'asset', id: a.id }) }
      frame?.problems.forEach((m) => report('warning', m, where))
      if (frame && Math.min(frame.edge, 4) > ui.box.padY) report('warning', 'Text touches the frame. Leave more space above it', where)
    }
  }
  const face = new Face(data), row = data.lineHeight, area = textArea(ui.box, row)
  {
    const b = ui.box, where: Location = { kind: 'ui', id: 'box' }, bad = (m: string) => report('error', m, where)
    const range = (name: string, v: number, lo: number, hi: number) => { if (!Number.isInteger(v) || v < lo || v > hi) bad(`${name} of the dialogue box must be a whole number from ${lo} to ${hi}`) }
    range('The width', b.width, 16, 30); range('The height', b.height, 3, 10); range('The position from the left', b.x, 0, 30); range('The position from the top', b.y, 0, 20)
    range('The space at the sides', b.padX, 4, 32); range('The space above', b.padY, 3, 16)
    if (b.x + b.width > 30 || b.y + b.height > 20) bad('The dialogue box reaches beyond the screen')
    else if (b.y < 2 && b.y + b.height > 18) bad('There is no room for the name above or below the dialogue box')
    if (area.lines < 1) bad('No line of text fits into the dialogue box. Make it higher or use less space above')
    if (!FRAMES.includes(ui.frame) || !SIDES.includes(ui.name) || !SIDES.includes(ui.menu)) bad('Unknown frame or alignment')
  }

  const reading = p.meta.reading
  {
    const where: Location = { kind: 'ui', id: 'reading' }
    if (!SKIPS.includes(reading.skip) || !BUTTONS.includes(reading.auto) || !BUTTONS.includes(reading.history)) report('error', 'Unknown button or way to skip', where)
    if (reading.auto !== 'none' && reading.auto === reading.history) report('error', 'The dialogue history and auto-advance use the same button', where)
    if (!Number.isInteger(reading.autoDelay) || reading.autoDelay < 0 || reading.autoDelay > 255) report('error', 'The wait of auto-advance must be 0 to 255 frames', where)
  }

  // --- Lowering
  const code = new Code(), scriptOffsets: number[] = []
  const sceneRefs = new Set<string>(), mapRefs = new Set<string>()
  let currentMap: GameMap | null = null, currentObject = -1
  /** Drops take the place of one walking character. */
  const weather = JSON.stringify([p.scenes, p.maps.map((m) => [m.onEnter, m.objects])]).includes('"type":"weather"')
  /** Cells that commands change, per map, and the blocks they need. */
  const edited = new Map<string, { cells: Set<string>; blocks: Set<number> }>()

  /** Copies of scenes for events beside the story, by event and scene. */
  const copies = new Map<string, number>()
  /** `beside` names the event beside the story these commands belong to. */
  function lower(commands: Command[], tail: 'END' | 'RET', beside?: { key: string; name: string }): IrItem[] {
    const ir: IrItem[] = [], breaks: Label[] = [], marks = new Map<string, { label: Label; at: number }>(), jumps: { name: string; label: Label; at: Location }[] = []
    let source: string | undefined
    // Where the text in the box ends, in each language. null: not known. undefined: nothing gets here. Where several ways
    // meet, the fullest line and the longest row are assumed, which is safe for all of them: lines only break earlier.
    type End = { x: number; line: number }[] | null | undefined
    let textEnd = null as End, entry = null as End, blocks: End[] = [], unknown = false
    const empty = () => all.map(() => ({ x: 0, line: 0 })), broken: End[][] = []
    const meet = (l: End[]): End => l.reduce((a, b) => (a === undefined ? b : b === undefined ? a : a && b ? a.map((v, n) => ({ x: Math.max(v.x, b[n]!.x), line: Math.max(v.line, b[n]!.line) })) : null), undefined)
    const base = at
    let repeats = false // the next block is the body of a loop
    const ownVar = (name: string) => hiddenVar(beside ? `${beside.key} ${name}` : name)
    const e: Emitter = {
      beside: !!beside,
      call(scene) {
        const i = e.ref('scene', scene)
        if (!beside) { e.op('CALL', i); return }
        const k = `${beside.key} ${i}`, from = { at, currentMap, currentObject, copying }, s = p.scenes[i]
        if (!copies.has(k) && s) {
          const n = scriptOffsets.push(0) - 1; copies.set(k, n)
          at = { kind: 'scene', id: s.id }; currentMap = null; currentObject = -1; copying = true
          const ir = lower(s.commands, 'RET', beside); scriptOffsets[n] = code.encode(ir); ({ at, currentMap, currentObject, copying } = from)
        }
        e.op('CALL', copies.get(k) ?? i)
      },
      op(op, ...args) {
        if (op === 'CALL' || op === 'INTERACT') unknown = true
        if (beside) { ir.push({ op, args, source }); return } // saves never resume here
        if (op === 'SAVE') saves = true
        // A save can resume behind calls and saves, and at text interrupted by the START
        // menu. Command ids keep the place when the scene is edited.
        const behind = op === 'SAVE' || op === 'CALL' || op === 'INTERACT', before = !!p.meta.menuScene && (op === 'SAY' || op === 'CHOICE_BEGIN' || op === 'CAPTION')
        const l: Label = { offset: -1 }
        if (before) ir.push({ label: l })
        ir.push({ op, args, source })
        if (behind) ir.push({ label: l })
        if (!behind && !before) return
        const name = [base.kind, base.id, base.object, base.page, source, before ? 'text' : ''].join('/'), n = siteNames.get(name) ?? 0
        siteNames.set(name, n + 1); sites.push([l, key(`${name}#${n}`)])
      },
      label: () => ({ offset: -1 }),
      place(l) { ir.push({ label: l }) },
      expr: (x) => expr(x, e),
      block(list) {
        const again = repeats, outer = { entry, blocks, unknown }; repeats = false
        textEnd = again ? null : entry; run((list as Command[]) ?? [], again)
        ;({ entry, blocks, unknown } = outer); blocks.push(textEnd)
      },
      loop(l, body) { breaks.push(l); broken.push([]); repeats = true; body(); breaks.pop(); blocks.push(...broken.pop()!) },
      breakTarget: () => breaks.at(-1),
      // Named after the command, so that a saved game finds its loop counters again.
      hiddenVar: ownVar, counter: () => { let n = 0; const name = `loop ${[base.kind, base.id, base.object, base.page, source].join('/')}`; while (hidden.has(`${beside ? `${beside.key} ` : ''}${name}#${n}`)) n++; return ownVar(`${name}#${n}`) },
      saveSlot(n) {
        if (Number(n) > slots) report('error', `This game has ${slots} save slot${slots === 1 ? '' : 's'}; slot ${n} does not exist. Change the number in Project Settings`)
        return Number(n) - 1
      },
      ref(kind, id) {
        if (kind === 'background') return useBackground(id)
        if (kind === 'picture' || kind === 'music' || kind === 'sound') return useAsset(kind, id)
        const i = { character: chars, scene: scenes, map: maps, variable: vars }[kind].get(String(id))
        if (i === undefined) { report('error', id ? `Unknown ${kind} "${id}"` : `No ${kind} selected`); return 0 }
        if (kind === 'scene') sceneRefs.add(String(id))
        if (kind === 'map') mapRefs.add(String(id))
        return i
      },
      expression(ch, ex) {
        const c = p.characters[chars.get(String(ch)) ?? -1]
        if (!c) return 0
        const x = c.expressions.find((k) => k.id === ex)
        if (!x) { report('error', ex ? `${c.name} has no expression "${ex}"` : `No expression selected for ${c.name}`); return 0 }
        if (x.layers?.length && assets.get(x.asset)?.kind === 'sprite') return layered(c, x)
        const i = useAsset('sprite', x.asset)
        return i === NONE16 ? 0 : i
      },
      languages: names, lineHeight: row, onMap: !!currentMap, hasCycles: p.assets.some((a) => ((a.kind === 'picture' || a.kind === 'tileset') && !!a.cycles?.length) || (a.kind === 'tileset' && !!a.animations?.length)),
      dialogue(line, append) {
        if (!String(line.text ?? '').trim()) report('warning', 'Empty dialogue text')
        // Without knowing what is there, go on with a new page; the runtime leaves out the break if the box is empty.
        const from = !append || textEnd === undefined ? empty() : textEnd ?? all.map(() => ({ x: area.width, line: area.lines - 1 }))
        if (append && textEnd === null) report('warning', 'Continued text starts on a new page here, because the text before it is not always the same: it follows a label, a called scene, or the start of a loop, scene or event')
        const laid = all.map((n) => {
          const r = layoutDialogue(textOf(n, line), varIndex, from[n], area, face)
          r.problems.forEach((m) => problem(n, line.key, m))
          if (n && r.cuts !== layoutDialogue(textOf(0, line), varIndex, undefined, area, face).cuts) report('warning', `${names[n]}: ${r.cuts ? 'this text breaks off with {cut}, but the original does not' : 'the original breaks off with {cut}, but this text waits for a key'}`, { kind: 'language', id: p.languages[n - 1]!.id, command: line.key })
          if (!n && reading.history !== 'none' && r.values > LIMITS.historyValues) report('warning', `This text inserts ${r.values} numbers; the dialogue history shows 0 for those after the first ${LIMITS.historyValues}. Divide the text`)
          return r
        })
        textEnd = laid.map((r) => ({ x: r.endX, line: r.endLine }))
        return addString(laid.map((r) => r.bytes))
      },
      line(line) {
        if (!String(line.text ?? '').trim()) report('error', 'Choice option has no text')
        if (line.and && !String(line.and.text ?? '').trim()) report('error', `“${line.text}” in the settings menu has a value without a name`)
        return addString(all.map((n) => { const r = encodeLine(textOf(n, line), CHOICE_TEXT_WIDTH, varIndex, face); r.problems.forEach((m) => problem(n, line.key, m)); return r.bytes }))
      },
      caption(line, y, size) {
        if (!String(line.text ?? '').trim()) report('warning', 'Empty large text')
        if (y + size * 2 > 20) report('error', `Large text at height ${y} reaches below the screen; use ${20 - size * 2} or less`)
        e.op('CAPTION', addString(all.map((n) => { const r = encodeLine(textOf(n, line), Math.floor(228 / size), varIndex, face); r.problems.forEach((m) => problem(n, line.key, size === 2 ? `${m}. Shorten it or use the normal size` : m)); return r.bytes })), y, size)
      },
      menu(options, y) {
        const b = p.meta.ui.box, room = y === undefined ? Math.max(b.y, 20 - b.y - b.height) - 2 : 20 - y
        for (const n of all) {
          const size = menuSize(Math.max(0, ...options.map((o) => encodeLine(textOf(n, o), 9999, varIndex, face).width)), options.length, row)
          if (size.height > room) { report('error', `This menu is ${size.height * 8} pixels high, but there is only room for ${room * 8}. ${y === undefined ? 'Use fewer options, or a lower or smaller dialogue box in Interface' : 'Move the menu up in Interface'}`); break }
          if (size.width * size.height > menuTiles(b)) { report('error', `${n ? `${names[n]}: ` : ''}This menu is too large to show next to a dialogue box of this size. Use fewer or shorter options, or a smaller dialogue box in Interface`); break }
        }
      },
      menuWidth: (options) => menuSize(Math.max(...all.flatMap((n) => options.map((o) => encodeLine(textOf(n, o), 9999, varIndex, face).width))), 1, row).width,
      settings: p.meta.settings,
      object(id, run) {
        if (id === 'player') return 0
        if (id === 'self') { if (currentObject < 0) { report('error', '"This object" can only be used in a map object'); return 0 } return currentObject + 1 }
        const [m, o] = String(id).includes('/') ? String(id).split('/') : [null, String(id)]
        const map = m ? p.maps[maps.get(m) ?? -1] : currentMap
        const i = map ? map.objects.findIndex((x) => x.id === o) : -1
        if (i < 0) { report('error', `Unknown map object "${id}"`); return 0 }
        if (run && map!.objects[i]!.pages.some((g) => g.trigger === 'beside')) report('error', `${map!.objects[i]!.name} has events beside the story, which the story cannot run as well. Put the commands into a scene and call it from both`)
        return i + 1
      },
      mark(name) {
        const n = String(name ?? '').trim()
        if (!n) { report('error', 'The label has no name'); return }
        if (marks.has(n)) { report('error', `There are two labels called "${n}" here`); return }
        unknown = true; const label = { offset: -1 }; ir.push({ label }); marks.set(n, { label, at: ir.length })
      },
      jump(name) {
        const n = String(name ?? '').trim(), back = marks.get(n), label = { offset: -1 }
        if (back && !beside && !ir.slice(back.at).some((i) => 'op' in i && WAITS.has(i.op))) report('warning', 'This jump goes back without ever waiting for time or input; the game will appear frozen while it repeats')
        jumps.push({ name: n, label, at: { ...at } }); ir.push({ op: 'JMP', args: [label], source })
      },
      cell(id, x, y, layer, value) {
        const m = id ? p.maps[maps.get(String(id)) ?? -1] : currentMap
        if (!m) { report('error', id ? `Unknown map "${id}"` : 'Choose the map this tile belongs to'); return }
        if (x >= m.width || y >= m.height) { report('error', `Position (${x}, ${y}) is outside map ${m.name}`); return }
        const e = edited.get(m.id) ?? { cells: new Set<string>(), blocks: new Set<number>() }; edited.set(m.id, e)
        e.cells.add(`${layer}/${x}/${y}`)
        if (e.cells.size === LIMITS.mapEdits + 1) report('error', `Commands change more than ${LIMITS.mapEdits} different cells of ${m.name}. Use a map variation for large changes`)
        if (layer !== 'collision' && value >= 0) e.blocks.add(value)
        ir.push({ op: 'TILE', args: [maps.get(m.id)!, layer === 'collision' ? 3 : LAYERS.indexOf(layer), y * m.width + x, value < 0 ? NONE16 : value], source })
      },
      spawnCheck(id, x, y) {
        const m = p.maps[maps.get(String(id)) ?? -1]
        if (!m) return
        if (x >= m.width || y >= m.height) report('error', `Position (${x}, ${y}) is outside map ${m.name}`)
        else if (m.collision[y]![x]) report('warning', `Arrival position (${x}, ${y}) on ${m.name} is solid`)
      },
      error: (m) => report('error', m), warn: (m) => report('warning', m),
    }
    const run = (list: Command[], again = false) => {
      const clashes = effectClashes(list, !!currentMap, again)
      for (const c of list) {
        const def = COMMANDS.get(c.type), outer = source
        at = { ...base, command: c.id }
        if (!def) { report('error', `Unknown command "${c.type}"`); continue }
        const no = beside ? besideProblem(c) : null
        if (beside && no) { report('error', base.kind === 'scene' ? `${no}. This scene is called by such an event (${beside.name})` : no); continue }
        let bad = false
        for (const fd of def.fields) if (fd.kind === 'number' && (!fd.when || fd.when(c))) {
          const v = c[fd.key]
          if (typeof v !== 'number' || !Number.isInteger(v) || (fd.min !== undefined && v < fd.min) || (fd.max !== undefined && v > fd.max)) {
            report('error', `${fd.label} must be a whole number${fd.min !== undefined ? ` from ${fd.min}` : ''}${fd.max !== undefined ? ` to ${fd.max}` : ''}`); bad = true
          }
        }
        if (bad) continue
        clashes.get(c)?.forEach((m) => report('warning', m))
        source = c.id; entry = textEnd; blocks = []; unknown = false
        def.compile(c, e)
        at = { ...base, command: c.id }
        if (blocks.length) textEnd = meet(c.type === 'if' && (c.else as Command[] | undefined)?.length ? blocks : [entry, ...blocks])
        if (unknown) textEnd = null
        if (c.type === 'hideBox' || c.type === 'caption') textEnd = empty()
        if (c.type === 'break') broken.at(-1)?.push(textEnd)
        if (['break', 'jump', 'return', 'gotoScene', 'endGame'].includes(c.type)) textEnd = undefined
        source = outer
      }
    }
    run(commands, !!beside && base.kind === 'map')
    for (const j of jumps) {
      const m = marks.get(j.name)
      if (!m) { report('error', `There is no label called "${j.name}" in this scene or event`, j.at); ir.push({ label: j.label }); continue }
      for (const i of ir) if ('op' in i) i.args = i.args.map((a) => (a === j.label ? m.label : a))
    }
    at = base
    ir.push({ op: tail, args: [] })
    return ir
  }

  function expr(x: Expr, e: Pick<Emitter, 'op' | 'ref'>, depth = 1): void {
    if (depth > 12) { report('error', 'Expression is nested too deeply'); return }
    if (typeof x === 'number' && Number.isInteger(x) && Math.abs(x) <= 0x7fffffff) { e.op('PUSH', x); return }
    if (x && typeof x === 'object' && 'var' in x) { e.op('LOAD', e.ref('variable', x.var)); return }
    if (x && typeof x === 'object' && 'op' in x && x.args?.length) {
      const name = x.op.toUpperCase() as 'ADD'
      expr(x.args[0]!, e, depth + 1)
      if (x.op === 'not' || x.op === 'neg' || x.op === 'rand') { e.op(name); return }
      if (x.args.length < 2 && x.op !== 'and' && x.op !== 'or') { report('error', 'Incomplete expression'); return }
      for (const a of x.args.slice(1)) { expr(a, e, depth + 1); e.op(name) }
      return
    }
    report('error', 'Invalid expression')
  }
  const condition = (x: Expr | null): number => {
    if (x === null || x === undefined) return NONE32
    const ir: IrItem[] = []
    expr(x, {
      op: (op, ...args) => { ir.push({ op, args }) },
      ref: (_, id) => { const i = vars.get(String(id)); if (i === undefined) report('error', id ? `Unknown variable "${id}"` : 'No variable selected'); return i ?? 0 },
    })
    ir.push({ op: 'END', args: [] })
    return code.encode(ir)
  }

  const programs = new Map<number, Program>(), keep = (ir: IrItem[]): number => { const o = code.encode(ir); programs.set(o, { ir, at }); return o }

  // --- Scenes. Ending a called scene returns; ending an outermost one finishes.
  for (const s of p.scenes) { at = { kind: 'scene', id: s.id }; scriptOffsets.push(keep(lower(s.commands, 'RET'))) }

  // --- Maps
  type Page = { cond: number; script: number; sheet: number; dir: number; trigger: number; flags: number; move: number; speed: number; path: PathPoint[]; pathMode: number }
  const compiledMaps: { map: GameMap; pages: Page[][]; patches: number[]; enter: number }[] = []
  for (const m of p.maps) {
    at = { kind: 'map', id: m.id }; currentMap = m; currentObject = -1
    const shape = (g: number[][]) => g.length === m.height && g.every((r) => r.length === m.width)
    if (!LAYERS.every((l) => shape(m.layers[l])) || !shape(m.collision)) report('error', 'Map layers do not match the map size')
    if (m.width < 1 || m.height < 1 || m.width * m.height > LIMITS.mapCells) report('error', `Map is ${m.width}x${m.height}; at most ${LIMITS.mapCells} cells fit in memory`)
    if (m.objects.length > LIMITS.mapObjects) report('error', `Map has ${m.objects.length} objects; the limit is ${LIMITS.mapObjects}`)
    if (m.patches.length > LIMITS.patches) report('error', `Map has ${m.patches.length} variations; the limit is ${LIMITS.patches}`)
    let enter = NONE16
    if (m.onEnter.length) { enter = scriptOffsets.length; scriptOffsets.push(keep(lower(m.onEnter, 'RET'))) }
    const pages = m.objects.map((o, oi) => {
      at = { kind: 'map', id: m.id, object: o.id }
      if (o.x < 0 || o.y < 0 || o.x + o.width > m.width || o.y + o.height > m.height) report('error', `${o.name} is outside the map`)
      if (!o.pages.length) report('warning', `${o.name} has no pages and does nothing`)
      return o.pages.map((g): Page => {
        at = { kind: 'map', id: m.id, object: o.id, page: g.id }; currentObject = oi
        if (!Number.isInteger(g.speed) || g.speed < 1 || g.speed > 8) report('error', 'Speed must be 1 to 8 pixels per frame')
        const here = at
        const cond = condition(g.condition)
        if (g.trigger === 'beside' && !g.commands.length) report('warning', `${o.name} runs beside the story, but has no commands`)
        const script = g.commands.length ? keep(lower(g.commands, 'RET', g.trigger === 'beside' ? { key: `beside ${m.id}/${o.id}/${g.id}`, name: `${m.name}: ${o.name}${o.pages.length > 1 ? `, state ${o.pages.indexOf(g) + 1}` : ''}` } : undefined)) : NONE32
        at = here
        let path: PathPoint[] = []
        if (g.movement === 'path') {
          const l = g.path?.points ?? []
          if (!l.length) report('warning', `${o.name} should follow a path, but it has no points yet. Draw it on the map`)
          else if (!l.every((q) => Number.isInteger(q.x) && Number.isInteger(q.y) && Number.isInteger(q.wait ?? 0) && (q.wait ?? 0) >= 0 && (q.wait ?? 0) <= 3600)) report('error', `The path of ${o.name} needs whole cells and waits of 0 to 3600 frames`)
          else if (l.some((q) => o.x + q.x < 0 || o.y + q.y < 0 || o.x + q.x >= m.width || o.y + q.y >= m.height)) report('error', `The path of ${o.name} leaves the map. Move or remove the points outside`)
          else if (cornersOf(g.path!).length > LIMITS.pathPoints) report('error', `The path of ${o.name} has ${cornersOf(g.path!).length} points and corners; the limit is ${LIMITS.pathPoints}`)
          else {
            path = cornersOf(g.path!); const wall = cellsOf(o, g.path!).find(([x, y]) => m.collision[y]?.[x])
            if (wall) report('warning', `The path of ${o.name} leads through a wall at ${wall[0]}, ${wall[1]}, where the figure stops. Draw it around the wall, unless a variation or command opens the way`)
          }
        }
        return { path: path.map((q) => ({ ...q, x: o.x + q.x, y: o.y + q.y })), pathMode: ['circle', 'back', 'once'].indexOf(g.path?.mode ?? 'circle'), cond, script, sheet: g.sheet ? useAsset('sheet', g.sheet) : NONE16, dir: DIRECTIONS.indexOf(g.direction), trigger: TRIGGERS.indexOf(g.trigger),
          flags: (g.solid ? 1 : 0) | (g.facePlayer ? 2 : 0), move: g.movement === 'wander' ? 1 : path.length ? 2 : 0, speed: g.speed }
      })
    })
    at = { kind: 'map', id: m.id }
    const running = m.objects.filter((o) => o.pages.some((g) => g.trigger === 'beside'))
    if (running.length > LIMITS.beside) report('error', `Map has ${running.length} objects with events beside the story; the limit is ${LIMITS.beside}. Put several into one event`)
    const sprited = m.objects.filter((o) => o.pages.some((g) => g.sheet)).length + 1
    if (weather && sprited === LIMITS.mapSprites) report('error', `Map has ${sprited} visible characters including the player; in a game with weather the limit is ${LIMITS.mapSprites - 1}. Remove one, or the Weather command`)
    if (sprited > LIMITS.mapSprites) report('error', `Map has ${sprited} visible characters including the player; the limit is ${LIMITS.mapSprites}`)
    const sheets = new Set([p.meta.player.sheet, ...m.objects.flatMap((o) => o.pages.map((g) => g.sheet))].filter(Boolean)).size
    if (weather && sheets === LIMITS.mapSheets) report('error', `Map uses ${sheets} different walking sheets; in a game with weather the limit is ${LIMITS.mapSheets - 1}`)
    if (sheets > LIMITS.mapSheets) report('error', `Map uses ${sheets} different walking sheets; the limit is ${LIMITS.mapSheets}`)
    compiledMaps.push({ map: m, pages, patches: m.patches.map((q) => condition(q.condition)), enter })
  }
  currentMap = null; currentObject = -1
  at = { kind: 'project', id: p.meta.id }
  const playerSheet = p.meta.player.sheet ? useAsset('sheet', p.meta.player.sheet) : NONE16
  if (p.maps.length && playerSheet === NONE16 && !p.meta.player.sheet) report('warning', 'No walking sheet is set for the player; the player will be invisible')
  if (!WALKING.includes(p.meta.player.walking)) report('error', `Players walk by ${WALKING.join(', ')}, not "${p.meta.player.walking}"`)
  if (![1, 2, 4].includes(p.meta.player.speed)) report('error', 'Player speed must be 1, 2 or 4 pixels per frame')

  // --- Saving
  let menu = NONE16
  if (p.meta.menuScene) {
    const i = scenes.get(p.meta.menuScene)
    if (i === undefined) report('error', `The START menu scene "${p.meta.menuScene}" does not exist`); else menu = i
  }
  const persistent = p.variables.flatMap((v, i) => (v.persistent && opt.overrides?.[v.id] === undefined ? [i] : []))
  if (persistent.length > LIMITS.persistent) report('error', `${persistent.length} variables are kept between games; the limit is ${LIMITS.persistent}`)
  if (!Number.isInteger(slots) || slots < 1 || slots > 6) report('error', 'The number of save slots must be 1 to 6')
  if (p.meta.title) for (const n of ['title', 'setting', 'gallery']) hiddenVar(n)
  const gallery = p.meta.title && !opt.sampleTitle ? p.meta.gallery?.pictures ?? [] : []
  if (gallery.length) {
    at = { kind: 'ui', id: 'gallery' }
    const shown = new Set<unknown>([p.meta.title!.picture]), look = (l: Command[]) => walkCommands(l, (c) => { for (const fd of COMMANDS.get(c.type)?.fields ?? []) if (fd.kind === 'picture') shown.add(c[fd.key]) })
    for (const x of p.scenes) look(x.commands)
    for (const m of p.maps) { look(m.onEnter); for (const o of m.objects) for (const g of o.pages) look(g.commands) }
    for (const id of gallery) if (!shown.has(id) && assets.has(id)) report('warning', `The game never shows “${assets.get(id)!.name}”, so players cannot unlock it in the gallery`)
    if (new Set(gallery).size < gallery.length) report('error', 'A picture is in the gallery twice')
    if (gallery.length > LIMITS.gallery) report('error', `The gallery has ${gallery.length} pictures; the limit is ${LIMITS.gallery}`)
    else if (persistent.length * 2 + gallery.length > 243) report('error', `${persistent.length} variables kept between games and ${gallery.length} gallery pictures do not fit into save memory together. Remove ${persistent.length * 2 + gallery.length - 243} pictures, or half as many variables`)
    at = { kind: 'project', id: p.meta.id }
  }
  const galleryIds = gallery.map((id) => { at = { kind: 'ui', id: 'gallery' }; const i = useAsset('picture', id); at = { kind: 'project', id: p.meta.id }; return i })
  // Mirrors save.c: header, call stack, references, variables, characters, then the largest map.
  const save = saves ? { need: 4 * (6 + 18 + 3 + (varInit.length - persistent.length) * 2 + 3 + 16 + 1 + 4 + 2 + 1 + 4 * 3 + 4 + Math.max(0, ...p.maps.map((m) => m.objects.length * 5 + 4 + (edited.get(m.id)?.cells.size ?? 0) * 2))), room: Math.floor((32768 - (reading.skip === 'read' ? 4096 : 2048)) / (slots + 1) / 4) * 4 } : null
  if (save && save.need > save.room) report('error', `A saved game can need ${save.need} bytes, but a slot holds ${save.room}. Use fewer save slots or fewer variables`)

  // --- Start point
  let start = scenes.get(opt.startScene ?? p.meta.startScene)
  if (start === undefined) { report('error', `Start scene "${opt.startScene ?? p.meta.startScene}" does not exist`); start = 0 }
  // A scene played alone that the game runs from a map needs that map to return to.
  const from = opt.startScene !== undefined && opt.startScene !== p.meta.startScene ? mapBefore(p, opt.startScene) : null
  if (from) {
    const into = start; start = scriptOffsets.length
    scriptOffsets.push(keep([{ op: 'MAP', args: [maps.get(from.map)!, from.x, from.y, 0] }, { op: 'SKIP_ENTER', args: [] }, { op: 'GOTO', args: [into] }]))
  }
  if (opt.startMap) {
    start = scriptOffsets.length
    scriptOffsets.push(keep(lower([{ id: '', type: 'changeMap', map: opt.startMap.map, x: opt.startMap.x, y: opt.startMap.y, direction: 'down', transition: 'cut' }], 'RET')))
  }

  if (p.meta.title && opt.startScene === undefined && !opt.startMap) {
    const t = p.meta.title; at = { kind: 'ui', id: 'title' }
    const ok = [t.headingY, t.menuY].every((v) => Number.isInteger(v) && v >= 0 && v < 20) && (t.headingSize === 1 || t.headingSize === 2)
    if (!ok) report('error', 'Positions on the title screen must be whole numbers from 0 to 19')
    else {
      const ir = lower([{ id: TITLE_ID, type: 'titleScreen', title: t, gallery: p.meta.gallery, slots: saves || opt.sampleTitle ? slots : 0, sample: !!opt.sampleTitle, start }], 'RET')
      start = scriptOffsets.length; scriptOffsets.push(keep(ir))
    }
    at = { kind: 'project', id: p.meta.id }
  }

  if (names.length > 1 && p.meta.askLanguage && opt.language === undefined && opt.startScene === undefined && !opt.startMap) {
    at = { kind: 'language', id: p.languages[0]!.id }
    const ir = lower([{ id: LANGUAGE_ID, type: 'firstLanguage', start }], 'RET')
    start = scriptOffsets.length; scriptOffsets.push(keep(ir))
    at = { kind: 'project', id: p.meta.id }
  }

  // --- Reachability from the project start, over scene and map references
  {
    const seenS = new Set<string>(), seenM = new Set<string>()
    const visit = (cmds: Command[]) => walkCommands(cmds, (c) => {
      for (const fd of COMMANDS.get(c.type)?.fields ?? []) {
        if (fd.passive) continue
        if (fd.kind === 'scene') scene(String(c[fd.key]))
        if (fd.kind === 'map') map(String(c[fd.key]))
      }
    })
    const scene = (id: string) => { if (seenS.has(id)) return; const i = scenes.get(id); if (i === undefined) return; seenS.add(id); visit(p.scenes[i]!.commands) }
    const map = (id: string) => { if (seenM.has(id)) return; const i = maps.get(id); if (i === undefined) return; seenM.add(id); const m = p.maps[i]!; visit(m.onEnter); m.objects.forEach((o) => o.pages.forEach((g) => visit(g.commands))) }
    scene(p.meta.startScene); if (p.meta.menuScene) scene(p.meta.menuScene)
    for (const s of p.scenes) if (!seenS.has(s.id)) report('warning', `Scene "${s.name}" can never be reached`, { kind: 'scene', id: s.id })
    for (const m of p.maps) if (!seenM.has(m.id)) report('warning', `Map "${m.name}" can never be reached`, { kind: 'map', id: m.id })
  }

  // --- Emit
  const w = new Writer(), sections: Record<string, number> = {}, assetReport: Report['assets'] = [], mapReport: MapBudget[] = []
  const section = async (name: string, body: () => void | Promise<void>) => { const s = w.align(); await body(); w.align(); sections[name] = (sections[name] ?? 0) + w.len - s }
  const HEADER = 160
  w.bytes(new Uint8Array(HEADER))
  let nStrings = 0
  const offs = { strings: 0, scripts: 0, pictures: 0, sprites: 0, maps: 0, sheets: 0, vars: 0, speakers: 0, languages: 0, font: 0, ui: 0, code: 0 }
  const table = (list: number[]) => { const o = w.align(); list.forEach((x) => w.u32(x)); return o }

  const texts = strings.length // those a script says; names follow
  const speakers = p.characters.map((c) => {
    at = { kind: 'character', id: c.id }; const line: Line = { text: c.displayName, key: `character/${c.id}` }
    strings.push(all.map((n) => { const r = encodeLine(textOf(n, line), NAME_TEXT_WIDTH, varIndex, face); r.problems.forEach((m) => problem(n, line.key, m)); return r.bytes }))
    return strings.length - 1
  })
  at = { kind: 'project', id: p.meta.id }
  if (face.glyphs.length > FONT_LIMITS.glyphs) report('error', `The game uses ${face.glyphs.length} different characters; the limit is ${FONT_LIMITS.glyphs}`, { kind: 'ui', id: 'font' })
  if (face.borrowed.size) report('warning', `The font lacks ${[...face.borrowed].slice(0, 20).join(' ')}${face.borrowed.size > 20 ? ' …' : ''}. The built-in font is used for ${face.borrowed.size === 1 ? 'it' : 'them'}`, { kind: 'ui', id: 'font' })

  await section('Font and interface', () => {
    offs.font = w.align()
    const wide = face.wide
    w.u16(face.glyphs.length); w.bytes([data.height, row, wide ? 1 : 0, 0, 0, 0])
    face.glyphs.forEach((g) => w.u8(g.width)); if (wide) w.align(2)
    for (const g of face.glyphs) if (wide) g.rows.forEach((r) => w.u16(r)); else w.bytes(g.rows)
    if (data !== BUILTIN) assetReport.push({ id: p.meta.font!, kind: 'font', bytes: w.len - offs.font, tiles: 0, colors: 0 })
    offs.ui = w.align()
    const t = p.meta.theme
    const pal = [0, hex15(t.box), hex15(t.text), hex15(t.shadow), hex15(t.border), hex15(t.outline), hex15(t.accent), hex15(t.selection)]
    frame?.colors.forEach((c, i) => { pal[FRAME_COLORS[i]!] = c })
    for (let i = 0; i < 16; i++) w.u16(pal[i] ?? 0)
    w.bytes([p.meta.text.framesPerChar, ui.box.x, ui.box.y, ui.box.width, ui.box.height, ui.box.padX, ui.box.padY, SIDES.indexOf(ui.name), SIDES.indexOf(ui.menu), FRAMES.indexOf(ui.frame), SKIPS.indexOf(reading.skip), reading.autoDelay])
    const mask = { none: 0, select: 4, r: 256, l: 512 }
    w.u16(mask[reading.auto]); w.u16(mask[reading.history])
    w.u32(key(strings.slice(0, texts).map((s) => s.join('|')).join('/'))); w.u16(Math.min(texts, 0xffff)); w.bytes([frame?.inset ?? 0, 0]); w.u32(frame ? w.len + 4 : 0)
    if (frame) w.bytes(frameTiles(frame))
    if (reading.skip === 'read' && texts > LIMITS.readTexts) report('warning', `The game has ${texts} different texts; only the first ${LIMITS.readTexts} can be remembered as read. The others cannot be skipped`, { kind: 'ui', id: 'reading' })
  })
  await section('Story text', () => {
    at = { kind: 'project', id: p.meta.id }
    // Texts that are the same in several languages are stored once.
    const stored = new Map<string, number>(), put = (b: number[]) => { const k = b.join(); let a = stored.get(k); if (a === undefined) { a = w.len; stored.set(k, a); w.bytes(b) } return a }
    offs.strings = table(all.flatMap((n) => strings.map((s) => s[n]!)).map(put)); nStrings = strings.length
    offs.languages = table([key('language'), ...p.languages.map((l) => key(`language ${l.id}`))])
    p.languages.forEach((l, i) => {
      const where: Location = { kind: 'language', id: l.id }, m = missing[i]!.size, o = old[i]!.size
      if (m) report('warning', `${l.name}: ${m} text${m === 1 ? ' is' : 's are'} not translated and will appear in ${p.meta.language}`, where)
      if (o) report('warning', `${l.name}: ${o} translation${o === 1 ? ' belongs' : 's belong'} to an earlier version of the text`, where)
    })
    offs.speakers = w.align()
    p.characters.forEach((c, i) => { w.u16(speakers[i]!); w.u16(hex15(c.color)) })
  })
  const extra = { keys: 0, sites: 0, persist: 0, gallery: 0 }
  await section('Story logic', () => {
    offs.code = w.align(); w.bytes(code.bytes)
    offs.scripts = table(scriptOffsets)
    if (varInit.length > LIMITS.variables) report('error', `Too many variables (${varInit.length}; the limit is ${LIMITS.variables})`)
    offs.vars = table(varInit)
    const hiddenNames = [...hidden.keys()].map((n) => key(`hidden ${n}`))
    const spriteKeys = used.sprite.map((id) => key(`${faces.has(id) ? 'expression' : 'asset'} ${id}`)), names = (kind: string, l: { id: string }[]) => l.map((x) => key(`${kind} ${x.id}`))
    const groups = [[...names('variable', p.variables), ...hiddenNames], names('map', p.maps), used.picture.map((id) => key(`asset ${id}`)), spriteKeys, names('character', p.characters), used.music.map((id) => key(`asset ${id}`)), background.map((id) => key(`asset ${id}`))]
    if (save) for (const g of [...groups, sites.map((s) => s[1])]) if (new Set(g).size !== g.length) report('error', 'Two ids get the same save key. Give one of the newest items another id')
    extra.keys = table(groups.flat())
    extra.sites = w.align(); sites.forEach(([l, k]) => { w.u32(l.offset); w.u32(k) })
    extra.persist = w.align(); persistent.forEach((i) => w.u16(i)); extra.gallery = w.align(); galleryIds.forEach((i) => w.u16(i)); w.align()
  })

  let cacheFile = ''
  const cached = <T>(key: unknown[], make: () => T): T => {
    const k = `${cacheFile}|${JSON.stringify(key)}`
    const hit = opt.cache?.get(k) as T | undefined
    if (hit !== undefined) return hit
    const v = make(); opt.cache?.set(k, v); return v
  }
  const art = async <T>(id: string, fn: (img: Rgba, a: Asset) => T): Promise<T | null> => {
    const a = assets.get(id)!
    cacheFile = a.file
    try {
      const png = (opt.cache?.get(`${a.file}|`) as Rgba | undefined) ?? decodePng(await opt.readAsset(a.file))
      opt.cache?.set(`${a.file}|`, png)
      return fn(png, a)
    }
    catch (err) { report('error', `${a.name}: ${(err as Error).message}`, { kind: 'asset', id }); return null }
  }
  const checked = new Set<string>(), palettes = new Map(p.meta.palettes.map((x) => [x.id, x]))
  /** What the shared palette and the asset itself do to the colours. */
  const lookFor = (a: Recolorable): ColorLook => {
    const s = a.palette ? palettes.get(a.palette) : undefined
    if (a.palette && !s) throw new Error('uses a shared palette that no longer exists. Choose another one, or let it have its own colours')
    if (s && !checked.has(`palette ${s.id}`)) {
      checked.add(`palette ${s.id}`)
      const where: Location = { kind: 'palette', id: s.id }, wrong = [...s.colors, ...(s.recolor ?? []).flatMap((x) => [x.from, x.to])].find((c) => !/^#[0-9a-f]{6}$/i.test(c)), have = new Set(s.colors.map(hex15)), gone = (s.recolor ?? []).filter((x) => !have.has(hex15(x.from))).map((x) => x.from)
      if (wrong !== undefined) report('error', `${s.name}: "${wrong}" is not a colour written like #ff8080`, where)
      else if (have.size > PALETTE_COLORS) report('error', `${s.name} has ${have.size} colours; the limit is ${PALETTE_COLORS}`, where)
      else if (!s.colors.length) report('warning', `${s.name} has no colours, so the pictures that share it keep their own`, where)
      else if (gone.length) report('warning', `${s.name}: ${gone.join(', ')} should get another colour, but ${gone.length > 1 ? 'are' : 'is'} no longer in the palette`, where)
    }
    return lookOf(a, p.meta.palettes)
  }
  const lookKey = (a: Asset) => ('palette' in a || 'recolor' in a ? [(a as Recolorable).recolor, palettes.get((a as Recolorable).palette ?? '')?.colors, palettes.get((a as Recolorable).palette ?? '')?.recolor] : 0)
  /** The colours that are replaced. `there` tells what the picture has to offer. */
  const recolorOf = (a: Recolorable, there: () => Iterable<number>): ((c: number) => number) => {
    const list = a.recolor ?? []
    if (!list.length) return lookFor(a).turn
    for (const x of list) for (const c of [x.from, x.to]) if (!/^#[0-9a-f]{6}$/i.test(c)) throw new Error(`has a replaced colour that is not written like #ff8080`)
    if (new Set(list.map((x) => hex15(x.from))).size < list.length) throw new Error('replaces the same colour twice')
    if (!checked.has(a.id)) {
      checked.add(a.id)
      const have = new Set(there()), gone = list.filter((x) => !have.has(hex15(x.from))).map((x) => x.from)
      if (gone.length) report('warning', `${a.name}: ${gone.slice(0, 4).join(', ')}${gone.length > 4 ? ` and ${gone.length - 4} more` : ''} should get another colour, but ${gone.length > 1 ? 'are' : 'is'} no longer in the converted picture. Choose the new colour again, or remove the change`, { kind: 'asset', id: a.id })
    }
    return lookFor(a).turn
  }
  /** A character sprite, or a part of a face, with its own new colours. */
  const sprited = (img: Rgba, a: Asset): Rgba => {
    if (a.kind !== 'sprite') return img
    const { only } = lookFor(a); recolorOf(a, () => cached(['sprite', a.dither, only], () => convertSprite(img, a.dither, only)).palette.slice(1))
    return isRecolored(a, p.meta.palettes) ? cached(['recolored', a.dither, lookKey(a)], () => recolored(a, img, p.meta.palettes)) : img
  }
  type Cycles = { colors: number[]; frames: number }[]
  const cyclesOf = (a: PictureAsset | TilesetAsset): Cycles => {
    const list = a.cycles ?? []
    if (list.length > LIMITS.cycles) throw new Error(`has ${list.length} groups of cycling colours; the limit is ${LIMITS.cycles}`)
    return list.map((g, i) => {
      const what = `colour cycle ${i + 1}`
      if (g.colors.length < 2 || g.colors.length > 16) throw new Error(`${what} needs 2 to 16 colours`)
      if (g.colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) throw new Error(`${what} has a colour that is not written like #ff8080`)
      if (!Number.isInteger(g.frames) || g.frames < 1 || g.frames > 240) throw new Error(`${what} must wait 1 to 240 frames between steps`)
      return { colors: g.colors.map(hex15), frames: g.frames }
    })
  }
  /** Entries of the palette that take part. Entry 0 of each bank is transparent. */
  const putCycles = (a: PictureAsset | TilesetAsset, groups: Cycles, palette: number[], turn = (c: number) => c): number => {
    if (!groups.length) return 0
    const where: Location = { kind: 'asset', id: a.id }, bank = a.kind === 'tileset' ? 16 : 256, taken = new Set<number>()
    const lists = groups.map((g, n) => {
      const found = palette.flatMap((c, i) => (i % bank && g.colors.includes(c) && !taken.has(i) ? [[i, g.colors.indexOf(c)] as const] : []))
      found.forEach(([i]) => taken.add(i))
      const missing = a.cycles![n]!.colors.filter((_, k) => !palette.some((c, i) => i % bank && c === g.colors[k]))
      // The blocks of one map need not show every colour; the picture as a whole does.
      if (a.kind === 'picture' && missing.length) report('warning', `${a.name}: colour cycle ${n + 1} contains ${missing.join(', ')}, which is nowhere in the picture. That colour passes through the others, but has no place of its own`, where)
      return found
    })
    const all = lists.reduce((n, l) => n + l.length, 0)
    if (all > LIMITS.cycled) throw new Error(`the cycling colours take ${all} places in the palettes; the limit is ${LIMITS.cycled}. Use fewer colours, or draw them in fewer different tiles`)
    const at = groups.map((g, n) => { const colors = w.align(); g.colors.forEach((c) => w.u16(turn(c))); const entries = w.align(); lists[n]!.forEach((e) => w.bytes([...e])); return [colors, entries] as const })
    const start = w.align()
    groups.forEach((g, n) => { w.bytes([g.colors.length, g.frames]); w.u16(lists[n]!.length); w.u32(at[n]![0]); w.u32(at[n]![1]) })
    return start
  }
  await section('Pictures', async () => {
    const o: number[] = []
    for (const id of used.picture) {
      const s = w.len
      await art(id, (img, a) => {
        if (a.kind !== 'picture') return
        if (img.width < 240 || img.height < 160) report('warning', `${a.name} is ${img.width}x${img.height} and will be enlarged to 240x160`, { kind: 'asset', id })
        const groups = cyclesOf(a), keep = groups.flatMap((g) => g.colors), { only } = lookFor(a), c = cached(['picture', a.colors, a.dither, keep, only], () => convertPicture(img, a.colors, a.dither, keep, only)), turn = recolorOf(a, () => c.palette.slice(1)), cycles = putCycles(a, groups, c.palette, turn)
        const small = cached(['small', a.colors, a.dither, keep, only], () => squeeze(c.tiles)), packed = small.length < c.tiles.length * 0.9
        const pal = w.colors(c.palette.map((v, i) => (i ? turn(v) : v))), tiles = w.blob(packed ? small : c.tiles), map = w.align()
        c.map.forEach((v) => w.u16(v))
        o.push(w.align())
        w.u16(c.nTiles); w.u16(Math.ceil(c.palette.length / 16) * 16); w.u16(groups.length); w.u16(packed ? 1 : 0); w.u32(pal); w.u32(tiles); w.u32(map); w.u32(cycles)
        assetReport.push({ id, kind: a.kind, bytes: w.len - s, tiles: c.nTiles, colors: c.palette.length - 1 })
      })
    }
    offs.pictures = table(o)
  })
  const spriteCosts: { pieces: number; line: number }[] = []
  await section('Characters', async () => {
    let facesKey = ''
    const o: number[] = []
    for (const id of used.sprite) {
      const s = w.len, drawn = faces.get(id), layers: DrawnLayer[] = [], name = drawn && `${drawn.who.name}: ${drawn.x.name}`
      if (drawn) {
        const at: Location = { kind: 'character', id: drawn.who.id }, files: string[] = []
        for (const [i, l] of drawn.x.layers!.entries()) {
          const what = `${name}, layer ${i + 1}`, pictures: DrawnLayer['pictures'] = [], ids = l.moves === 'no' ? [l.asset] : [l.asset, ...l.others]
          if (!['no', 'blinks', 'talks'].includes(l.moves) || !Number.isInteger(l.x) || !Number.isInteger(l.y) || Math.abs(l.x) > 240 || Math.abs(l.y) > 240) { report('error', `${what} needs a place within the picture, and has to stay, blink or talk`, at); continue }
          if (l.others.length > FACE.others) { report('error', `${what} has ${l.others.length} pictures to move through; the limit is ${FACE.others}`, at); continue }
          if (l.moves === 'no' && !l.asset) { report('warning', `${what} shows nothing. Choose a picture, or remove the layer`, at); continue }
          if (l.moves !== 'no' && !l.others.length) report('warning', `${what} has no picture to change to, so it does not ${l.moves === 'blinks' ? 'blink' : 'talk'}`, at)
          for (const [k, a] of ids.entries()) {
            const there = assets.get(a); if (!a && !k) { pictures.push(null); continue }
            if (there?.kind !== 'sprite') { report('error', !a ? `${what} has a picture that is not chosen` : there ? `${what}: "${there.name}" is not a character sprite` : `${what}: missing character sprite "${a}"`, at); pictures.push(null); continue }
            files.push(`${there.file} ${JSON.stringify([there.dither, lookKey(there)])}`); pictures.push(await art(a, sprited))
          }
          const body = await art(drawn.x.asset, (img) => img)
          if (body && pictures.some((q) => q && (l.x < 0 || l.y < 0 || l.x + q.width > body.width || l.y + q.height > body.height))) report('warning', `${what} reaches beyond the picture below it, and is cut off there`, at)
          layers.push({ x: l.x, y: l.y, moves: l.moves, pictures })
        }
        facesKey = files.join('|')
      }
      await art(drawn?.x.asset ?? id, (img, a) => {
        if (img.width > 240 || img.height > 160) throw new Error(`${img.width}x${img.height} is larger than the screen (240x160)`)
        const dither = a.kind === 'sprite' && a.dither, only = a.kind === 'sprite' ? lookFor(a).only : undefined
        const c: ConvertedSprite & Partial<ConvertedFace> = drawn ? cached(['face', dither, lookKey(a), facesKey, layers.map((l) => [l.x, l.y, l.moves, l.pictures.map((q) => !!q)])], () => convertFace(sprited(img, a), layers, dither, !!only)) : cached(['sprite', dither, only], () => convertSprite(img, dither, only)), parts = c.parts ?? []
        if (c.nTiles > LIMITS.spriteTiles) throw new Error(`needs ${c.nTiles} tiles of sprite memory; the limit is ${LIMITS.spriteTiles}. Make the figure smaller (for example 96x128)`)
        if (c.pieces.length > LIMITS.spritePieces) throw new Error(`needs ${c.pieces.length} hardware objects; the limit is ${LIMITS.spritePieces}. Simplify the outline`)
        if (!c.pieces.length) throw new Error('the image is completely transparent')
        spriteCosts[used.sprite.indexOf(id)] = { pieces: c.pieces.length, line: widestLine(c.pieces) }
        const turn = !drawn && a.kind === 'sprite' ? recolorOf(a, () => c.palette.slice(1)) : (v: number) => v // in faces it has happened already
        const pal = w.colors(c.palette.map((v, i) => (i ? turn(v) : v))), tiles = w.blob(c.tiles)
        let moves = 0
        if (parts.length) {
          const at = parts.map((q) => { const data = w.blob(q.data), runs = w.align(); q.runs.forEach((r) => { w.u16(r[0]); w.u16(r[1]) }); return [data, runs] as const })
          moves = w.align(); w.bytes([c.eyes!, c.mouth!, parts.length, 0]); parts.forEach((q, i) => { w.bytes([q.by, q.runs.length]); w.u16(q.tiles); w.u32(at[i]![0]); w.u32(at[i]![1]) })
        }
        o.push(w.align())
        w.u16(c.width); w.u16(c.height); w.u16(c.pieces.length); w.u16(c.nTiles); w.u32(pal); w.u32(tiles); w.u32(moves)
        c.pieces.forEach((q) => { w.u16(q.x); w.u16(q.y); w.u16(q.tile); w.u8(q.shape); w.u8(q.size) })
        assetReport.push({ id, ...(name && { name }), kind: a.kind, bytes: w.len - s, tiles: c.nTiles, colors: c.palette.length - 1 })
      })
    }
    offs.sprites = table(o)
    const so: number[] = []
    for (const id of used.sheet) {
      const s = w.len
      await art(id, (img, a) => {
        if (a.kind !== 'sheet') return
        if (!Number.isInteger(a.stride) || a.stride < 1 || a.stride > 60) throw new Error('pixels per picture must be 1 to 60')
        const { only } = lookFor(a), c = cached(['sheet', a.frameWidth, a.frameHeight, only], () => convertSheet(img, a.frameWidth, a.frameHeight, only))
        const turn = recolorOf(a, () => c.palette.slice(1)), pal = w.colors(c.palette.map((v, i) => (i ? turn(v) : v))), tiles = w.blob(c.tiles)
        so.push(w.align())
        w.bytes([c.width, c.height, c.frames, c.directions, c.shape, c.size, c.tilesPerFrame, a.stride]); w.u32(pal); w.u32(tiles)
        assetReport.push({ id, kind: a.kind, bytes: w.len - s, tiles: c.tilesPerFrame * c.frames * c.directions, colors: c.palette.length - 1 })
      })
    }
    offs.sheets = table(so)
  })
  await section('Maps', async () => {
    const o: number[] = []
    for (const { map: m, pages, patches, enter } of compiledMaps) {
      at = { kind: 'map', id: m.id }
      if (useAsset('tileset', m.tileset) === NONE16) continue
      const blocks = [...new Set([...LAYERS.flatMap((l) => m.layers[l].flat()), ...m.patches.flatMap((q) => q.cells.filter((c) => c.layer !== 'collision').map((c) => c.tile)), ...(edited.get(m.id)?.blocks ?? [])])].filter((t) => t >= 0).sort((a, b) => a - b)
      const conv = await art(m.tileset, (image, a) => {
        const set = a as TilesetAsset, palettes = p.meta.palettes, { only } = lookFor(set)
        recolorOf(set, () => cached(['colours', only], () => new Set(beforeRecolor(set, image, only).pixels)))
        const img = isRecolored(set, palettes) ? cached(['recolored', lookKey(set), cycleColors(set)], () => recolored(set, image, palettes)) : image
        const count = Math.floor(img.width / 16) * Math.floor(img.height / 16)
        if (blocks.some((b) => b >= count)) throw new Error(`the image has ${count} blocks but map ${m.name} uses block ${blocks.at(-1)}`)
        const runs = blockAnimations((a as TilesetAsset).animations ?? [], Math.floor(img.width / 16), count).filter((r) => blocks.includes(r.blocks[0]!))
        return cached(['tiles', blocks, runs, lookKey(set), cycleColors(set)], () => convertTileset(img, blocks, runs))
      })
      if (!conv) continue
      if (conv.reducedTo) report('warning', `The tiles need more colours than the hardware has and were reduced to ${conv.reducedTo}`)
      if (conv.nTiles > LIMITS.mapTiles) { report('error', `Map needs ${conv.nTiles} unique 8x8 tiles; the limit is ${LIMITS.mapTiles}`); continue }
      const animated = conv.moving.reduce((n, g) => n + g.count, 0)
      if (animated > ANIMATION.tiles) { report('error', `Map shows ${animated} animated 8x8 tiles; the limit is ${ANIMATION.tiles} (${ANIMATION.tiles / 4} blocks that differ everywhere). Use fewer or smaller animations on this map`); continue }
      if (conv.moving.length > ANIMATION.timings) { report('error', `Map shows animations with ${conv.moving.length} different timings; the limit is ${ANIMATION.timings}. Give some of them the same number of pictures and frames`); continue }
      const metaOf = new Map(blocks.map((b, i) => [b, i + 1])), meta = (t: number) => (t < 0 ? 0 : metaOf.get(t)!)
      const pal = w.colors(conv.palettes.flat().length ? conv.palettes.flatMap((q) => [...q, ...Array(16 - q.length).fill(0)]) : [0]), tiles = w.blob(conv.tiles)
      const metaAt = w.align(); conv.meta.flat().forEach((v) => w.u16(v))
      const layersAt = w.align(); for (const l of LAYERS) { m.layers[l].flat().forEach((t) => w.u16(meta(t))); w.align() }
      const collAt = w.align(); m.collision.flat().forEach((c) => w.u8(c ? 1 : 0))
      const pathAt = new Map<string, number>(), pathOf = (g: Page) => { // states with the same path share it, so that a change of state does not interrupt the walk
        if (!g.path.length) return 0
        const k = JSON.stringify([g.pathMode, g.path]), known = pathAt.get(k); if (known) return known
        const a = w.align(); w.bytes([g.pathMode, g.path.length, 0, 0]); for (const q of g.path) { w.u16(q.x); w.u16(q.y); w.u16(q.wait ?? 0); w.bytes([q.face ? DIRECTIONS.indexOf(q.face) : 4, 0]) }
        pathAt.set(k, a); return a
      }
      pages.flat().forEach(pathOf)
      const pageAt = pages.map((list) => { const a = w.align(); list.forEach((g) => { w.u32(g.cond); w.u32(g.script); w.u16(g.sheet); w.bytes([g.dir, g.trigger, g.flags, g.move, g.speed, 0]); w.u32(pathOf(g)) }); w.align(); return a })
      const objAt = w.align(); m.objects.forEach((q, i) => { w.u16(q.x); w.u16(q.y); w.bytes([q.width, q.height, q.pages.length, 0]); w.u32(pageAt[i]!); w.u32(key(`object ${q.id}`)) })
      const cellAt = m.patches.map((q) => {
        const a = w.align()
        q.cells.forEach((c) => {
          if (c.x < 0 || c.y < 0 || c.x >= m.width || c.y >= m.height) { report('error', `Variation "${q.name}" changes a cell outside the map`); return }
          w.u16(c.layer === 'collision' ? 3 : LAYERS.indexOf(c.layer)); w.u16(c.y * m.width + c.x); w.u16(c.layer === 'collision' ? (c.tile ? 1 : 0) : meta(c.tile)); w.u16(0)
        })
        return a
      })
      const patchAt = w.align(); m.patches.forEach((q, i) => { w.u32(patches[i]!); w.u32(q.cells.length); w.u32(cellAt[i]!) })
      const idsAt = w.align(); w.u16(NONE16); blocks.forEach((b) => w.u16(b))
      const tileset = assets.get(m.tileset) as TilesetAsset, banks = conv.palettes.flatMap((q) => [...q, ...Array(16 - q.length).fill(-1)])
      const moving = await art(m.tileset, (img) => {
        const groups = cyclesOf(tileset), there = groups.length ? cached(['colours'], () => new Set(toPixels(img, true))) : null
        groups.forEach((g, n) => g.colors.forEach((c, k) => { const say = `${tileset.name}: colour cycle ${n + 1} contains ${tileset.cycles![n]!.colors[k]}, which is nowhere in the tileset`; if (!there!.has(c) && !diagnostics.some((d) => d.message === say)) report('warning', say, { kind: 'asset', id: tileset.id }) }))
        const { turn } = lookOf(tileset, p.meta.palettes), now = groups.map((g) => ({ ...g, colors: g.colors.map(turn) })), all = now.flatMap((g) => g.colors), twice = all.find((c, i) => all.indexOf(c) < i)
        if (twice !== undefined && isRecolored(tileset, p.meta.palettes) && !checked.has(`${tileset.id} cycles`)) { checked.add(`${tileset.id} cycles`); report('warning', `${tileset.name}: two cycling colours have both become ${hexOf15(twice)}, so they move as one. Give them slightly different colours`, { kind: 'asset', id: tileset.id }) }
        return [now, putCycles(tileset, now, banks)] as const
      })
      if (!moving) continue
      const [groups, cycles] = moving
      const moves = conv.moving.map((g) => w.blob(g.data)), movesAt = w.align()
      conv.moving.forEach((g, i) => { w.bytes([g.steps, g.frames]); w.u16(g.count); w.u16(g.first); w.u16(0); w.u32(moves[i]!) })
      o.push(w.align())
      w.u16(m.width); w.u16(m.height); w.u16(conv.nTiles); w.u16(conv.meta.length); w.u8(Math.max(1, conv.palettes.length)); w.u8(groups.length); w.u16(m.objects.length); w.u16(m.patches.length); w.u16(enter)
      for (const v of [pal, tiles, metaAt, layersAt, collAt, objAt, patchAt, idsAt, cycles, movesAt]) w.u32(v)
      w.u16(conv.moving.length); w.u16(0)
      mapReport.push({ map: m.id, tiles: conv.nTiles, palettes: conv.palettes.length, objects: m.objects.length, sprites: m.objects.filter((q) => q.pages.some((g) => g.sheet)).length + 1, ram: m.width * m.height * 7 })
    }
    offs.maps = table(o)
  })

  // --- What is on screen together
  const screen = (() => {
    const wide = (id: string | null) => { const a = id && assets.get(id); return a && a.kind === 'sheet' ? a.frameWidth : 0 }, called = (i: number) => p.characters[i]?.name ?? '?', list = (l: number[]) => l.map(called).join(', ').replace(/, ([^,]*)$/, ' and $1')
    const r = screenUse({
      programs, scripts: scriptOffsets, start, menu: menu === NONE16 ? null : menu, sprites: spriteCosts,
      maps: compiledMaps.map(({ map: m, pages, enter }) => {
        const own = pages.map((l, i) => l.filter((_, k) => m.objects[i]!.pages[k]!.trigger !== 'beside').map((g) => g.script).filter((x) => x !== NONE32)), sizes = [wide(p.meta.player.sheet), ...m.objects.map((x) => Math.max(0, ...x.pages.map((g) => wide(g.sheet))))].filter(Boolean)
        return { events: [...(enter === NONE16 ? [] : [scriptOffsets[enter]!]), ...own.flat()], objects: own, figures: sizes.length, width: sizes.reduce((a, b) => a + b, 0) }
      }),
    })
    const MANY = 20 // of one kind, and then how many more
    for (const c of r.crowds.slice(0, MANY)) report(c.always ? 'error' : 'warning', `${called(c.character)} ${c.always ? 'does not fit' : 'may not fit'} on the screen here: ${list(c.others)} ${c.always ? 'are' : 'can be'} there already, and only ${SCREEN.characters} characters can be shown at once. Hide one before`, c.at)
    if (r.crowds.length > MANY) report('warning', `${r.crowds.length - MANY} more places may show more than ${SCREEN.characters} characters at once`, { kind: 'project', id: p.meta.id })
    for (const x of r.overloads.slice(0, MANY)) {
      const who = [x.characters.length ? list(x.characters) : '', x.map === null ? '' : 'the figures on the map'].filter(Boolean).join(' with '), max = SCREEN[x.kind]
      const lost = x.solid <= max ? 'some of the weather will be missing' : 'parts of them will be missing'
      report('warning', x.kind === 'objects' ? `${who} can need ${x.value} of the console’s ${max} sprites here, and ${lost}. Show fewer characters at once, or pictures with simpler outlines` : `${who} can be ${x.value} pixels wide together in one line here; the console draws ${max}, and ${lost}. Show fewer or narrower characters at once`, x.at)
    }
    if (r.overloads.length > MANY) report('warning', `${r.overloads.length - MANY} more places may need more sprites than the console has`, { kind: 'project', id: p.meta.id })
    return r.use
  })()

  const audio = { songs: 0, sounds: 0, samples: 0, ambient: 0, voices: 0 }
  await section('Music and sounds', async () => {
    const samples: { at: number; length: number; loop: number }[] = []
    const addSample = (s: Sample8) => { const a = w.blob(new Uint8Array(s.data.buffer, s.data.byteOffset, s.data.length)); samples.push({ at: a, length: s.data.length, loop: s.loop < 0 ? NONE32 : s.loop }); return samples.length - 1 }
    const load = async <T>(id: string, settings: unknown[], make: (b: Uint8Array, a: Asset) => T): Promise<T | null> => {
      const a = assets.get(id)!; cacheFile = a.file
      try { const b = await opt.readAsset(a.file); return cached([a.kind, ...settings], () => make(b, a)) }
      catch (err) { report('error', `${a.name}: ${(err as Error).message}`, { kind: 'asset', id }); return null }
    }
    const done = (id: string, kind: AssetKind, from: number) => assetReport.push({ id, kind, bytes: w.len - from, tiles: 0, colors: 0 })
    const so: number[] = []
    for (const id of used.music) {
      const a = assets.get(id)!, from = w.len
      if (a.kind !== 'music') continue
      const s = await load(id, [a.loop, a.volume], (b) => convertMusic(b, a.loop, a.volume))
      if (!s) continue
      s.notes.forEach((n) => report('warning', `${a.name}: ${n}`, { kind: 'asset', id }))
      const first = samples.length
      s.samples.forEach(addSample)
      w.align(); w.u16(first); w.u16(0)
      so.push(w.len); w.bytes(s.stream); w.align(); done(id, a.kind, from)
    }
    const fx: number[][] = []
    for (const id of used.sound) {
      const a = assets.get(id)!, from = w.len
      if (a.kind !== 'sound') continue
      const s = await load(id, [], (b) => ({ ...convertSound(b), step: soundStep(b) }))
      if (!s) continue
      fx.push([addSample(s.sample), s.step, Math.round((a.volume / 100) * 64)]); done(id, a.kind, from)
    }
    const bg: number[][] = []
    for (const id of background) {
      const a = assets.get(id)!, from = w.len
      if (a.kind !== 'sound') continue
      const blend = a.blend ?? 0; if (!Number.isInteger(blend) || blend < 0 || blend > 5000) { report('error', `${a.name}: the end can go over into the beginning in 0 to 5000 milliseconds`, { kind: 'asset', id }); continue }
      const s = await load(id, ['background', blend], (b) => ({ ...convertBackground(b, blend), step: soundStep(b) }))
      if (!s) continue
      if (!s.sample.data.length) { report('error', `${a.name}: the recording is empty`, { kind: 'asset', id }); continue }
      bg.push([addSample(s.sample), s.step, Math.round((a.volume / 100) * 64)])
      const size = w.len - from, there = assetReport.find((x) => x.id === id); if (there) there.bytes += size; else done(id, a.kind, from)
    }
    // What is heard while text appears: for every character, and last for narration.
    const say: number[][] = []
    for (const [v, name, where] of [...p.characters.map((c) => [c.textSound, c.name, { kind: 'character', id: c.id }] as const), [p.meta.text.sound, 'Narration', { kind: 'ui', id: 'reading' }] as const]) {
      const a = v && assets.get(v.sound), none = [NONE16, 0, 0, 0, 0], bad = (m: string) => { report('error', `${name}: ${m}`, where); say.push(none) }, within = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi
      if (!v) { say.push(none); continue }
      if (!a) { bad(v.sound ? `the text sound "${v.sound}" is missing` : 'no text sound is chosen'); continue }
      if (a.kind !== 'sound') { bad(`"${a.name}" is a ${KIND_NAMES[a.kind]}, but the text needs a sound`); continue }
      if (!within(v.volume, 0, 100) || !within(v.pitch, 25, 400) || !within(v.every, 1, 20) || !within(v.vary, 0, 50)) { bad('the text sound needs a volume of 0 to 100, a pitch of 25 to 400 and a change of 0 to 50 percent, and one sound for 1 to 20 letters'); continue }
      const from = w.len, s = await load(a.id, [], (b) => ({ ...convertSound(b), step: soundStep(b) })); if (!s) { say.push(none); continue }
      if (s.seconds > 1) report('warning', `${name}: the text sound ${a.name} takes ${s.seconds.toFixed(1)} seconds, so each one cuts off the one before. A short one, under 0.2 seconds, works best`, where)
      say.push([addSample(s.sample), Math.max(1, Math.min(0xffff, Math.round((s.step * v.pitch) / 100))), Math.round((((a.volume / 100) * v.volume) / 100) * 64), v.every, Math.round(v.vary * 2.56)]); if (!assetReport.some((x) => x.id === a.id)) done(a.id, a.kind, from)
    }
    audio.songs = table(so)
    audio.ambient = w.align(); bg.forEach(([s, step, v]) => { w.u16(s!); w.u16(step!); w.bytes([v!, 0, 0, 0]) })
    audio.voices = w.align(); say.forEach(([s, step, v, every, vary]) => { w.u16(s!); w.u16(step!); w.bytes([v!, every!, vary!, 0]) })
    audio.sounds = w.align(); fx.forEach(([s, step, v]) => { w.u16(s!); w.u16(step!); w.bytes([v!, 0, 0, 0]) })
    audio.samples = w.align(); samples.forEach((s) => { w.u32(s.at); w.u32(s.length); w.u32(s.loop) })
  })

  w.align()
  const h = new Writer()
  h.u32(0x45525652); h.u16(20); h.u16(start); h.u32(w.len)
  for (const n of [nStrings, scriptOffsets.length, used.picture.length, used.sprite.length, p.maps.length, used.sheet.length, varInit.length, p.characters.length]) h.u16(n)
  for (const v of [offs.strings, offs.scripts, offs.pictures, offs.sprites, offs.maps, offs.sheets, offs.vars, offs.speakers, offs.font, offs.ui, offs.code, code.bytes.length]) h.u32(v)
  h.u16(playerSheet); h.u8(p.meta.player.speed); h.u8(Math.max(0, WALKING.indexOf(p.meta.player.walking)))
  for (const v of [extra.keys, extra.sites, sites.length, extra.persist]) h.u32(v)
  h.u16(persistent.length); h.u16(menu); h.u32(key(`game ${p.meta.id}`)); h.bytes([slots, 0]); h.u16(p.variables.length)
  h.u16(used.music.length); h.u16(used.sound.length); for (const v of [audio.songs, audio.sounds, audio.samples, offs.languages]) h.u32(v)
  h.bytes([names.length, opt.language ?? 255]); h.u16(galleryIds.length); h.u32(extra.gallery)
  h.u16(background.length); h.u16(0); h.u32(audio.ambient); h.u32(audio.voices)
  if (h.len > HEADER) throw new Error('header size')
  w.buf.set(h.buf.subarray(0, h.len), 0)

  const ok = !diagnostics.some((d) => d.severity === 'error')
  diagnostics.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
  return {
    diagnostics, ok, pack: ok ? w.buf.slice(0, w.len) : null, sourceMap: code.sourceMap, variables: vars,
    report: { save, romBytes: 0, runtimeBytes: 0, packBytes: w.len, sections, assets: assetReport, screen, maps: mapReport, variables: p.variables.length, scripts: scriptOffsets.length, strings: strings.length },
  }
}

/** Boot bitmap required in every cartridge header by the console's BIOS. */
const LOGO = '24ffae51699aa2213d84820a84e409ad11248b98c0817f21a352be199309ce2010464a4af82731ec58c7e83382e3cebf85f4df94ce4b09c194568ac01372a7fc9f844d73a3ca9a615897a327fc039876231dc7610304ae56bf38840040a70efdff52fe036f9530f197fbc08560d68025a963be03014e38e2f9a234ffbb3e0344780090cb88113a9465c07c6387f03cafd625e48b380aac7221d4f807'

/** Joins the prebuilt runtime and a data pack into a bootable cartridge image. */
export function buildRom(runtime: Uint8Array, pack: Uint8Array, title: string, gameCode: string): Uint8Array {
  const dv = new DataView(runtime.buffer, runtime.byteOffset, runtime.byteLength)
  if (dv.getUint32(0xd0, true) !== 0x54525652) throw new Error('runtime.bin has no Reverie marker')
  if (dv.getUint32(0xd4, true) !== 14) throw new Error('runtime.bin was built for a different data format')
  const at = dv.getUint32(0xd8, true)
  const size = at + pack.length
  if (at < runtime.length) throw new Error('runtime.bin overlaps the data pack')
  if (size > LIMITS.romBytes) throw new Error(`The game is ${(size / 1048576).toFixed(1)} MiB; a cartridge holds at most 32 MiB`)
  const rom = new Uint8Array(Math.ceil(size / 1024) * 1024).fill(0xff)
  rom.set(runtime); rom.fill(0, runtime.length, at); rom.set(pack, at)
  for (let i = 0; i < 156; i++) rom[4 + i] = parseInt(LOGO.slice(i * 2, i * 2 + 2), 16)
  const ascii = (s: string, n: number, o: number) => { for (let i = 0; i < n; i++) rom[o + i] = s.charCodeAt(i) || 0 }
  ascii(title.slice(0, 12), 12, 0xa0); ascii(gameCode.padEnd(4, 'X').slice(0, 4), 4, 0xac); ascii('00', 2, 0xb0)
  rom[0xb2] = 0x96
  rom.fill(0, 0xb3, 0xc0)
  let sum = 0
  for (let i = 0xa0; i < 0xbd; i++) sum -= rom[i]!
  rom[0xbd] = (sum - 0x19) & 255
  return rom
}
