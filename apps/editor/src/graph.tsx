/** Story graph: how scenes and maps lead to each other. */
import { useEffect, useMemo, useState } from 'react'
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, useNodesState } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { COMMANDS, layoutGraph, storyGraph, type GraphEdge, type GraphNode } from '@reverie/core'
import { createCommand } from './events.tsx'
import { edit, goTo, notify, play, select, set, useProject, useStore } from './store.ts'

type StoryNode = Node<{ n: GraphNode; errors: number; warnings: number }, 'story'>
const open = (n: GraphNode) => goTo({ kind: n.kind, id: n.id })
const tell = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '')

function Box({ data: { n, errors, warnings } }: NodeProps<StoryNode>) {
  return <div className={`gnode ${n.kind}${n.reachable ? '' : ' lost'}`} title={n.reachable ? 'Double-click to open' : 'Nothing leads here'}>
    <Handle type="target" position={Position.Top} isConnectable={n.kind === 'scene' || n.kind === 'map'} />
    <b>{n.name || n.id}</b>{errors > 0 ? <em className="flag error">{errors}</em> : warnings > 0 && <em className="flag warning">{warnings}</em>}
    <div className="hint">{n.kind === 'map' ? 'Map' : [tell(n.lines, 'line'), tell(n.choices, 'choice')].filter(Boolean).join(' · ') || 'No dialogue'}</div>
    {(n.start || n.menu || n.ends || !n.reachable) && <div className="hint mark">{[n.start && 'Game starts here', n.menu && 'START menu', n.ends && 'Ends the game', !n.reachable && 'Cannot be reached'].filter(Boolean).join(' · ')}</div>}
    {n.kind === 'scene' && <Handle type="source" position={Position.Bottom} title="Drag to another scene or map to lead there" />}
    {n.kind === 'map' && <Handle type="source" position={Position.Bottom} isConnectable={false} />}
  </div>
}
const nodeTypes = { story: Box }, arrow = { type: MarkerType.ArrowClosed, color: '#8a8aa4', width: 18, height: 18 }

export function StoryGraphView() {
  const p = useProject(), result = useStore((s) => s.result), [picked, setPicked] = useState<string | null>(null)
  const g = useMemo(() => storyGraph(p), [p.scenes, p.maps, p.meta.startScene, p.meta.menuScene])
  const auto = useMemo(() => layoutGraph(g), [g])
  const wanted = useMemo<StoryNode[]>(() => g.nodes.map((n) => {
    const [x, y] = p.graph[n.key] ?? auto[n.key]!, here = result?.diagnostics.filter((d) => d.at.kind === n.kind && d.at.id === n.id) ?? []
    return { id: n.key, type: 'story', position: { x, y }, deletable: false, data: { n, errors: here.filter((d) => d.severity === 'error').length, warnings: here.filter((d) => d.severity === 'warning').length } }
  }), [g, auto, p.graph, result])
  const [nodes, setNodes, onNodesChange] = useNodesState<StoryNode>(wanted)
  useEffect(() => { setNodes((old) => { // a box keeps its measured size, and its place while it is being dragged
    const had = new Map(old.map((n) => [n.id, n])); return wanted.map((n) => { const o = had.get(n.id); return o ? { ...o, ...n, selected: !!o.selected, ...(o.dragging && { position: o.position }) } : n })
  }) }, [wanted])
  // Places that lead to each other share one arrow with two heads.
  const pairs = useMemo(() => {
    const byId = new Map(g.edges.map((e) => [`${e.from} ${e.to}`, e])), out: { id: string; there: GraphEdge; back?: GraphEdge }[] = []
    for (const [id, e] of byId) {
      const back = e.from === e.to ? undefined : byId.get(`${e.to} ${e.from}`)
      if (back && (auto[e.from]![1] - auto[e.to]![1] || (e.from < e.to ? -1 : 1)) > 0) continue
      out.push({ id, there: e, back })
    }
    return out
  }, [g, auto])
  const edges: Edge[] = pairs.map(({ id, there: e, back }) => {
    const labels = [...new Set(e.links.map((l) => l.label).filter(Boolean))], call = e.links.every((l) => l.how === 'call')
    const label = labels.slice(0, 2).map((l) => (l.length > 26 ? l.slice(0, 25) + '…' : l)).join(', ') + (labels.length > 2 ? ` +${labels.length - 2}` : '')
    return { id, source: e.from, target: e.to, label: label || undefined, deletable: false, selected: picked === id, className: call ? 'call' : '', markerEnd: arrow, markerStart: back ? arrow : undefined }
  })
  const edge = pairs.find((e) => e.id === picked), name = (k: string) => g.nodes.find((n) => n.key === k)?.name

  const connect = ({ source, target }: Connection) => {
    const from = g.nodes.find((n) => n.key === source), to = g.nodes.find((n) => n.key === target)
    if (!from || !to || from.kind !== 'scene') return
    const c = createCommand(COMMANDS.get(to.kind === 'scene' ? 'gotoScene' : 'changeMap')!)
    c[to.kind] = to.id
    if (to.kind === 'map') { // the first free cell, so that the player does not start inside a wall
      const m = p.maps.find((x) => x.id === to.id)!, y = m.collision.findIndex((r) => r.includes(0))
      if (y >= 0) { c.y = y; c.x = m.collision[y]!.indexOf(0) }
    }
    edit((d) => { d.scenes.find((s) => s.id === from.id)!.commands.push(c) })
    setPicked(pairs.some((e) => e.id === `${target} ${source}`) ? `${target} ${source}` : `${source} ${target}`)
    notify(`Added “${COMMANDS.get(c.type)!.summary(c)}” at the end of ${from.name}`)
  }
  const moved = (_: unknown, __: Node, all: Node[]) => edit((d) => { for (const n of all) d.graph[n.id] = [Math.round(n.position.x), Math.round(n.position.y)] })

  return <div className="graph">
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onNodeDragStop={moved} onConnect={connect}
      onNodeClick={(_, n) => { setPicked(null); if (n.data.n.kind === 'scene') select({ scene: n.data.n.id, command: undefined }) }} onNodeDoubleClick={(_, n) => { if (n.data.n.kind === 'scene') set({ storyView: 'list' }); open(n.data.n) }}
      onEdgeClick={(_, e) => setPicked(e.id)} onPaneClick={() => setPicked(null)} fitView fitViewOptions={{ maxZoom: 1, padding: 0.12 }} minZoom={0.1} zoomOnDoubleClick={false} onlyRenderVisibleElements proOptions={{ hideAttribution: false }}>
      <Background /><Controls showInteractive={false} />{g.nodes.length > 12 && <MiniMap pannable zoomable />}
    </ReactFlow>
    {edge ? <aside className="links">{[edge.there, edge.back].map((e) => e && <div key={e.from}><h3>{name(e.from)} → {name(e.to)}</h3>{e.links.map((l, i) => <div key={i} className="link"><button type="button" className="link" onClick={() => { if (l.at.kind === 'scene') set({ storyView: 'list' }); goTo(l.at) }}>{{ goto: 'Goes to', call: 'Calls and returns', map: 'Changes map' }[l.how]}{l.label ? `: ${l.label}` : ''}</button></div>)}</div>)}</aside>
      : <p className="hint help">Double-click a box to open it. Drag from a scene’s lower edge to another box to lead there. Click an arrow to see its commands.</p>}
  </div>
}
export function GraphTools() {
  const p = useProject(), scene = useStore((s) => s.sel.scene)
  return <>{Object.keys(p.graph).length > 0 && <button type="button" title="Forget the positions you dragged boxes to" onClick={() => edit((d) => { d.graph = {} })}>Arrange automatically</button>}
    {scene && p.scenes.some((s) => s.id === scene) && <button type="button" onClick={() => play({ kind: 'scene', id: scene })}>▶ Play {p.scenes.find((s) => s.id === scene)!.name}</button>}</>
}
