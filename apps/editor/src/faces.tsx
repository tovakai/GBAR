/** Expressions drawn in layers: eyes that blink and mouths that talk, placed on the picture with the mouse. */
import { useEffect, useRef, useState } from 'react'
import { FACE, type Character, type Expression, type ExpressionLayer, type Project } from '@reverie/core'
import { useCanvases } from './art.ts'
import { Check, Num, Pick } from './fields.tsx'
import { edit, findAsset, useProject } from './store.ts'

const MOVES: { id: ExpressionLayer['moves']; name: string }[] = [{ id: 'no', name: 'Always there' }, { id: 'blinks', name: 'Blinks' }, { id: 'talks', name: 'Talks' }]
const fileOf = (p: Project, id: string) => findAsset(p, id)?.file ?? '', idsOf = (x: Expression) => [x.asset, ...(x.layers ?? []).flatMap((l) => [l.asset, ...l.others])]
const canvasesOf = (p: Project, x: Expression) => [...new Set(idsOf(x).map((id) => fileOf(p, id)).filter(Boolean))]

/** The expression as the game shows it. `moving` lets it blink, and talk if `talking`. */
export function Face({ x, max, moving, talking, picked, onPick, onMove }: { x: Expression; max: number; moving?: boolean; talking?: boolean; picked?: number; onPick?(i: number): void; onMove?(i: number, x: number, y: number): void }) {
  const p = useProject(), art = useCanvases(canvasesOf(p, x)), ref = useRef<HTMLCanvasElement>(null), drag = useRef<{ i: number; dx: number; dy: number } | null>(null)
  const body = art.get(fileOf(p, x.asset)), of = (id: string) => (id ? art.get(fileOf(p, id)) : undefined), layers = x.layers ?? []
  useEffect(() => {
    const c = ref.current; if (!c || !body) return
    c.width = body.width; c.height = body.height; const g = c.getContext('2d')!, begin = performance.now(); let id = 0, last = ''
    const draw = () => {
      const t = Math.floor((performance.now() - begin) * 0.0597275)
      const step = (l: ExpressionLayer) => { const n = l.others.length; if (!moving || !n || l.moves === 'no') return 0; if (l.moves === 'talks') return talking ? (Math.floor(t / 6) * 7 % 5) % (n + 1) : 0; const k = Math.floor((t % 150) / 3); return k >= 2 * n - 1 ? 0 : k < n ? k + 1 : 2 * n - 1 - k }
      const steps = layers.map(step), key = steps.join()
      if (key !== last || !id) {
        last = key; g.clearRect(0, 0, c.width, c.height); g.drawImage(body, 0, 0)
        layers.forEach((l, i) => { const q = of(steps[i] ? l.others[steps[i]! - 1]! : l.asset); if (q) g.drawImage(q, l.x, l.y) })
      }
      if (moving) id = requestAnimationFrame(draw)
    }
    draw(); return () => cancelAnimationFrame(id)
  }, [art, body, x, moving, talking])
  if (!body) return <span className="hint">no image</span>
  const z = Math.max(1, Math.floor(max / body.width)), w = Math.min(max, body.width * z)
  const size = (l: ExpressionLayer) => { const q = of(l.asset) ?? of(l.others[0] ?? ''); return q ? [q.width, q.height] as const : [8, 8] as const }
  const at = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [Math.floor(((e.clientX - r.left) / r.width) * body.width), Math.floor(((e.clientY - r.top) / r.height) * body.height)] as const }
  const mark = picked !== undefined ? layers[picked] : undefined, [mw, mh] = mark ? size(mark) : [0, 0]
  return <div className="face" style={{ width: w }}>
    <canvas ref={ref} className="pixels" data-testid={onMove ? 'face' : undefined} style={{ width: w, cursor: onMove ? 'move' : undefined }}
      onPointerDown={onMove && ((e) => {
        const [px, py] = at(e); let i = layers.findLastIndex((l) => { const [lw, lh] = size(l); return px >= l.x && py >= l.y && px < l.x + lw && py < l.y + lh })
        if (i < 0) return; onPick?.(i); drag.current = { i, dx: px - layers[i]!.x, dy: py - layers[i]!.y }; e.currentTarget.setPointerCapture(e.pointerId)
      })}
      onPointerMove={onMove && ((e) => { const d = drag.current; if (!d) return; const [px, py] = at(e), l = layers[d.i]; if (l && (l.x !== px - d.dx || l.y !== py - d.dy)) onMove(d.i, px - d.dx, py - d.dy) })}
      onPointerUp={() => { drag.current = null }} />
    {mark && <i className="mark" style={{ left: `${(mark.x / body.width) * 100}%`, top: `${(mark.y / body.height) * 100}%`, width: `${(mw / body.width) * 100}%`, height: `${(mh / body.height) * 100}%` }} />}
  </div>
}

export function Layers({ c, x, sprites }: { c: Character; x: Expression; sprites: { id: string; name: string }[] }) {
  const [picked, setPicked] = useState(0), [talking, setTalking] = useState(false), layers = x.layers ?? [], rest = c.expressions.length - 1
  const change = (fn: (l: ExpressionLayer[]) => void, merge = '') => edit((d) => {
    const e = d.characters.find((k) => k.id === c.id)?.expressions.find((k) => k.id === x.id); if (!e) return
    const l = e.layers ?? []; fn(l); if (l.length) e.layers = l; else delete e.layers
  }, merge && `layer.${c.id}.${x.id}.${merge}`)
  const add = (moves: ExpressionLayer['moves']) => { setPicked(layers.length); const first = sprites[0]?.id ?? ''; change((l) => { l.push({ asset: moves === 'no' ? first : '', x: 0, y: 0, moves, others: moves === 'no' ? [] : [first] }) }) }
  const count = (n: string) => layers.filter((l) => l.moves === n).length
  return <div className="layers">
    <div><Face x={x} max={240} moving talking={talking} picked={layers.length ? picked : undefined} onPick={setPicked} onMove={(i, px, py) => change((l) => { l[i]!.x = px; l[i]!.y = py }, `${i}.place`)} />
      {count('talks') > 0 && <label className="inline"><Check aria-label="Show talking" value={talking} onChange={setTalking} /> Show talking</label>}</div>
    <div className="list">
      <p className="hint">Small pictures on top of this expression, the first one at the bottom. Drag them into place. Eyes blink now and then; a mouth moves while letters of {c.displayName || c.name} appear.</p>
      {layers.map((l, i) => { const set = (fn: (l: ExpressionLayer) => void, merge = '') => change((k) => fn(k[i]!), merge && `${i}.${merge}`), name = `layer ${i + 1}`
        return <fieldset key={i} className={i === picked ? 'on' : ''} onFocus={() => setPicked(i)}>
          <div className="inline"><b>{i + 1}</b><Pick aria-label={`What ${name} does`} value={l.moves} options={MOVES} onChange={(v) => set((k) => { k.moves = v as ExpressionLayer['moves']; if (v === 'no') k.others = []; else if (!k.others.length) k.others = [sprites[0]?.id ?? ''] })} />
            <label>x <Num aria-label={`x of ${name}`} value={l.x} min={-240} max={240} onChange={(v) => set((k) => { k.x = v }, 'x')} /></label><label>y <Num aria-label={`y of ${name}`} value={l.y} min={-240} max={240} onChange={(v) => set((k) => { k.y = v }, 'y')} /></label>
            <button type="button" className="icon" title={`Put ${name} behind the one before it`} disabled={!i} onClick={() => { setPicked(i - 1); change((k) => { k.splice(i - 1, 0, k.splice(i, 1)[0]!) }) }}>↑</button>
            <button type="button" className="icon" title={`Remove ${name}`} onClick={() => { setPicked(0); change((k) => { k.splice(i, 1) }) }}>✕</button></div>
          <div className="inline"><span>{l.moves === 'no' ? 'Picture' : 'At rest'}</span><Pick aria-label={`Picture of ${name}`} value={l.asset} none={l.moves === 'no' ? undefined : 'Nothing (as drawn below)'} options={sprites} onChange={(v) => set((k) => { k.asset = v })} /></div>
          {l.moves !== 'no' && l.others.map((o, n) => <div className="inline" key={n}><span>{l.moves === 'blinks' ? (n === l.others.length - 1 ? 'Closed' : 'Closing') : `Mouth ${n + 1}`}</span><Pick aria-label={`Picture ${n + 1} ${name} changes to`} value={o} options={sprites} onChange={(v) => set((k) => { k.others[n] = v })} />
            {l.others.length > 1 && <button type="button" className="icon" title={`Remove picture ${n + 1} of ${name}`} onClick={() => set((k) => { k.others.splice(n, 1) })}>✕</button>}</div>)}
          {l.moves !== 'no' && l.others.length < FACE.others && <button type="button" onClick={() => set((k) => { k.others.push(sprites[0]?.id ?? '') })}>+ Picture</button>}
        </fieldset> })}
      <div className="inline"><button type="button" onClick={() => add('blinks')}>+ Eyes that blink</button><button type="button" onClick={() => add('talks')}>+ Mouth that talks</button><button type="button" onClick={() => add('no')}>+ Layer that stays</button></div>
      {layers.length > 0 && rest > 0 && <button type="button" title="Replaces the layers they have now. You can undo this." onClick={() => edit((d) => { for (const e of d.characters.find((k) => k.id === c.id)?.expressions ?? []) if (e.id !== x.id) e.layers = structuredClone(layers) })}>Use these layers for {rest === 1 ? 'the other expression' : `all ${rest} other expressions`} too</button>}
    </div>
  </div>
}
