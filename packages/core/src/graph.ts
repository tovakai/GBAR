/** Story graph, derived from the commands. Only node positions are stored. */
import { COMMANDS, childLists } from './commands.ts'
import type { Location } from './compiler.ts'
import type { Command, Project } from './model.ts'

export interface GraphNode { key: string; kind: 'scene' | 'map'; id: string; name: string; start: boolean; menu: boolean; reachable: boolean; lines: number; choices: number; ends: boolean }
/** One command that leads somewhere. `label` tells when: the choice, condition or object. */
export interface GraphLink { at: Location; label: string; how: 'goto' | 'call' | 'map' }
export interface GraphEdge { from: string; to: string; links: GraphLink[] }
export interface StoryGraph { nodes: GraphNode[]; edges: GraphEdge[] }
export type Positions = Record<string, [number, number]>

export function storyGraph(p: Project): StoryGraph {
  const nodes = new Map<string, GraphNode>(), edges = new Map<string, GraphEdge>()
  const add = (kind: GraphNode['kind'], id: string, name: string) => nodes.set(`${kind}/${id}`, { key: `${kind}/${id}`, kind, id, name, start: kind === 'scene' && id === p.meta.startScene, menu: kind === 'scene' && id === p.meta.menuScene, reachable: false, lines: 0, choices: 0, ends: false })
  p.scenes.forEach((s) => add('scene', s.id, s.name)); p.maps.forEach((m) => add('map', m.id, m.name))

  const scan = (node: GraphNode, list: Command[], at: Location, label: string) => {
    for (const c of list) {
      const def = COMMANDS.get(c.type)
      if (c.type === 'say' || c.type === 'narration') node.lines++
      if (c.type === 'choice') node.choices++
      if (c.type === 'endGame') node.ends = true
      for (const f of def?.fields ?? []) {
        if (f.passive || (f.kind !== 'scene' && f.kind !== 'map')) continue
        const to = `${f.kind}/${c[f.key]}`
        if (!nodes.has(to)) continue // the compiler reports broken references
        const k = `${node.key} ${to}`, e = edges.get(k) ?? { from: node.key, to, links: [] }
        e.links.push({ at: { ...at, command: c.id }, label, how: f.kind === 'map' ? 'map' : c.type === 'callScene' ? 'call' : 'goto' })
        edges.set(k, e)
      }
      for (const l of childLists(c)) {
        const text = c.type === 'if' ? (l.path[0] === 'else' ? `not ${def!.summary(c).slice(3)}` : def!.summary(c).slice(3)) : c.type === 'choice' ? l.label.replace(/ if .*$/, '') : c.type === 'switch' ? `${c.variable}: ${l.label}` : label
        scan(node, l.commands, at, text)
      }
    }
  }
  for (const s of p.scenes) scan(nodes.get(`scene/${s.id}`)!, s.commands, { kind: 'scene', id: s.id }, '')
  for (const m of p.maps) {
    const n = nodes.get(`map/${m.id}`)!
    scan(n, m.onEnter, { kind: 'map', id: m.id }, 'on arrival')
    for (const o of m.objects) for (const g of o.pages) scan(n, g.commands, { kind: 'map', id: m.id, object: o.id, page: g.id }, o.name)
  }

  const todo = [...nodes.values()].filter((n) => n.start || n.menu).map((n) => n.key), out = [...edges.values()]
  while (todo.length) {
    const n = nodes.get(todo.pop()!)!
    if (n.reachable) continue
    n.reachable = true
    for (const e of out) if (e.from === n.key) todo.push(e.to)
  }
  return { nodes: [...nodes.values()], edges: out }
}

/** Rows by distance from the start; within a row, near what leads there. */
export function layoutGraph(g: StoryGraph, dx = 230, dy = 130): Positions {
  const rank = new Map<string, number>(), start = g.nodes.find((n) => n.start), pos: Positions = {}
  const out = new Map<string, string[]>(), into = new Map<string, string[]>()
  const put = (m: Map<string, string[]>, k: string, v: string) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]) }
  for (const e of g.edges) { put(out, e.from, e.to); put(into, e.to, e.from) }
  const rows: string[][] = []
  if (start) {
    const queue = [start.key]; rank.set(start.key, 0)
    for (const k of queue) {
      const r = rank.get(k)!;(rows[r] ??= []).push(k)
      for (const to of out.get(k) ?? []) if (!rank.has(to)) { rank.set(to, r + 1); queue.push(to) }
    }
  }
  rows.forEach((row, y) => {
    const weight = new Map(row.map((k) => { const xs = (into.get(k) ?? []).flatMap((f) => (pos[f] ? [pos[f]![0]] : [])); return [k, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0] }))
    row.sort((a, b) => weight.get(a)! - weight.get(b)!).forEach((k, i) => { pos[k] = [Math.round((i - (row.length - 1) / 2) * dx), y * dy] })
  })
  // Islands, including the START menu, stand apart on the right.
  const right = Math.max(0, ...Object.values(pos).map((q) => q[0])) + dx
  g.nodes.filter((n) => !rank.has(n.key)).forEach((n, i) => { pos[n.key] = [Math.round(right + Math.floor(i / 8) * dx), (i % 8) * dy] })
  return pos
}
