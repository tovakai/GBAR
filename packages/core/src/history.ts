/** Turns the simulator's trace into a readable list of executed commands. */
import { childLists, walkCommands } from './commands.ts'
import type { Location } from './compiler.ts'
import { OPS } from './ir.ts'
import type { Command, Project } from './model.ts'
import { commandAt, type TraceItem } from './sim.ts'

export interface CommandPlace { command: Command; at: Location }
export function commandPlaces(p: Project): Map<string, CommandPlace> {
  const out = new Map<string, CommandPlace>(), add = (list: Command[], at: Location) => walkCommands(list, (command) => { out.set(command.id, { command, at: { ...at, command: command.id } }) })
  for (const s of p.scenes) add(s.commands, { kind: 'scene', id: s.id })
  for (const m of p.maps) { add(m.onEnter, { kind: 'map', id: m.id }); for (const o of m.objects) for (const g of o.pages) add(g.commands, { kind: 'map', id: m.id, object: o.id, page: g.id }) }
  return out
}

/** `count` is above 1 when a command ran several times in a row. */
export interface HistoryEntry { id: string; frame: number; result: string; count: number }
const NAMES = Object.keys(OPS)
const LIMIT = 500

export class History {
  /** Oldest first. */
  entries: HistoryEntry[] = []
  ran = new Set<string>()
  private last = { id: '', pc: -1 }
  private places: Map<string, CommandPlace>
  private sources: [number, string][]
  constructor(places: Map<string, CommandPlace>, sources: [number, string][]) { this.places = places; this.sources = sources }

  add(trace: TraceItem[], frame: number): void {
    for (const t of trace) {
      const op = NAMES[t.op]!, id = commandAt(this.sources, t.pc), c = id ? this.places.get(id)?.command : undefined
      if (!id || !c) { this.last = { id: '', pc: -1 }; continue }
      if (op === 'JMP' && c.type !== 'jump' && c.type !== 'break') continue // only leads past the other branches
      const again = id === this.last.id && t.pc <= this.last.pc, prev = this.entries.at(-1)
      if (id !== this.last.id || again) {
        if (again && prev && !prev.result) { prev.count++; prev.frame = frame } else this.entries.push({ id, frame, result: '', count: 1 })
        if (this.entries.length > LIMIT) this.entries.splice(0, this.entries.length - LIMIT)
        this.ran.add(id)
      }
      this.last = { id, pc: t.pc }
      const e = this.entries.at(-1)!
      e.result ||= result(c, op, t.top)
    }
  }
}

function result(c: Command, op: string, v: number): string {
  if (op === 'JZ' && (c.type === 'if' || (c.type === 'repeat' && c.mode === 'while'))) return v ? 'yes' : 'no'
  if (op !== 'STORE') return ''
  if (c.type === 'setVariable' || c.type === 'checkSave') return `= ${v}`
  if (c.type === 'switch') return `${c.variable} is ${v}`
  if (c.type === 'choice') return (c.options as { text: string }[])[v]?.text ?? ''
  if (c.type === 'saveGame') return v === 0 ? 'failed' : v === 1 ? 'saved' : 'continued here after loading'
  if (c.type === 'random') {
    let n = 0
    const i = (c.branches as { weight: number }[]).findIndex((b) => v < (n += Math.max(0, b.weight)))
    return `branch ${i + 1} of ${childLists(c).length}`
  }
  return ''
}
