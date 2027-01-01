/** What is on screen at one command of a scene, worked out without playing, and which
 *  command is responsible for each part of it. The scene composer draws the result with
 *  the real runtime and edits the responsible commands. */
import { COMMANDS, POSITIONS, childLists, walkCommands } from './commands.ts'
import { emptyProject, type Command, type Project } from './model.ts'
import type { CompileResult } from './compiler.ts'
import { KEY, Simulator, commandAt } from './sim.ts'

export interface Ref { scene: string; command: string }
/** `place`, `look` and `enter` are the commands that set position, expression and layer. */
export interface Actor { character: string; expression: string; x: number; y: number; layer: number; place: Ref; look: Ref; enter: Ref }
export interface Stage {
  /** False until something in this scene decides what is behind the characters. */
  known: boolean
  map: boolean; picture: string; background: Ref | null
  /** The console's character slots; holes matter, because they are filled first. */
  slots: (Actor | null)[]
  /** Commands whose text is still showing. */
  box: Command[]
  /** Large text, which replaces the dialogue box. */
  caption: Command | null
  /** Shown with all its options, also those with a condition. */
  choice: Command | null
  /** Faded out, which the composer ignores so that there is something to see. */
  dark: boolean
  /** Earlier commands whose branches leave different things on screen, or labels that are jumped to;
   *  the first way was assumed. */
  unsure: Ref[]
  /** Characters that found no free slot. */
  tooMany: string[]
}
export const MAX_ACTORS = 4
const clone = (s: Stage): Stage => ({ ...s, slots: s.slots.map((a) => a && { ...a }), box: [...s.box], unsure: [...s.unsure], tooMany: [...s.tooMany] })
const visible = (s: Stage) => JSON.stringify([s.map, s.picture, s.slots.map((a) => a && [a.character, a.expression, a.x, a.y, a.layer])])
export const placeOf = (c: Command): [number, number] => [c.position === 'custom' ? Number(c.x) : POSITIONS[c.position as keyof typeof POSITIONS] ?? 120, Number(c.y)]

/** Where a list of commands can end: at its end, at a Break, or at a Return. */
interface Ends { next: Stage[]; broke: Stage[]; returned: Stage[] }

/** The stage after `target` has run; with no target, at the end of the scene.
 *  For a command with blocks inside, the stage before any of them. */
export function stageAt(p: Project, scene: string, target?: string): Stage {
  const root = p.scenes.find((s) => s.id === scene)?.commands ?? []
  let found: Stage | null = null
  const jumps = new Set<string>()
  walkCommands(root, (c) => { if (c.type === 'jump') jumps.add(String(c.name)) })
  const holds = (list: Command[]): boolean => !!target && list.some((c) => c.id === target || childLists(c).some((k) => holds(k.commands)))
  const merge = (all: Stage[], at: Ref): Stage | null => {
    const first = all[0]; if (!first) return null
    const out = clone(first)
    for (const s of all) for (const u of s.unsure) if (!out.unsure.some((x) => x.command === u.command)) out.unsure.push(u)
    if (all.some((s) => visible(s) !== visible(first))) out.unsure.push(at)
    return out
  }

  function apply(c: Command, s: Stage, at: Ref): void {
    const i = s.slots.findIndex((a) => a?.character === c.character), a = s.slots[i]
    switch (c.type) {
      case 'say': case 'narration': {
        const who = !c.expression ? null : s.slots.find((x) => x?.character === c.speaker)
        if (who) { who.expression = c.expression as string; who.look = at }
        s.box = c.append ? [...s.box, c] : [c]; s.caption = null; break
      }
      case 'choice': s.choice = c; break
      case 'caption': s.box = []; s.caption = c; break
      case 'hideBox': s.box = []; s.caption = null; break
      case 'background':
        if (c.transition !== 'cut') { s.box = []; s.caption = null; s.dark = false }
        if (!c.keepCharacters) s.slots.fill(null)
        s.picture = (c.picture as string) || ''; s.background = at; s.map = false; s.known = true; break
      case 'enterNarrative': s.picture = ''; s.background = null; s.map = false; s.known = true; break
      case 'changeMap': case 'enterExploration':
        if (c.transition !== 'cut') { s.box = []; s.caption = null; s.dark = false }
        if (c.type === 'changeMap' || !s.map) s.slots.fill(null)
        s.picture = ''; s.background = null; s.map = s.known = true; break
      case 'fade': s.dark = c.direction !== 'in'; break
      case 'showCharacter': {
        const [x, y] = placeOf(c), free = i >= 0 ? i : s.slots.indexOf(null)
        if (free < 0) { s.tooMany.push(c.character as string); break }
        s.slots[free] = { character: c.character as string, expression: c.expression as string, x, y, layer: Number(c.layer), place: at, look: at, enter: at }; break
      }
      case 'hideCharacter': if (!c.character) s.slots.fill(null); else if (a) s.slots[i] = null; break
      case 'expression': if (a) { a.expression = c.expression as string; a.look = at } break
      case 'characterLayer': if (a) { a.layer = Number(c.layer); a.enter = at } break
      case 'label': if (jumps.has(String(c.name))) s.unsure.push(at); break
      case 'moveCharacter': if (a) { [a.x, a.y] = placeOf(c); a.place = at } break
    }
  }

  function run(list: Command[], start: Stage, where: string, calls: string[]): Ends {
    const ends: Ends = { next: [], broke: [], returned: [] }, direct = !calls.length && (list === root || holds(list))
    let s = start
    for (const c of list) {
      if (found) return ends
      const at = { scene: where, command: c.id }, hit = !calls.length && c.id === target
      if (c.type !== 'choice' || hit) apply(c, s, at)
      if (hit) { found = clone(s); return ends }
      const kids = childLists(c), inside = !calls.length && kids.find((k) => holds(k.commands))
      if (inside) { run(inside.commands, s, where, calls); return ends }
      let after: Stage[] | null = null
      if (c.type === 'break') { ends.broke.push(s); after = [] }
      else if (c.type === 'return') { ends.returned.push(s); after = [] }
      else if (c.type === 'gotoScene' || c.type === 'endGame' || c.type === 'jump') after = []
      else if (c.type === 'callScene') {
        const callee = p.scenes.find((x) => x.id === c.scene)
        if (callee && calls.length < 4 && !calls.includes(callee.id) && callee.id !== scene) { const e = run(callee.commands, clone(s), callee.id, [...calls, callee.id]); after = [...e.next, ...e.returned] }
      } else if (kids.length) {
        const e = kids.map((k) => run(k.commands, clone(s), where, calls))
        ends.returned.push(...e.flatMap((x) => x.returned))
        const through = e.flatMap((x) => x.next), broke = e.flatMap((x) => x.broke)
        if (c.type === 'repeat') after = c.mode === 'forever' ? broke : [...through, ...broke]
        else { after = through; ends.broke.push(...broke) }
      }
      if (!after) continue
      const m = merge(after, at)
      if (m) s = m
      else if (!direct) return ends // nothing gets past this command
      // In the scene being edited, go on all the same: the author may be rearranging it.
    }
    ends.next.push(s)
    return ends
  }
  const blank: Stage = { known: false, map: false, picture: '', background: null, slots: Array(MAX_ACTORS).fill(null), box: [], caption: null, choice: null, dark: false, unsure: [], tooMany: [] }
  const e = run(root, blank, scene, [])
  return found ?? e.next[0] ?? blank
}

const LAST = 'stage_last', END = 'stage_end'
/** A game that shows nothing but this stage. Parts that do not exist are left out. */
export function stageProject(p: Project, s: Stage): Project {
  const q = emptyProject('Stage'), list: Command[] = []
  let n = 0
  const add = (type: string, fields: object, id = `stage_${n++}`) => { const c: Command = { id, type }; for (const f of COMMANDS.get(type)!.fields) c[f.key] = structuredClone(f.default); list.push(Object.assign(c, fields, { id })) }
  const kinds = new Map(p.assets.map((a) => [a.id, a.kind]))
  q.meta = { ...q.meta, text: p.meta.text, theme: p.meta.theme, ui: p.meta.ui, font: p.meta.font }
  q.assets = p.assets
  // Everybody holds still, so that the picture is always the same.
  q.characters = p.characters.map((c) => ({ ...c, expressions: c.expressions.map((x) => { const { layers, ...flat } = x, still = (layers ?? []).filter((l) => l.asset).map((l) => ({ ...l, moves: 'no' as const, others: [] })); return still.length ? { ...flat, layers: still } : flat }) }))
  q.variables = p.variables
  add('background', { picture: kinds.get(s.picture) === 'picture' ? s.picture : '', transition: 'cut' })
  for (const a of s.slots) {
    const e = a && p.characters.find((c) => c.id === a.character)?.expressions.find((x) => x.id === a.expression)
    if (a && e && kinds.get(e.asset) === 'sprite') add('showCharacter', { character: a.character, expression: a.expression, position: 'custom', x: a.x, y: a.y, layer: a.layer })
  }
  add('textSpeed', { speed: 0 })
  if (s.caption) add('caption', { text: s.caption.text, size: s.caption.size, y: s.caption.y })
  const box = s.box.filter((c) => c.type === 'narration' || p.characters.some((x) => x.id === c.speaker))
  box.forEach((c, i) => add(c.type, { ...c, expression: '', append: i > 0, noWait: i < box.length - 1 || !!s.choice, text: String(c.text ?? '').replace(/\{\s*cut(?:\s+\d+)?\s*\}[\s\S]*$/, '').replace(/\{(?:pause|speed|shake|garble)\s[^}]*\}/g, '') }, i === box.length - 1 && !s.choice ? LAST : undefined))
  if (s.choice) add('choice', { options: (s.choice.options as { text: string }[]).map((o) => ({ text: o.text, condition: null, commands: [] })) }, LAST)
  add('repeat', { mode: 'forever', commands: [{ id: END, type: 'wait', frames: 3600 }] })
  q.scenes = [{ id: q.meta.startScene, name: 'Stage', commands: list }]
  return q
}
/** Draws a compiled stage. */
export async function stagePicture(wasm: Uint8Array, built: CompileResult): Promise<Uint8ClampedArray> {
  if (!built.pack) throw new Error(built.diagnostics.find((d) => d.severity === 'error')?.message ?? 'The stage cannot be drawn')
  const sim = await Simulator.create(wasm, built.pack)
  for (let i = 0, settle = 0; i < 240 && settle < 12; i++) {
    const at = commandAt(built.sourceMap, sim.debug().pc)
    const there = i > 0 && (at === LAST || at === END)
    if (there) settle++
    sim.step(!there && i % 4 === 3 ? KEY.A : 0) // earlier pages of a continued text
  }
  return new Uint8ClampedArray(sim.render())
}

/** A game that shows nothing but the title screen of `p`. Compile with `sampleTitle`. */
export function titleProject(p: Project): Project {
  const q = emptyProject('Title')
  q.meta = { ...q.meta, text: p.meta.text, theme: p.meta.theme, ui: p.meta.ui, font: p.meta.font, palettes: p.meta.palettes, saves: p.meta.saves, title: p.meta.title && { ...p.meta.title, music: null }, settings: p.meta.settings, gallery: p.meta.gallery, language: p.meta.language, askLanguage: false }
  q.assets = p.assets; q.variables = p.variables; q.languages = p.languages.map((l) => ({ ...l, texts: {} }))
  return q
}
export async function titlePicture(wasm: Uint8Array, built: CompileResult): Promise<Uint8ClampedArray> {
  if (!built.pack) throw new Error(built.diagnostics.find((d) => d.severity === 'error')?.message ?? 'The title screen cannot be drawn')
  const sim = await Simulator.create(wasm, built.pack)
  for (let i = 0; i < 40; i++) sim.step()
  return new Uint8ClampedArray(sim.render())
}
