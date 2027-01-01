import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { DIRECTIONS, LAYERS, TRIGGERS, emptyMap, emptyPage, evalExpr, exprText, slug, type GameMap, type LayerName, type MapObject, type Project } from '@reverie/core'
import { toCanvas, useCanvases, useImage } from './art.ts'
import { EventEditor } from './events.tsx'
import { Check, ConditionEditor, Num, Pick, Row, Text } from './fields.tsx'
import { SideList } from './panels.tsx'
import { edit, endMerge, findAsset, findMap, play, select, set, useProject, useStore } from './store.ts'

type Tool = 'paint' | 'rect' | 'fill' | 'erase' | 'solid' | 'object'
const TOOLS: [Tool, string, string][] = [['paint', 'Brush', 'b'], ['rect', 'Rectangle', 'r'], ['fill', 'Fill', 'f'], ['erase', 'Eraser', 'e'], ['solid', 'Walls', 'w'], ['object', 'Objects', 'o']]
type Cell = [number, number]

/** The map as the runtime would show it for the given variable values. */
function resolve(m: GameMap, get: (id: string) => number, editing?: string) {
  const layers = Object.fromEntries(LAYERS.map((l) => [l, m.layers[l].map((r) => [...r])])) as GameMap['layers'], collision = m.collision.map((r) => [...r])
  for (const q of m.patches) if (q.id === editing || (!editing && evalExpr(q.condition, get)))
    for (const c of q.cells) { const row = (c.layer === 'collision' ? collision : layers[c.layer])[c.y]; if (row && c.x < row.length) row[c.x] = c.tile }
  return { layers, collision }
}
const activePage = (o: MapObject, get: (id: string) => number) => o.pages.findLast((g) => evalExpr(g.condition, get))

export function MapsTab() {
  const p = useProject(), id = useStore((s) => s.sel.map), m = findMap(p, id)
  const tilesets = p.assets.filter((a) => a.kind === 'tileset')
  const add = () => { const n = slug('Map', p.maps.map((x) => x.id)); edit((d) => { d.maps.push(emptyMap(n, `Map ${p.maps.length + 1}`, tilesets[0]?.id ?? '')) }); select({ map: n, object: undefined, command: undefined }) }
  return <div className="cols">
    <SideList title="Maps" items={p.maps} selected={id} onSelect={(x) => select({ map: x, object: undefined, page: undefined, command: undefined })} onAdd={add} onDelete={(x) => edit((d) => { d.maps = d.maps.filter((k) => k.id !== x); delete d.graph[`map/${x}`] })} onRename={(x, name) => edit((d) => { findMap(d, x)!.name = name }, `map.${x}.name`)} />
    {m ? <MapEditor key={m.id} m={m} /> : <main className="blank"><p>{tilesets.length ? 'Create a map to build a place the player can walk around in.' : 'Import a tileset image in the Assets tab first, then create a map.'}</p></main>}
  </div>
}

function MapEditor({ m }: { m: GameMap }) {
  const p = useProject(), sel = useStore((s) => s.sel), overrides = useStore((s) => s.overrides)
  const [tool, setTool] = useState<Tool>(sel.object ? 'object' : 'paint' /* arriving from the list of problems */), [layer, setLayer] = useState<LayerName>('ground'), [tile, setTile] = useState(0), [zoom, setZoom] = useState(2)
  const [patch, setPatch] = useState<string | undefined>(), [hover, setHover] = useState<Cell | null>(null), [grid, setGrid] = useState(true)
  const canvas = useRef<HTMLCanvasElement>(null), stroke = useRef<{ key: string; start: Cell; last: Cell; value: number; obj?: Cell } | null>(null), [box, setBox] = useState<[Cell, Cell] | null>(null)
  const img = useImage(findAsset(p, m.tileset)?.file), sheet = useMemo(() => (img ? toCanvas(img) : null), [img])
  const get = (v: string) => overrides[v] ?? p.variables.find((x) => x.id === v)?.initial ?? 0
  const sheets = p.assets.filter((a) => a.kind === 'sheet'), sprites = useCanvases(sheets.map((a) => a.file))
  const set0 = findAsset(p, m.tileset), moving = useMemo(() => (set0?.kind === 'tileset' ? (set0.animations ?? []).flatMap((a) => a.blocks.slice(0, 1).flatMap((b) => Array.from({ length: a.width * a.height }, (_, i) => b + (i % a.width) + Math.floor(i / a.width) * (img ? Math.floor(img.width / 16) : 1)))) : []), [set0, img])
  const view = resolve(m, get, patch), cols = img ? Math.floor(img.width / 16) : 1
  const change = (fn: (m: GameMap, p: Project) => void, merge = '') => edit((d) => { const x = findMap(d, m.id); if (x) fn(x, d) }, merge)

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.target as HTMLElement).matches('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('.eventlist,.preview')) return
      const t = TOOLS.find((x) => x[2] === e.key); if (t) setTool(t[0])
      if (['1', '2', '3'].includes(e.key)) setLayer(LAYERS[Number(e.key) - 1]!)
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key)
  }, [])

  useEffect(() => {
    const c = canvas.current!, g = c.getContext('2d')!
    c.width = m.width * 16; c.height = m.height * 16
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height)
    const draw = (l: LayerName) => {
      g.globalAlpha = tool === 'object' || tool === 'solid' || l === layer || LAYERS.indexOf(l) < LAYERS.indexOf(layer) ? 1 : 0.45
      if (sheet) view.layers[l].forEach((r, y) => r.forEach((t, x) => { if (t >= 0) g.drawImage(sheet, (t % cols) * 16, Math.floor(t / cols) * 16, 16, 16, x * 16, y * 16, 16, 16) }))
      g.globalAlpha = 1
    }
    draw('ground'); draw('detail'); draw('foreground')
    if (grid) { g.fillStyle = 'rgba(255,255,255,.10)'; for (let x = 1; x < m.width; x++) g.fillRect(x * 16, 0, 1, c.height); for (let y = 1; y < m.height; y++) g.fillRect(0, y * 16, c.width, 1) }
    if (tool === 'solid') { g.fillStyle = 'rgba(240,70,70,.42)'; view.collision.forEach((r, y) => r.forEach((v, x) => { if (v) g.fillRect(x * 16, y * 16, 16, 16) })) }
    if (patch) { g.strokeStyle = '#f8c860'; m.patches.find((q) => q.id === patch)?.cells.forEach((k) => g.strokeRect(k.x * 16 + 1.5, k.y * 16 + 1.5, 13, 13)) }
    for (const o of m.objects) {
      const on = o.id === sel.object, page = activePage(o, get)
      g.fillStyle = on ? 'rgba(120,200,255,.4)' : page ? 'rgba(120,200,255,.16)' : 'rgba(150,150,150,.12)'; g.strokeStyle = on ? '#fff' : page ? '#78c8ff' : '#777'
      g.fillRect(o.x * 16, o.y * 16, o.width * 16, o.height * 16); g.strokeRect(o.x * 16 + 0.5, o.y * 16 + 0.5, o.width * 16 - 1, o.height * 16 - 1)
      const look = sheets.find((a) => a.id === page?.sheet), art = look && sprites.get(look.file)
      if (page && look && art) { // same anchoring as the runtime: feet on the cell
        const row = art.height >= look.frameHeight * 4 ? DIRECTIONS.indexOf(page.direction) : 0
        g.drawImage(art, 0, row * look.frameHeight, look.frameWidth, look.frameHeight, o.x * 16 + 8 - look.frameWidth / 2, o.y * 16 + 16 - look.frameHeight, look.frameWidth, look.frameHeight)
        continue
      }
      g.fillStyle = '#fff'; g.font = '8px sans-serif'; g.fillText(page ? '•' : '×', o.x * 16 + 4, o.y * 16 + 11)
    }
    if (box) { const [a, b] = box; g.strokeStyle = '#fff'; g.strokeRect(Math.min(a[0], b[0]) * 16 + 0.5, Math.min(a[1], b[1]) * 16 + 0.5, (Math.abs(a[0] - b[0]) + 1) * 16 - 1, (Math.abs(a[1] - b[1]) + 1) * 16 - 1) }
    else if (hover) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.strokeRect(hover[0] * 16 + 0.5, hover[1] * 16 + 0.5, 15, 15) }
  })

  const cellOf = (e: PointerEvent): Cell => { const r = canvas.current!.getBoundingClientRect(); return [Math.max(0, Math.min(m.width - 1, Math.floor((e.clientX - r.left) / 16 / zoom))), Math.max(0, Math.min(m.height - 1, Math.floor((e.clientY - r.top) / 16 / zoom)))] }
  /** Writes cells to the base map, or to the variation being edited. */
  const put = (cells: Cell[], value: number, merge: string) => change((d) => {
    const target = tool === 'solid' ? 'collision' : layer, q = patch ? d.patches.find((x) => x.id === patch) : undefined
    for (const [x, y] of cells) {
      if (q) {
        const base = (target === 'collision' ? d.collision : d.layers[target])[y]![x], i = q.cells.findIndex((c) => c.layer === target && c.x === x && c.y === y)
        if (i >= 0) q.cells.splice(i, 1)
        if (value !== base) q.cells.push({ layer: target, x, y, tile: value })
      } else (target === 'collision' ? d.collision : d.layers[target])[y]![x] = value
    }
  }, merge)
  const line = (a: Cell, b: Cell): Cell[] => { const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 1); return Array.from({ length: n + 1 }, (_, i) => [Math.round(a[0] + ((b[0] - a[0]) * i) / n), Math.round(a[1] + ((b[1] - a[1]) * i) / n)]) }
  const flood = ([x, y]: Cell): Cell[] => {
    const g = view.layers[layer], want = g[y]![x], out: Cell[] = [], seen = new Set<number>(), q: Cell[] = [[x, y]]
    while (q.length) { const [a, b] = q.pop()!, k = b * m.width + a; if (a < 0 || b < 0 || a >= m.width || b >= m.height || seen.has(k) || g[b]![a] !== want) continue; seen.add(k); out.push([a, b]); q.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]) }
    return out
  }
  const down = (e: PointerEvent) => {
    if (e.button === 2 || (e.button === 0 && e.altKey)) { const [x, y] = cellOf(e), t = view.layers[layer][y]![x]!; if (t >= 0) { setTile(t); setTool('paint') } return }
    if (e.button) return
    canvas.current!.setPointerCapture(e.pointerId)
    const at = cellOf(e), key = `stroke${Date.now()}`
    if (tool === 'object') {
      const o = m.objects.findLast((k) => at[0] >= k.x && at[1] >= k.y && at[0] < k.x + k.width && at[1] < k.y + k.height)
      select({ object: o?.id, page: o ? (activePage(o, get) ?? o.pages[0])?.id : undefined, command: undefined })
      if (o) stroke.current = { key, start: at, last: at, value: 0, obj: [o.x, o.y] }
      return
    }
    const value = tool === 'solid' ? (view.collision[at[1]]![at[0]] ? 0 : 1) : tool === 'erase' ? -1 : tile
    if (tool === 'fill') { put(flood(at), tile, ''); return }
    stroke.current = { key, start: at, last: at, value }
    if (tool === 'rect') setBox([at, at]); else put([at], value, key)
  }
  const moveTo = (e: PointerEvent) => {
    const at = cellOf(e), s = stroke.current; if (hover?.[0] !== at[0] || hover[1] !== at[1]) setHover(at)
    if (!s || (at[0] === s.last[0] && at[1] === s.last[1])) return
    if (s.obj) change((d) => { const o = d.objects.find((k) => k.id === sel.object)!; o.x = Math.max(0, Math.min(d.width - o.width, s.obj![0] + at[0] - s.start[0])); o.y = Math.max(0, Math.min(d.height - o.height, s.obj![1] + at[1] - s.start[1])) }, s.key)
    else if (tool === 'rect') setBox([s.start, at]); else put(line(s.last, at), s.value, s.key)
    s.last = at
  }
  const up = () => {
    const s = stroke.current; stroke.current = null
    if (s && box) { const [a, b] = box, cells: Cell[] = []; for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) cells.push([x, y]); put(cells, tile, '') }
    setBox(null); endMerge()
  }
  const addObject = (x: number, y: number) => { const id = slug('Object', m.objects.map((o) => o.id)), page = emptyPage(); change((d) => { d.objects.push({ id, name: `Object ${m.objects.length + 1}`, x, y, width: 1, height: 1, pages: [page] }) }); setTool('object'); select({ object: id, page: page.id, command: undefined }) }
  const fetchObject = () => set({ piece: { mode: 'insert', kind: 'object', objects: m.objects, place: (r, merge) => {
    const o = r.object!, taken = (x: number, y: number) => m.collision[y]![x] || m.objects.some((k) => x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height) // the free cell nearest to the middle
    const free = m.collision.flatMap((row, y) => row.map((_, x): Cell => [x, y])).filter(([x, y]) => !taken(x, y)).sort(([a, b], [c, d]) => Math.hypot(a - m.width / 2, b - m.height / 2) - Math.hypot(c - m.width / 2, d - m.height / 2))[0] ?? [0, 0]
    change((d) => { d.objects.push({ ...o, x: free[0], y: free[1] }) }, merge); setTool('object'); select({ object: o.id, page: o.pages[0]?.id, command: undefined })
  } } })
  const object = m.objects.find((o) => o.id === sel.object)
  const forced = Object.keys(overrides).length

  return <main className="mapmain">
    <div className="toolbar">
      {TOOLS.map(([t, label, k]) => <button type="button" key={t} className={tool === t ? 'on' : ''} title={`${label} (${k.toUpperCase()})`} onClick={() => setTool(t)}>{label}</button>)}
      <i /><span>Layer</span>{LAYERS.map((l, i) => <button type="button" key={l} className={layer === l ? 'on' : ''} title={`${l} (${i + 1})`} onClick={() => setLayer(l)}>{l}</button>)}
      <i /><button type="button" className={grid ? 'on' : ''} onClick={() => setGrid(!grid)}>Grid</button><button type="button" title="Zoom out" onClick={() => setZoom(Math.max(1, zoom - 1))}>−</button><span>{zoom}×</span><button type="button" title="Zoom in" onClick={() => setZoom(Math.min(5, zoom + 1))}>+</button>
      {tool === 'object' && <button type="button" title="Inserts an object saved from another game" onClick={fetchObject}>Insert object…</button>}
      <i /><span>{hover ? `${hover[0]}, ${hover[1]}` : ''}</span>
      {hover && <button type="button" className="push" title="Uses the last cell you pointed at" onClick={() => play({ kind: 'map', id: m.id, x: hover[0], y: hover[1] })}>▶ Play from here</button>}
    </div>
    <div className="mapwork">
      <div className="mapscroll" onDoubleClick={() => hover && tool === 'object' && !m.objects.some((o) => o.id === sel.object && hover[0] >= o.x && hover[0] < o.x + o.width && hover[1] >= o.y && hover[1] < o.y + o.height) && addObject(...hover)}>
        <canvas ref={canvas} data-testid="map" style={{ width: m.width * 16 * zoom, height: m.height * 16 * zoom }} onPointerDown={down} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()} />
        <p className="hint">{tool === 'object' ? 'Double-click an empty cell to add an object. Drag to move.' : 'Right-click picks the tile under the pointer.'}{patch ? ' You are painting a variation; the base map is not changed.' : forced ? ` Showing the world with ${forced} test value${forced > 1 ? 's' : ''} set (see Variables).` : ''}</p>
      </div>
      <aside className="mapside">
        {tool === 'object' && object ? <ObjectPanel m={m} o={object} change={change} /> : <>
          {sheet && img && <TilePicker sheet={sheet} cols={cols} rows={Math.floor(img.height / 16)} tile={tile} moving={moving} onPick={(t) => { setTile(t); if (tool !== 'fill' && tool !== 'rect') setTool('paint') }} />}
          {!sheet && <p className="note warning">Choose a tileset below to start painting.</p>}
          <MapSettings m={m} change={change} />
          <Variations m={m} change={change} patch={patch} setPatch={setPatch} />
        </>}
      </aside>
    </div>
    {tool === 'object' && object ? <PageEvents m={m} o={object} change={change} /> : <details className="enter"><summary>When the player enters this map ({m.onEnter.length} commands)</summary>
      <EventEditor list={m.onEnter} empty="These commands run every time the map loads." mutate={(fn, merge) => change((d) => fn(d.onEnter), merge)} /></details>}
  </main>
}
type Change = (fn: (m: GameMap, p: Project) => void, merge?: string) => void

/** `moving`: blocks that are animated; they get a mark. */
export function TilePicker({ sheet, cols, rows, tile, moving, onPick }: { sheet: HTMLCanvasElement; cols: number; rows: number; tile: number; moving?: number[]; onPick(t: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null), Z = 2
  useEffect(() => { const c = ref.current!, g = c.getContext('2d')!; c.width = cols * 16; c.height = rows * 16; g.drawImage(sheet, 0, 0); for (const b of moving ?? []) { const x = (b % cols) * 16, y = Math.floor(b / cols) * 16; g.fillStyle = '#000'; g.fillRect(x + 9, y + 1, 6, 6); g.fillStyle = '#f8c860'; for (let i = 0; i < 4; i++) g.fillRect(x + 10 + i, y + 2 + (i >> 1), 1, 4 - 2 * (i >> 1)) } g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect((tile % cols) * 16 + 1, Math.floor(tile / cols) * 16 + 1, 14, 14) }, [sheet, tile, cols, rows, moving])
  return <div className="picker" title={moving?.length ? 'Blocks marked ▸ are animated' : undefined}><canvas data-testid="tiles" ref={ref} style={{ width: cols * 16 * Z }} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(), s = r.width / cols; const x = Math.floor((e.clientX - r.left) / s), y = Math.floor((e.clientY - r.top) / s); if (x < cols && y < rows) onPick(y * cols + x) }} /></div>
}

function MapSettings({ m, change }: { m: GameMap; change: Change }) {
  const p = useProject()
  const resize = (w: number, h: number) => {
    if (w < 1 || h < 1 || w * h > 8192) return
    change((d) => {
      const fit = (g: number[][], v: number) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => g[y]?.[x] ?? v))
      for (const l of LAYERS) d.layers[l] = fit(d.layers[l], -1)
      d.collision = fit(d.collision, 0); d.width = w; d.height = h
      for (const q of d.patches) q.cells = q.cells.filter((c) => c.x < w && c.y < h)
    }, `${m.id}.size`)
  }
  return <section><h4>Map</h4>
    <Row label="Tileset"><Pick value={m.tileset} options={p.assets.filter((a) => a.kind === 'tileset')} onChange={(v) => change((d) => { d.tileset = v })} /></Row>
    <Row label="Width"><Num min={1} max={512} value={m.width} onChange={(v) => resize(v, m.height)} /></Row>
    <Row label="Height"><Num min={1} max={512} value={m.height} onChange={(v) => resize(m.width, v)} /></Row>
    <p className="hint">The screen shows 15 × 10 cells.</p>
  </section>
}

function Variations({ m, change, patch, setPatch }: { m: GameMap; change: Change; patch: string | undefined; setPatch(p: string | undefined): void }) {
  const p = useProject()
  return <section><h4>Variations</h4><p className="hint">Changes to this map while a condition holds. Select one, then paint it.</p>
    {m.patches.map((q, i) => <div key={q.id} className={`variation${q.id === patch ? ' sel' : ''}`}>
      <div className="condhead"><button type="button" className={q.id === patch ? 'on' : ''} onClick={() => setPatch(q.id === patch ? undefined : q.id)}>{q.id === patch ? 'Painting' : 'Paint'}</button>
        <Text aria-label="Variation name" value={q.name} onChange={(v) => change((d) => { d.patches[i]!.name = v }, `${q.id}.name`)} />
        <button type="button" className="icon" title="Remove variation" onClick={() => { change((d) => { d.patches.splice(i, 1) }); setPatch(undefined) }}>✕</button></div>
      {q.id === patch ? <ConditionEditor value={q.condition} onChange={(e) => change((d) => { d.patches[i]!.condition = e }, `${q.id}.cond`)} /> : <span className="hint">if {exprText(q.condition)} · {q.cells.length} cells</span>}
    </div>)}
    <button type="button" disabled={!p.variables.length} title={p.variables.length ? '' : 'Create a variable first'} onClick={() => { const id = slug('variation', m.patches.map((q) => q.id)); change((d) => { d.patches.push({ id, name: 'Variation', condition: { var: p.variables[0]!.id }, cells: [] }) }); setPatch(id) }}>+ Add variation</button>
  </section>
}

function ObjectPanel({ m, o, change }: { m: GameMap; o: MapObject; change: Change }) {
  const p = useProject(), pageId = useStore((s) => s.sel.page), g = o.pages.find((x) => x.id === pageId) ?? o.pages[0], i = g ? o.pages.indexOf(g) : -1
  const obj = (fn: (o: MapObject) => void, merge = '') => change((d) => { const x = d.objects.find((k) => k.id === o.id); if (x) fn(x) }, merge && `${o.id}.${merge}`)
  const num = (k: 'x' | 'y' | 'width' | 'height', label: string, min: number) => <Row label={label}><Num min={min} value={o[k]} onChange={(v) => obj((x) => { x[k] = Math.max(min, Math.min(255, v)) }, k)} /></Row>
  return <>
    <section><h4>Object</h4>
      <Row label="Name"><Text value={o.name} onChange={(v) => obj((x) => { x.name = v }, 'name')} /></Row>
      <div className="two">{num('x', 'X', 0)}{num('y', 'Y', 0)}{num('width', 'Width', 1)}{num('height', 'Height', 1)}</div>
      <button type="button" onClick={() => { change((d) => { d.objects = d.objects.filter((k) => k.id !== o.id) }); select({ object: undefined, command: undefined }) }}>Delete object</button>{' '}
      <button type="button" title="Saves this object with what it needs, to insert it in other games" onClick={() => set({ piece: { mode: 'save', from: { kind: 'object', map: m.id, id: o.id }, name: o.name } })}>Save for other games…</button>
    </section>
    <section><h4>States</h4><p className="hint">The last state whose condition holds is used. With none, the object is absent.</p>
      <div className="pagetabs">{o.pages.map((x, k) => <button type="button" key={x.id} className={x === g ? 'on' : ''} title={exprText(x.condition)} onClick={() => select({ page: x.id, command: undefined })}>{k + 1}</button>)}
        <button type="button" title="Add state" onClick={() => { const n = { ...structuredClone(g ?? emptyPage()), id: emptyPage().id, commands: [], condition: p.variables[0] ? { var: p.variables[0].id } : null }; obj((x) => { x.pages.push(n) }); select({ page: n.id, command: undefined }) }}>+</button>
        {o.pages.length > 1 && <button type="button" onClick={() => { obj((x) => { x.pages.splice(i, 1) }); select({ page: o.pages[i ? i - 1 : 1]!.id, command: undefined }) }}>Remove state {i + 1}</button>}</div>
      {g && <>
        {g.condition === null ? <button type="button" className="link" disabled={!p.variables.length} onClick={() => obj((x) => { x.pages[i]!.condition = { var: p.variables[0]!.id } })}>Always active. Add condition…</button>
          : <ConditionEditor value={g.condition} onChange={(e) => obj((x) => { x.pages[i]!.condition = e }, 'cond')} onRemove={() => obj((x) => { x.pages[i]!.condition = null })} />}
        <Row label="Appearance"><Pick value={g.sheet} none="Invisible" options={p.assets.filter((a) => a.kind === 'sheet')} onChange={(v) => obj((x) => { x.pages[i]!.sheet = v || null })} /></Row>
        <Row label="Facing"><Pick value={g.direction} options={DIRECTIONS} onChange={(v) => obj((x) => { x.pages[i]!.direction = v as typeof g.direction })} /></Row>
        <Row label="Runs when"><Pick value={g.trigger} options={TRIGGERS.map((t) => ({ id: t, name: { action: 'Player presses A', enter: 'Player steps on it', leave: 'Player leaves it', auto: 'Map loads', none: 'Never', beside: 'All the time' }[t] }))} onChange={(v) => obj((x) => { x.pages[i]!.trigger = v as typeof g.trigger })} /></Row>
        {g.trigger === 'beside' && <p className="hint">Runs beside the story and starts over whenever it ends, while this state is active and the map is shown, also during dialogue. To move somebody the player can talk to, put the walking into a second, invisible object.</p>}
        <Row label="Blocks the way"><Check value={g.solid} onChange={(v) => obj((x) => { x.pages[i]!.solid = v })} /></Row>
        <Row label="Turns to player"><Check value={g.facePlayer} onChange={(v) => obj((x) => { x.pages[i]!.facePlayer = v })} /></Row>
        <Row label="Movement"><Pick value={g.movement} options={[{ id: 'still', name: 'Stands still' }, { id: 'wander', name: 'Wanders' }]} onChange={(v) => obj((x) => { x.pages[i]!.movement = v as typeof g.movement })} /></Row>
        <Row label="Speed"><Num min={1} max={8} value={g.speed} onChange={(v) => obj((x) => { x.pages[i]!.speed = v }, 'speed')} /></Row>
      </>}
    </section>
    <p className="hint">{m.name}/{o.id}</p>
  </>
}

function PageEvents({ m, o, change }: { m: GameMap; o: MapObject; change: Change }) {
  const pageId = useStore((s) => s.sel.page), g = o.pages.find((x) => x.id === pageId) ?? o.pages[0]
  useEffect(() => { if (g && g.id !== pageId) set({ sel: { ...{ map: m.id, object: o.id }, page: g.id } }) }, [g, pageId, m.id, o.id])
  if (!g) return null
  return <EventEditor key={g.id} list={g.commands} beside={g.trigger === 'beside'} empty={g.trigger === 'beside' ? `What does ${o.name} do all the time? The commands repeat; add a Wait so that they take time.` : `What happens when the player uses ${o.name}? Add commands from the palette.`}
    mutate={(fn, merge) => change((d) => { const x = d.objects.find((k) => k.id === o.id)?.pages.find((k) => k.id === g.id); if (x) fn(x.commands) }, merge)} />
}
