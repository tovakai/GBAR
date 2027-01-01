/** Commands as boxes and arrows. Edits the same list as the event list, see logic.ts. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, getBezierPath, getSmoothStepPath, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { LOGIC_ROW, canLead, connect, connectProblem, logicOf, type Command, type LogicBox, type Slot } from '@reverie/core'
import type { Mutate } from './events.tsx'
import { notify, select } from './store.ts'

type BoxNode = Node<{ b: LogicBox; body: ReactNode }, 'box'>
type Way = Edge<{ how: string; lane?: number }, 'way'>

function Box({ data: { b, body } }: NodeProps<BoxNode>) {
  const lead = canLead(b)
  return <div className={`lbox ${b.kind}${b.reachable ? '' : ' lost'}`} style={{ width: b.width, height: b.height }} title={b.reachable ? undefined : 'Nothing leads here, so these commands never run'}>
    <Handle type="target" position={Position.Top} isConnectableStart={false} />
    {body}
    {b.kind === 'branch' && <div className="ways">{b.outs.map((o, i) => <span key={i} title={o.label}>{o.label}</span>)}</div>}
    {(b.kind === 'branch' ? b.outs : b.outs.slice(0, 1)).map((_, i, all) => <Handle key={i} id={String(i)} type="source" position={Position.Bottom} isConnectable={lead} style={{ left: `${((i + 0.5) / all.length) * 100}%` }} title={lead ? 'Drag to another box to lead there, or to an empty place to add a command' : undefined} />)}
  </div>
}
function WayLine({ id, sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, data, markerEnd, selected }: EdgeProps<Way>) {
  const how = data!.how, far = ty < sy + 10
  const [d, x, y] = how === 'branch' || (how === 'jump' && !far) ? getBezierPath({ sourceX: sx, sourceY: sy, sourcePosition: Position.Bottom, targetX: tx, targetY: ty, targetPosition: Position.Top })
    : getSmoothStepPath({ sourceX: sx, sourceY: sy, sourcePosition: Position.Bottom, targetX: tx, targetY: ty, targetPosition: Position.Top, borderRadius: 6, offset: 14, ...(far ? { centerX: data!.lane } : { centerY: ty - 20 }) })
  return <><BaseEdge id={id} path={d} markerEnd={markerEnd} />
    {how === 'jump' && selected && <EdgeLabelRenderer><span className="waylabel" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>Del removes this arrow</span></EdgeLabelRenderer>}</>
}
const nodeTypes = { box: Box }, edgeTypes = { way: WayLine }

interface Props {
  list: Command[]; mutate: Mutate; selected?: string; running?: string
  row(c: Command): ReactNode; gap(s: Slot, text?: string): ReactNode
  /** An arrow was dropped on an empty place: the next command goes there. */
  onSlot(s: Slot): void; slot: Slot | null
}
function Canvas({ list, mutate, selected, running, row, gap, onSlot, slot }: Props) {
  const [opened, setOpened] = useState<Set<string>>(new Set()), flow = useReactFlow(), pane = useRef<HTMLDivElement>(null), seen = useRef(''), dropped = useRef(false)
  const shown = (b: LogicBox) => opened.has(b.id) || b.commands.some((c) => c.id === selected || c.id === running) || (!!slot && slot.parent === b.slot.parent && String(slot.path) === String(b.slot.path) && slot.index > b.slot.index && slot.index <= b.slot.index + b.commands.length)
  const l = useMemo(() => logicOf(list, shown), [list, opened, selected, running, slot])
  const byId = useMemo(() => new Map(l.boxes.map((b) => [b.id, b])), [l])
  // Keep the selected or running command in view, without moving when it already is.
  const focus = running ?? selected
  useEffect(() => {
    const key = `${focus}`, b = focus ? l.boxes.find((x) => x.commands.some((c) => c.id === focus)) : undefined
    if (!b || seen.current === key) return
    seen.current = key
    const { x, y, zoom } = flow.getViewport(), r = pane.current!.getBoundingClientRect(), i = b.rows.findIndex((c) => typeof c !== 'number' && c.id === focus), py = b.y + 7 + i * LOGIC_ROW
    const sx = b.x * zoom + x, sy = py * zoom + y
    if (sx < 0 || sy < 0 || sx + b.width * zoom > r.width || sy + LOGIC_ROW * zoom > r.height) void flow.setCenter(b.x + b.width / 2, py + LOGIC_ROW / 2, { zoom, duration: 0 })
  }, [focus, l, flow])

  const nodes = l.boxes.filter((b) => b.kind !== 'end' || b.reachable || l.boxes.length === 1).map<BoxNode>((b) => {
    const s = b.slot; let at = 0
    const body = b.kind === 'end' ? gap(s, list.length ? 'Ends here' : 'Add a command') : b.kind === 'empty' ? gap(s, '+ add here')
      : <>{b.rows.map((c) => { if (typeof c === 'number') { at += c; return <button type="button" key="more" className="more" onClick={(e) => { e.stopPropagation(); setOpened(new Set(opened).add(b.id)) }}>… {c} more commands</button> } const g = gap({ ...s, index: s.index + at }); at++; return <div key={c.id}>{g}{row(c)}</div> })}{b.kind === 'steps' && gap({ ...s, index: s.index + b.commands.length })}</>
    return { id: b.id, type: 'box', position: { x: b.x, y: b.y }, width: b.width, height: b.height, style: { pointerEvents: 'all' }, draggable: false, selectable: false, deletable: false, data: { b, body } }
  })
  const edges = l.boxes.flatMap((b) => b.outs.flatMap<Way>((o, i) => {
    if (!o.to) return []
    const jump = o.how === 'jump' ? b.commands.at(-1)!.id : undefined, lane = o.how === 'loop' ? l.lanes.get(o.to) : l.width + 20, on = !!jump && jump === selected
    return [{ id: `${b.id} ${i}`, type: 'way', source: b.id, sourceHandle: String(i), target: o.to, deletable: false, selected: on, className: `${o.how}${b.reachable ? '' : ' lost'}`, markerEnd: { type: MarkerType.ArrowClosed, color: on ? '#f8c860' : o.how === 'jump' ? '#b08cf0' : '#8a8aa4', width: 16, height: 16 }, data: { how: o.how, lane } }]
  }))
  const join = (source: string, target: string) => {
    const from = byId.get(source), to = byId.get(target); if (!from || !to) return
    const why = connectProblem(list, from, to); if (why) { notify(why, true); return }
    let id = ''; mutate((d) => { id = connect(d, from, to) }); select({ command: id })
  }
  return <div className="lpane" ref={pane} onPointerDownCapture={() => { dropped.current = false }} onClick={(e) => { if (dropped.current || !(e.target as HTMLElement).classList.contains('react-flow__pane')) e.stopPropagation() }}>
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onConnect={(c) => join(c.source, c.target)} nodesDraggable={false} deleteKeyCode={null} disableKeyboardA11y zoomOnDoubleClick={false} minZoom={0.15} maxZoom={1.5}
      onConnectEnd={(e, c) => {
        const b = c.fromNode && byId.get(c.fromNode.id); dropped.current = true // the click that follows is not meant for the background
        if (!b || c.isValid) return
        const at = 'changedTouches' in e ? e.changedTouches[0]! : e, under = document.elementFromPoint(at.clientX, at.clientY), hit = under?.closest<HTMLElement>('.react-flow__node')?.dataset.id
        if (hit) join(b.id, hit); else if (pane.current!.contains(under)) onSlot({ ...b.slot, index: b.slot.index + b.commands.length - (b.commands.at(-1)?.type === 'jump' ? 1 : 0) })
      }}
      onEdgeClick={(e, x) => { e.stopPropagation(); const c = byId.get(x.source)!.commands.at(-1); if (x.data!.how === 'jump' && c) select({ command: c.id }) }}
      onInit={(f) => { const w = pane.current!.clientWidth, zoom = Math.min(1, Math.max(0.6, (w - 32) / l.width)); void f.setViewport({ x: (w - l.width * zoom) / 2, y: 16, zoom }); const b = l.boxes.find((x) => x.commands.some((c) => c.id === focus)); if (b) void f.setCenter(b.x + b.width / 2, b.y + LOGIC_ROW * (1 + b.rows.findIndex((c) => typeof c !== 'number' && c.id === focus)), { zoom, duration: 0 }) }}>
      <Background /><Controls showInteractive={false} />
    </ReactFlow>
  </div>
}
export function NodeView(p: Props) { return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider> }
