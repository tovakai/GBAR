/** What can be on screen at the same time, worked out from the finished events without playing. Every way through
 *  the game is followed, as far as it changes who is shown; conditions count as open. So the result is never
 *  too low, but it can contain combinations that the author's variables rule out. */
import type { IrItem, Label } from './ir.ts'
import type { Location } from './compiler.ts'

/** The console draws 128 objects, and has 1210 cycles for those in one line; each costs its width. */
export const SCREEN = { objects: 128, line: 1210, characters: 4 }
const NONE = 0xffff, DROP = 8, DROPS_IN_LINE = 12
/** Steps before a pass gives up. */
const EXACT = 40_000, ROUGH = 160_000

const FLOW = new Set<string>(['JMP', 'JZ', 'CALL', 'INTERACT', 'GOTO', 'RET', 'END', 'END_GAME']), SHOWN = new Set<string>(['SHOW', 'HIDE', 'EXPRESSION', 'BLINK', 'PICTURE', 'NARRATIVE', 'MAP', 'EXPLORE', 'WEATHER'])

export interface Program { ir: IrItem[]; at: Location }
export interface ScreenMap {
  /** Scripts that run when the map is entered or the player does something, by index into the programs. */
  events: number[]
  /** Scripts of each object, for commands that run another object's events. */
  objects: number[][]
  /** Objects for walking figures, and their width together. */
  figures: number; width: number
}
export interface ScreenGame {
  programs: Map<number, Program>; /** Script number to program. */ scripts: number[]; start: number; menu: number | null; maps: ScreenMap[]
  /** Hardware objects of each character picture, and the widest line. */
  sprites: { pieces: number; line: number }[]
}
export interface ScreenPeak { value: number; at: Location }
export interface ScreenUse {
  objects: ScreenPeak; line: ScreenPeak; characters: ScreenPeak
  /** False if the game has more ways through it than were followed. Then the peaks are the highest found, and `bound`
   *  is what cannot be exceeded anywhere. */
  complete: boolean; bound: { objects: number; line: number }
}
/** `always`: whenever the command runs. `others`: numbers of the characters there already. */
export interface Crowd { at: Location; character: number; others: number[]; always: boolean }
export interface Overload { at: Location; kind: 'objects' | 'line'; value: number; map: number | null; characters: number[]; /** Without the drops of weather. */ solid: number }

interface State { map: number | null; explore: boolean; /** [character, picture, picture while flickering], by character. */ shown: [number, number, number][]; drops: number
  /** The most drops so far: when weather ends, those on their way still fall. */
  falling: number }
type Known = State & { id: number }

interface Result { use: ScreenUse; crowds: Crowd[]; overloads: Overload[] }
export function screenUse(g: ScreenGame): Result {
  const exact = follow(g, EXACT); if (exact.use.complete) return exact
  // Who is shown matters most. With the largest picture of everybody and steady weather there is less to tell apart, and nothing is missed.
  const cost = new Map<number, { pieces: number; line: number }>(), none = { pieces: 0, line: 0 }; let drops = 0
  const look = (who: number, i: number) => { const a = cost.get(who) ?? none, b = g.sprites[i] ?? none; cost.set(who, { pieces: Math.max(a.pieces, b.pieces), line: Math.max(a.line, b.line) }) }
  for (const p of g.programs.values()) for (const x of p.ir) if ('op' in x) { const a = x.args as number[]; if (x.op === 'SHOW' || x.op === 'EXPRESSION' || (x.op === 'BLINK' && a[1] !== NONE)) look(a[0]!, a[1]!); if (x.op === 'WEATHER' && a[0]) drops = Math.max(drops, a[1]!) }
  const sprites: ScreenGame['sprites'] = []; for (const [who, c] of cost) sprites[who] = c
  const most = (k: 'pieces' | 'line') => [...cost.values()].map((c) => c[k]).sort((a, b) => b - a).slice(0, SCREEN.characters).reduce((a, b) => a + b, 0)
  const bound = { objects: most('pieces') + Math.max(0, ...g.maps.map((m) => m.figures)) + drops, line: most('line') + Math.max(0, ...g.maps.map((m) => m.width)) + Math.min(drops, DROPS_IN_LINE) * DROP }
  exact.use.bound = bound
  if (cost.size <= SCREEN.characters && bound.objects <= SCREEN.objects && bound.line <= SCREEN.line) return exact // nothing can go wrong anywhere
  const programs = new Map([...g.programs].map(([n, p]) => [n, { at: p.at, ir: p.ir.flatMap((x): IrItem[] => (!('op' in x) ? [x] : x.op === 'EXPRESSION' || x.op === 'BLINK' || x.op === 'WEATHER' ? [] : x.op === 'SHOW' ? [{ ...x, args: [x.args[0]!, x.args[0]!, ...x.args.slice(2)] }] : [x])) }]))
  const rough = follow({ ...g, programs, sprites }, ROUGH, drops); rough.use.bound = bound
  return rough
}

function follow(g: ScreenGame, limit: number, weather = 0): Result {
  const nowhere: Location = { kind: 'project', id: '' }, use: ScreenUse = { objects: { value: 0, at: nowhere }, line: { value: 0, at: nowhere }, characters: { value: 0, at: nowhere }, complete: true, bound: { objects: 0, line: 0 } }
  const overloads = new Map<string, Overload>(), shows = new Map<IrItem, { at: Location; character: number; others: number[] | null; free: boolean }>()
  const sprite = (i: number) => g.sprites[i] ?? { pieces: 0, line: 0 }
  const measure = (s: State, at: Location) => {
    let objects = 0, line = 0
    for (const [, a, b] of s.shown) { const x = sprite(a), y = b === NONE ? x : sprite(b); objects += Math.max(x.pieces, y.pieces); line += Math.max(x.line, y.line) }
    const m = s.explore && s.map !== null ? g.maps[s.map] : undefined
    if (m) { objects += m.figures; line += m.width }
    const solid = { objects, line }, rain = (n: number) => ({ objects: solid.objects + n, line: solid.line + Math.min(n, DROPS_IN_LINE) * DROP }), now = rain(s.drops); ({ objects, line } = rain(s.falling))
    const top = (p: ScreenPeak, value: number) => { if (value > p.value) { p.value = value; p.at = at } }
    top(use.objects, objects); top(use.line, line); top(use.characters, s.shown.length)
    for (const [kind, value] of [['objects', now.objects], ['line', now.line]] as const) if (value > SCREEN[kind]) {
      const k = `${kind}/${JSON.stringify(at)}`; if ((overloads.get(k)?.value ?? 0) < value) overloads.set(k, { at, kind, value, solid: solid[kind], map: m ? s.map : null, characters: s.shown.map((x) => x[0]) })
    }
  }

  // Only what matters here: who is shown, and where the events lead.
  const slim = new Map<number, { ir: IrItem[]; place: Map<Label, number> }>()
  const programOf = (n: number) => {
    let p = slim.get(n); if (p) return p
    const all = g.programs.get(n)!.ir, aims = new Set(all.flatMap((x) => ('op' in x && (x.op === 'JMP' || x.op === 'JZ') ? [x.args[0] as Label] : [])))
    const ir = all.filter((x) => ('label' in x ? aims.has(x.label) : FLOW.has(x.op) || SHOWN.has(x.op) || (menuMatters && (x.op === 'SAY' || x.op === 'CHOICE_SHOW'))))
    p = { ir, place: new Map(ir.flatMap((x, i) => ('label' in x ? [[x.label, i]] : []))) }; slim.set(n, p); return p
  }
  let menuMatters = false
  if (g.menu !== null) {
    const seen = new Set<number>(), look = [g.menu]
    for (let n = look.pop(); n !== undefined && !menuMatters; n = look.pop()) {
      if (seen.has(n)) continue
      seen.add(n); for (const x of g.programs.get(g.scripts[n]!)?.ir ?? []) if ('op' in x) { if (SHOWN.has(x.op) || x.op === 'INTERACT') menuMatters = true; if (x.op === 'CALL' || x.op === 'GOTO') look.push(x.args[0] as number) }
    }
  }

  // Equal states are one object, so that comparing them costs nothing.
  const states = new Map<string, Known>()
  const know = (s: State): Known => { const k = `${s.map}|${+s.explore}|${s.drops}|${s.falling}|${s.shown.join(';')}`; let x = states.get(k); if (!x) { x = { ...s, id: states.size }; states.set(k, x) } return x }

  /** A program started in one state; who called it, and how it can end. */
  interface Run { program: number; seen: Set<number>; ends: Set<Known>; callers: { run: Run; pc: number }[]; outermost: boolean }
  const runs = new Map<number, Map<number, Run>>(), work: { run: Run; pc: number; s: Known }[] = [], idle = new Set<Known>()
  let steps = 0
  const go = (run: Run, pc: number, s: Known) => { const k = s.id * 65536 + pc; if (run.seen.has(k)) return; run.seen.add(k); work.push({ run, pc, s }) }
  const begin = (program: number, s: Known, caller: { run: Run; pc: number } | null) => {
    if (!g.programs.has(program)) return
    let l = runs.get(program); if (!l) { l = new Map(); runs.set(program, l) }
    let r = l.get(s.id); if (!r) { r = { program, seen: new Set(), ends: new Set(), callers: [], outermost: false }; l.set(s.id, r); go(r, 0, s) }
    if (!caller) { if (!r.outermost) { r.outermost = true; for (const e of r.ends) rest(e) } }
    else if (!r.callers.some((c) => c.run === caller.run && c.pc === caller.pc)) { r.callers.push(caller); for (const e of r.ends) go(caller.run, caller.pc, e) }
  }
  const script = (n: number, s: Known, caller: { run: Run; pc: number } | null) => { const p = g.scripts[n]; if (p !== undefined) begin(p, s, caller) }
  const end = (r: Run, s: Known) => { if (r.ends.has(s)) return; r.ends.add(s); for (const c of r.callers) go(c.run, c.pc, s); if (r.outermost) rest(s) }
  const toMap = (s: Known): Known => (s.explore ? s : know({ ...s, explore: true, shown: [] }))
  /** The story has ended: on a map, anything there can be next. */
  function rest(s: Known) {
    if (s.map === null) return
    const map = s.map; s = toMap(s); if (idle.has(s)) return; idle.add(s)
    for (const p of g.maps[map]?.events ?? []) begin(p, s, null)
    if (g.menu !== null) script(g.menu, s, null)
  }

  const first = know({ map: null, explore: false, shown: [], drops: weather, falling: weather }); script(g.start, first, null)
  while (work.length) {
    if (steps > limit) { use.complete = false; break }
    const { run, pc, s: from } = work.pop()!, { ir, place } = programOf(run.program), base = g.programs.get(run.program)!.at
    let s = from
    for (let i = pc; i < ir.length; i++) {
      const x = ir[i]!; steps++
      if ('label' in x) { if (i !== pc) { go(run, i, s); break } continue }
      const a = x.args as number[], at = (): Location => (x.source ? { ...base, command: x.source } : base), to = () => place.get(x.args[0] as Label)
      const shown = (fn: (l: State['shown']) => State['shown']) => { s = know({ ...s, shown: fn(s.shown) }) }
      let stop = false
      switch (x.op) {
        case 'JMP': { const t = to(); if (t !== undefined) go(run, t, s); stop = true; break }
        case 'JZ': { const t = to(); if (t !== undefined) go(run, t, s); break }
        case 'CALL': script(a[0]!, s, { run, pc: i + 1 }); stop = true; break
        case 'INTERACT': { const l = s.map === null ? [] : g.maps[s.map]?.objects[a[0]! - 1] ?? []; for (const p of l) begin(p, s, { run, pc: i + 1 }); break } // the object may be absent
        case 'GOTO': script(a[0]!, s, null); stop = true; break
        case 'RET': end(run, s); stop = true; break
        case 'END': case 'END_GAME': stop = true; break
        case 'SAY': case 'CHOICE_SHOW': script(g.menu!, s, { run, pc: i }); break // START, and then the same text again
        case 'PICTURE': case 'NARRATIVE': s = know({ ...s, explore: false }); if (s.shown.length) measure(s, at()); break
        case 'MAP': s = know({ ...s, map: a[0]!, explore: true, shown: [] }); measure(s, at()); break
        case 'EXPLORE': if (s.map !== null) { s = toMap(s); measure(s, at()) } break
        case 'WEATHER': { const d = a[0] ? a[1]! : 0; s = know({ ...s, drops: d, falling: Math.max(s.falling, d) }) } measure(s, at()); break
        case 'HIDE': shown((l) => (a[0] === NONE ? [] : l.filter((c) => c[0] !== a[0]))); break
        case 'EXPRESSION': if (s.shown.some((c) => c[0] === a[0])) { shown((l) => l.map((c) => (c[0] === a[0] ? [c[0], a[1]!, c[2]] : c))); measure(s, at()) } break
        case 'BLINK': if (s.shown.some((c) => c[0] === a[0])) { shown((l) => l.map((c) => (c[0] === a[0] ? [c[0], c[1], a[2] === 255 ? NONE : a[1]!] : c))); measure(s, at()) } break
        case 'SHOW': {
          const others = s.shown.filter((c) => c[0] !== a[0]), full = others.length >= SCREEN.characters, was = shows.get(x) ?? { at: at(), character: a[0]!, others: null, free: false }
          if (full) was.others ??= others.map((c) => c[0]); else { was.free = true; s = know({ ...s, shown: ([...others, [a[0]!, a[1]!, NONE]] as State['shown']).sort((p, q) => p[0] - q[0]) }); measure(s, at()) }
          shows.set(x, was); break
        }
      }
      if (stop) break
    }
  }
  const crowds = [...shows.values()].flatMap((w) => (w.others ? [{ at: w.at, character: w.character, others: w.others, always: !w.free && use.complete }] : []))
  use.bound = { objects: use.objects.value, line: use.line.value }
  return { use, crowds, overloads: [...overloads.values()] }
}

/** The widest line of a picture cut into objects. */
export function widestLine(pieces: { y: number; size: number }[]): number {
  const rows = new Map<number, number>()
  for (const p of pieces) for (let y = p.y; y < p.y + (8 << p.size); y += 8) rows.set(y, (rows.get(y) ?? 0) + (8 << p.size))
  return Math.max(0, ...rows.values())
}
