/** Scene composer: the screen at the selected command, drawn by the game's own runtime.
 *  Changing something edits the command that put it there; the buttons add new commands. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { COMMANDS, MAX_ACTORS, POSITIONS, decodePng, stageAt, stagePicture, stageProject, type Actor, type Command, type Project, type Ref as By, type Stage } from '@reverie/core'
import { createCommand } from './events.tsx'
import { Num, Pick, Row } from './fields.tsx'
import { loadWasm } from './preview.tsx'
import { compileOther, edit, endMerge, findAsset, locate, play, readAsset, select, useProject, useStore } from './store.ts'

const W = 240, H = 160, SNAP = 4
const NAMED = Object.entries(POSITIONS).filter(([k]) => k !== 'custom')
/** Visible part of a sprite, relative to its centre and feet. */
interface Box { left: number; top: number; right: number; bottom: number }
const boxes = new Map<string, Box>()
async function measure(file: string): Promise<Box> {
  const img = decodePng(await readAsset(file)), b = { left: img.width, top: img.height, right: 0, bottom: 0 }
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3]! > 127) { b.left = Math.min(b.left, x); b.right = Math.max(b.right, x + 1); b.top = Math.min(b.top, y); b.bottom = Math.max(b.bottom, y + 1) }
  const w = Math.ceil(img.width / 8) * 8, h = Math.ceil(img.height / 8) * 8 // as the compiler pads it
  return b.right ? { left: b.left - w / 2, right: b.right - w / 2, top: b.top - h, bottom: b.bottom - h } : { left: -8, right: 8, top: -16, bottom: 0 }
}
const spriteOf = (p: Project, a: Actor) => findAsset(p, p.characters.find((c) => c.id === a.character)?.expressions.find((e) => e.id === a.expression)?.asset)
const commandOf = (p: Project, by: By): Command | undefined => { const s = p.scenes.find((x) => x.id === by.scene), hit = s && locate(s.commands, by.command); return hit?.list[hit.index] }
function change(by: By, fn: (c: Command) => void, merge = '') {
  edit((d) => { const s = d.scenes.find((x) => x.id === by.scene), hit = s && locate(s.commands, by.command); if (hit) fn(hit.list[hit.index]!) }, merge && `stage.${by.command}.${merge}`)
}
function setPlace(c: Command, x: number, y: number) {
  const named = NAMED.find(([, v]) => v === x)
  c.position = named ? named[0] : 'custom'; if (!named) c.x = x
  c.y = y
}
const clampX = (x: number) => Math.max(-64, Math.min(304, x)), clampY = (y: number) => Math.max(0, Math.min(224, y))

/** Draws the newest stage; while one is being drawn, later ones replace each other. */
function useDrawing(p: Project, stage: Stage, overrides: Record<string, number>) {
  const canvas = useRef<HTMLCanvasElement>(null), next = useRef<(() => Promise<void>) | null>(null), busy = useRef(false), [error, setError] = useState('')
  useEffect(() => {
    next.current = async () => {
      const r = await compileOther(stageProject(p, stage)), px = await stagePicture(await loadWasm(), r)
      canvas.current?.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), W, H), 0, 0); setError('')
    }
    const work = async () => {
      if (busy.current) return
      busy.current = true
      while (next.current) { const job = next.current; next.current = null; try { await job() } catch (e) { setError((e as Error).message) } }
      busy.current = false
    }
    void work()
  }, [p.assets, p.characters, p.variables, p.meta.theme, overrides, JSON.stringify(stage)])
  return { canvas, error }
}

export function StageView({ scene }: { scene: string }) {
  const p = useProject(), command = useStore((s) => s.sel.command), overrides = useStore((s) => s.overrides), root = p.scenes.find((s) => s.id === scene)!.commands
  const target = command && locate(root, command) ? command : undefined
  const actual = useMemo(() => stageAt(p, scene, target), [p.scenes, scene, target])
  const [picked, setPicked] = useState<string | null>(null), [drag, setDrag] = useState<{ character: string; x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null), [, measured] = useState(0)
  const stage = useMemo(() => (drag ? { ...actual, slots: actual.slots.map((a) => (a?.character === drag.character ? { ...a, x: drag.x, y: drag.y } : a)) } : actual), [actual, drag])
  const { canvas, error } = useDrawing(p, stage, overrides)
  const actors = stage.slots.filter((a) => a !== null), me = actors.find((a) => a.character === picked), name = (id: string) => p.characters.find((c) => c.id === id)?.name ?? id
  const files = actors.map((a) => spriteOf(p, a)?.file).filter((f) => f !== undefined)
  useEffect(() => {
    let live = true
    for (const f of files) readAsset(f).then(async () => { boxes.set(f, await measure(f)); if (live) measured((n) => n + 1) }).catch(() => {})
    return () => { live = false }
  }, [files.join('|'), p.assets])

  const here = (by: By | null) => by?.scene === scene
  const summary = (by: By) => { const c = commandOf(p, by); return c ? `${COMMANDS.get(c.type)?.label ?? c.type}${here(by) ? '' : ` in “${p.scenes.find((s) => s.id === by.scene)?.name}”`}` : '' }
  const Source = ({ by, what }: { by: By; what: string }) => <p className="hint">{what} <button type="button" className="link" onClick={() => select({ scene: by.scene, command: by.command })}>{summary(by)}</button>{here(by) ? '' : '. Open it there to change it.'}</p>
  const insert = (type: string, fields: object) => {
    const c = Object.assign(createCommand(COMMANDS.get(type)!), fields)
    edit((d) => { const l = d.scenes.find((s) => s.id === scene)!.commands, at = target ? locate(l, target) : null; if (at) at.list.splice(at.index + 1, 0, c); else l.push(c) })
    select({ command: c.id })
  }

  const point = (e: PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height] as const }
  const area = (a: Actor) => { const b = boxes.get(spriteOf(p, a)?.file ?? ''); return b && { left: a.x + b.left, right: a.x + b.right, top: a.y + b.top, bottom: a.y + b.bottom } }
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button) return
    const [x, y] = point(e), inside = (a: Actor) => { const b = area(a); return b && x >= b.left && x < b.right && y >= b.top && y < b.bottom }
    // In front: lowest layer, then lowest slot. What is already chosen wins, so that it can be reached behind others.
    const hits = actors.filter(inside).sort((a, b) => a.layer - b.layer), a = hits.find((h) => h.character === picked) ?? hits[0]
    setPicked(a?.character ?? null)
    if (a && here(a.place)) { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ character: a.character, x: a.x, y: a.y, dx: a.x - x, dy: a.y - y, moved: false }) }
  }
  const move = (e: PointerEvent) => {
    if (!drag) return
    const [px, py] = point(e); let x = clampX(Math.round(px + drag.dx)), y = clampY(Math.round(py + drag.dy))
    if (!e.altKey) { x = NAMED.map(([, v]) => v as number).find((v) => Math.abs(v - x) <= SNAP) ?? x; if (Math.abs(y - H) <= SNAP) y = H }
    if (x !== drag.x || y !== drag.y) setDrag({ ...drag, x, y, moved: true })
  }
  const up = () => {
    const a = drag && actual.slots.find((s) => s?.character === drag.character)
    if (drag?.moved && a && (a.x !== drag.x || a.y !== drag.y)) { endMerge(); change(a.place, (c) => setPlace(c, drag.x, drag.y)) }
    setDrag(null)
  }
  const onKey = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], n = e.shiftKey ? 8 : 1
    if (e.key === 'Escape') { setDrag(null); setPicked(null) }
    if (!d || !me || !here(me.place)) return
    e.preventDefault(); change(me.place, (c) => setPlace(c, clampX(me.x + d[0]! * n), clampY(me.y + d[1]! * n)), 'place')
  }
  const frame = me && area(me), pc = (v: number, of: number) => `${(v / of) * 100}%`, others = p.characters.filter((c) => !actors.some((a) => a.character === c.id))
  const person = me && p.characters.find((c) => c.id === me.character)
  const pictures = p.assets.filter((a) => a.kind === 'picture')

  return <section className="preview stage" aria-label="Stage">
    <header><b>Stage</b> <span className="hint">{target ? 'after the selected command' : 'at the end of the scene'}</span></header>
    <div className="stagebox">
      <canvas ref={canvas} data-testid="stage" width={W} height={H} tabIndex={0} aria-label="Screen. Drag characters; arrow keys move the chosen one." style={{ cursor: drag ? 'grabbing' : 'grab' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onKeyDown={onKey} />
      {drag?.moved && NAMED.map(([k, v]) => <span key={k} className={`guide${v === drag.x ? ' on' : ''}`} style={{ left: pc(v, W) }} />)}
      {frame && <span className={`actor${here(me.place) ? '' : ' locked'}`} style={{ left: pc(Math.max(0, frame.left), W), top: pc(Math.max(0, frame.top), H), width: pc(Math.max(0, Math.min(W, frame.right) - Math.max(0, frame.left)), W), height: pc(Math.max(0, Math.min(H, frame.bottom) - Math.max(0, frame.top)), H) }} />}
    </div>
    {error && <p className="note error">{error}</p>}
    {stage.map && <p className="note">The map is on screen here. It is not drawn on the stage.</p>}
    {!stage.known && <p className="note">This scene has not set a background yet, so the player still sees what was there before.</p>}
    {stage.dark && <p className="note">The screen is faded out at this point; the player sees nothing until it fades in.</p>}
    {stage.unsure.filter(here).map((u) => <p key={u.command} className="note">Depends on the branch taken in <button type="button" className="link" onClick={() => select({ command: u.command })}>{summary(u)}</button>. Shown: the first.</p>)}
    {stage.tooMany.length > 0 && <p className="note error">Only {MAX_ACTORS} characters fit on screen. Missing: {[...new Set(stage.tooMany)].map(name).join(', ')}</p>}

    <Row label="Background">{stage.background && here(stage.background)
      ? <Pick aria-label="Background" value={stage.picture} none="Black" options={pictures} onChange={(v) => change(stage.background!, (c) => { c.picture = v })} />
      : <Pick aria-label="Add a background" value="" none="Add…" options={pictures} onChange={(v) => insert('background', { picture: v, keepCharacters: actors.length > 0 })} />}</Row>
    <div className="stageactors">{actors.map((a) => <button type="button" key={a.character} className={a.character === picked ? 'on' : ''} aria-pressed={a.character === picked} onClick={() => setPicked(a.character === picked ? null : a.character)}>{name(a.character)}</button>)}
      {others.length > 0 && actors.length < MAX_ACTORS && <Pick aria-label="Add a character" value="" none="+ Character…" options={others} onChange={(v) => {
        const free = NAMED.map(([k, x]) => ({ k, gap: Math.min(...actors.map((a) => Math.abs(a.x - (x as number))), 999), side: Math.abs((x as number) - 120) })).sort((a, b) => b.gap - a.gap || a.side - b.side)[0]!
        insert('showCharacter', { character: v, expression: p.characters.find((c) => c.id === v)?.expressions[0]?.id ?? '', position: free.k }); setPicked(v)
      }} />}</div>
    {me && <>
      <Row label="Expression">{here(me.look) ? <Pick aria-label="Expression on stage" value={me.expression} options={person?.expressions ?? []} onChange={(v) => change(me.look, (c) => { c.expression = v })} /> : <span>{me.expression}</span>}</Row>
      {here(me.enter) && <Row label="Layer (0 = front)"><Num aria-label="Layer on stage" min={0} max={3} value={me.layer} onChange={(v) => change(me.enter, (c) => { c.layer = Math.max(0, Math.min(3, v)) }, 'layer')} /></Row>}
      <Source by={me.place} what={`x ${me.x}, y ${me.y}, set by`} />{me.look.command !== me.place.command && <Source by={me.look} what="Expression set by" />}
      <div className="toolbar"><span>From here on:</span>
        <button type="button" onClick={() => insert('moveCharacter', { character: me.character, position: NAMED.find(([, v]) => v === me.x)?.[0] ?? 'custom', x: me.x, y: me.y })}>Move</button>
        {person && person.expressions.length > 1 && <button type="button" onClick={() => insert('expression', { character: me.character, expression: person.expressions.find((x) => x.id !== me.expression)!.id })}>New expression</button>}
        <button type="button" onClick={() => insert('hideCharacter', { character: me.character })}>Hide</button></div>
    </>}
    <p className="hint">Drag characters, or nudge with the arrow keys (Shift: 8 pixels). Alt drags without snapping. Changes apply to the command that placed them.</p>
    <div className="toolbar"><button type="button" className="primary" onClick={() => play({ kind: 'start' })}>▶ Play from start</button></div>
  </section>
}
