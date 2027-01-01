/** The commands of a scene or event as boxes and arrows. Derived from the command list, which stays
 *  the only thing stored: an arrow drawn by the author becomes a jump to a label. */
import { childLists, walkCommands } from './commands.ts'
import { newId, type Command } from './model.ts'

/** A place in a command list: the list at `path` inside the command `parent`, or the outermost one. */
export interface Slot { parent: string | null; path: (string | number)[]; index: number }
export interface LogicOut {
  label: string
  /** Box this leads to. Null if a jump has no label to go to. */
  to: string | null
  /** `loop` leads back into a Repeat, `jump` was drawn or written by the author. */
  how: 'next' | 'branch' | 'loop' | 'jump'
}
export interface LogicBox {
  id: string
  /** A run of commands; one command that branches; an empty list; where everything ends. */
  kind: 'steps' | 'branch' | 'empty' | 'end'
  commands: Command[]
  /** Where the first command of the box is. For `end`, the end of the outermost list. */
  slot: Slot
  /** Commands shown, or the number of those folded away. */
  rows: (Command | number)[]
  outs: LogicOut[]
  reachable: boolean
  x: number; y: number; width: number; height: number
}
export interface Logic { boxes: LogicBox[]; /** Right of everything inside a Repeat, for the way back. */ lanes: Map<string, number>; width: number; height: number }

export const LOGIC_ROW = 29
const WIDTH = 236, GAP = 48, SIDE = 28, PAD = 14, LANE = 26, FOLD = 10
const END = 'end'
/** Nothing after these runs, unless something jumps there. */
const STOPS = new Set(['jump', 'break', 'return', 'gotoScene', 'endGame'])

export function slotList(root: Command[], s: Slot): Command[] | null {
  if (!s.parent) return root
  const c = findCommand(root, s.parent); let v: any = c && c.list[c.index]
  for (const k of s.path) v = v?.[k]
  return Array.isArray(v) ? v : null
}
export function findCommand(list: Command[], id: string): { list: Command[]; index: number } | null {
  const index = list.findIndex((c) => c.id === id); if (index >= 0) return { list, index }
  for (const c of list) for (const l of childLists(c)) { const hit = findCommand(l.commands, id); if (hit) return hit }
  return null
}
const labelName = (c: Command) => String(c.name ?? '').trim()

/** `open` tells which long boxes are shown in full. */
export function logicOf(list: Command[], open: (box: LogicBox) => boolean = () => false): Logic {
  const boxes: LogicBox[] = [], labels = new Map<string, string>(), lanes = new Map<string, number>()
  const box = (id: string, kind: LogicBox['kind'], commands: Command[], slot: Slot): LogicBox => {
    const b: LogicBox = { id, kind, commands, slot, rows: commands, outs: [], reachable: false, x: 0, y: 0, width: WIDTH, height: 0 }; boxes.push(b)
    for (const c of commands) if (c.type === 'label' && !labels.has(labelName(c))) labels.set(labelName(c), id)
    return b
  }
  // First the boxes, in reading order.
  interface Part { box: LogicBox; lists: Part[][] }
  const split = (cmds: Command[], parent: string | null, path: Slot['path']): Part[] => {
    const parts: Part[] = []; let run: LogicBox | null = null
    if (!cmds.length) return parent ? [{ box: box(`${parent}/${path.join('/')}`, 'empty', [], { parent, path, index: 0 }), lists: [] }] : []
    cmds.forEach((c, index) => {
      const slot = { parent, path, index }, kids = childLists(c)
      if (kids.length) { run = null; const b = box(c.id, 'branch', [c], slot); parts.push({ box: b, lists: kids.map((k) => split(k.commands, c.id, k.path)) }); return }
      if (!run || (c.type === 'label' && run.commands.at(-1)!.type !== 'label')) { run = box(c.id, 'steps', [], slot); parts.push({ box: run, lists: [] }) }
      run.commands.push(c); if (c.type === 'label' && !labels.has(labelName(c))) labels.set(labelName(c), run.id)
      if (STOPS.has(c.type)) run = null
    })
    return parts
  }
  const root = split(list, null, []), end = box(END, 'end', [], { parent: null, path: [], index: list.length })

  // Then what follows what. `next` is where a list leads when it is through.
  const link = (parts: Part[], next: LogicOut, leave: string | null) => parts.forEach(({ box: b, lists }, i) => {
    const after: LogicOut = parts[i + 1] ? { label: '', to: parts[i + 1]!.box.id, how: 'next' } : next
    const c = b.commands.at(-1)
    if (b.kind !== 'branch' || !c) {
      if (!c || !STOPS.has(c.type)) b.outs.push(after)
      else if (c.type === 'jump') b.outs.push({ label: '', to: labels.get(labelName(c)) ?? null, how: 'jump' })
      else if (c.type === 'break' && leave) b.outs.push({ label: '', to: leave, how: 'next' })
      return
    }
    const loop = c.type === 'repeat'
    childLists(c).forEach((k, n) => {
      b.outs.push({ label: k.label, to: lists[n]![0]!.box.id, how: 'branch' })
      link(lists[n]!, loop ? { label: '', to: b.id, how: 'loop' } : after, loop ? after.to : leave)
    })
    if (loop && c.mode !== 'forever') b.outs.unshift({ ...after, label: 'Afterwards' })
  })
  link(root, { label: '', to: END, how: 'next' }, null)

  const byId = new Map(boxes.map((b) => [b.id, b])), todo = [root[0]?.box ?? end]
  while (todo.length) { const b = todo.pop()!; if (b.reachable) continue; b.reachable = true; for (const o of b.outs) if (o.to) todo.push(byId.get(o.to)!) }

  // Last the positions: lists from top to bottom, branches side by side.
  const measure = (parts: Part[]): number => Math.max(0, ...parts.map(({ box: b, lists }) => {
    if (b.commands.length > FOLD && !open(b)) b.rows = [...b.commands.slice(0, 5), b.commands.length - 8, ...b.commands.slice(-3)]
    b.height = b.kind === 'empty' || b.kind === 'end' ? 34 : PAD + b.rows.length * LOGIC_ROW + (b.kind === 'branch' ? 18 : 0)
    if (b.kind === 'branch') b.width = Math.max(WIDTH, b.outs.length * 104)
    return Math.max(b.width, inner(b, lists))
  }))
  const widths = new Map<Part[], number>()
  const inner = (b: LogicBox, lists: Part[][]): number => {
    let w = (lists.length - 1) * SIDE; for (const l of lists) { const x = measure(l); widths.set(l, x); w += x }
    return b.commands[0]?.type === 'repeat' ? w + 2 * LANE : w // ways around the body on both sides
  }
  const place = (parts: Part[], left: number, width: number, top: number): number => {
    let y = top
    for (const { box: b, lists } of parts) {
      b.x = left + (width - b.width) / 2; b.y = y; y += b.height + GAP
      if (!lists.length) continue
      const loop = b.commands[0]!.type === 'repeat', all = lists.reduce((n, l) => n + widths.get(l)!, (lists.length - 1) * SIDE)
      let x = left + (width - all) / 2, low = y
      for (const l of lists) { low = Math.max(low, place(l, x, widths.get(l)!, y)); x += widths.get(l)! + SIDE }
      if (loop) lanes.set(b.id, Math.max(x - SIDE, b.x + b.width) + LANE / 2)
      y = low
    }
    return y
  }
  const width = Math.max(WIDTH, measure(root)); measureEnd(end)
  end.y = place(root, 0, width, 0); end.x = (width - end.width) / 2
  return { boxes, lanes, width, height: end.y + end.height }
}
function measureEnd(b: LogicBox) { b.height = 34; b.width = 150 }

/** Whether an arrow can start here; branches are led on from the boxes below them. */
export const canLead = (b: LogicBox) => b.kind === 'empty' || (b.kind === 'steps' && (b.commands.at(-1)!.type === 'jump' || !STOPS.has(b.commands.at(-1)!.type)))

const parents = (list: Command[], s: Slot): Command[] => {
  const out: Command[] = []; let id = s.parent
  while (id) { const at = findCommand(list, id)!; out.push(at.list[at.index]!); id = parentOf(list, id) }
  return out
}
function parentOf(list: Command[], id: string, parent: string | null = null): string | null {
  for (const c of list) { if (c.id === id) return parent; for (const l of childLists(c)) if (findCommand(l.commands, id)) return parentOf(l.commands, id, c.id) }
  return null
}
/** Why an arrow from one box to another is impossible, or null. */
export function connectProblem(list: Command[], from: LogicBox, to: LogicBox): string | null {
  if (!canLead(from)) return from.kind === 'branch' ? 'Draw the arrow from a box below the branch' : 'Nothing runs after this box'
  if (from.outs[0]?.to === to.id) return 'It already leads there'
  const around = new Set(parents(list, from.slot).map((c) => c.id))
  if (parents(list, to.slot).some((c) => c.type === 'repeat' && !around.has(c.id))) return 'An arrow cannot lead into a Repeat from outside. Lead to the Repeat itself'
  return null
}
/** Labels made for arrows; they go when the last arrow to them does. */
const OWN = /^place_\d+$/
const names = (list: Command[], type: string) => { const out: string[] = []; walkCommands(list, (c) => { if (c.type === type) out.push(labelName(c)) }); return out }

/** Leads `from` to `to` by changing the command list. Returns the command that does it. Check connectProblem first. */
export function connect(list: Command[], from: LogicBox, to: LogicBox): string {
  const inside = to.commands[0]?.type === 'repeat' && parents(list, from.slot).some((c) => c.id === to.id), last = from.commands.at(-1)
  const source = slotList(list, from.slot)!, old = last?.type === 'jump' ? last.id : null
  const put = (c: Command) => { const at = old ? findCommand(list, old) : null; if (at) at.list.splice(at.index, 0, c); else source.splice(from.slot.index + from.commands.length, 0, c) }
  const id = newId()
  if (to.kind === 'end') put({ id, type: 'return' })
  else {
    // From inside a Repeat, its box means the next round: the end of its commands, not a fresh start.
    const body = inside ? (findCommand(list, to.id)!.list[findCommand(list, to.id)!.index]!.commands as Command[]) : null
    const there = body ? body.at(-1) : to.commands[0]
    let name = there?.type === 'label' ? labelName(there) : ''
    if (!name || names(list, 'label').filter((n) => n === name).length > 1) {
      const used = new Set([...names(list, 'label'), ...names(list, 'jump')]); let n = 1; while (used.has(`place_${n}`)) n++
      name = `place_${n}`
      const label: Command = { id: newId(), type: 'label', name }
      put({ id, type: 'jump', name })
      if (body) body.push(label)
      else if (to.commands[0]) { const at = findCommand(list, to.commands[0].id)!; at.list.splice(at.index, 0, label) }
      else slotList(list, to.slot)!.splice(to.slot.index, 0, label)
    } else put({ id, type: 'jump', name })
  }
  if (old) disconnect(list, old)
  return id
}
/** Removes a jump, and its label if that was made for arrows and nothing else uses it. */
export function disconnect(list: Command[], jump: string): void {
  const at = findCommand(list, jump); if (!at) return
  const name = labelName(at.list[at.index]!); at.list.splice(at.index, 1)
  if (!OWN.test(name) || names(list, 'jump').includes(name)) return
  let label: string | undefined; walkCommands(list, (c) => { if (c.type === 'label' && labelName(c) === name) label = c.id })
  const l = label && findCommand(list, label); if (l) l.list.splice(l.index, 1)
}
