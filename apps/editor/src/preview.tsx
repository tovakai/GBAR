/** Quick preview: the game runtime compiled to WebAssembly, in a canvas. */
import { useEffect, useRef, useState } from 'react'
import { COMMANDS, History, KEY, RUNTIME_ERRORS, SCREEN, Simulator, commandAt, commandPlaces, slug, type CommandPlace, type CompileResult, type HistoryEntry, type Project, type TestSetup } from '@reverie/core'
import wasmUrl from '@reverie/core/runtime/runtime.wasm?url'
import { StageView } from './stage.tsx'
import { Speaker } from './audio.ts'
import { compileNow, edit, get, goTo, notify, play, set, useProject, useStore } from './store.ts'

const PC_KEY = { l: 'A', r: 'S', select: 'Backspace' }
const KEYS: Record<string, number> = { ArrowUp: KEY.UP, ArrowDown: KEY.DOWN, ArrowLeft: KEY.LEFT, ArrowRight: KEY.RIGHT, KeyZ: KEY.A, KeyX: KEY.B, Enter: KEY.START, Backspace: KEY.SELECT, KeyA: KEY.L, KeyS: KEY.R }
let wasm: Promise<Uint8Array> | null = null
export const loadWasm = () => (wasm ??= fetch(wasmUrl).then(async (r) => new Uint8Array(await r.arrayBuffer())))

/** Used by `--smoke-test`: runs the open project for a second without a display. */
export async function selfTest(): Promise<string> {
  const { pack, diagnostics } = await compileNow()
  if (!pack) throw new Error(diagnostics[0]?.message ?? 'build failed')
  const s = await Simulator.create(await loadWasm(), pack)
  for (let i = 0; i < 60; i++) s.step()
  const lit = s.render().some((v, i) => i % 4 !== 3 && v > 60), d = s.debug()
  if (d.error || !lit) throw new Error(`simulator error ${d.error}, picture ${lit ? 'ok' : 'blank'}`)
  return `${pack.length} bytes of game data, ${d.frame} frames simulated`
}

/** Save memory of the preview, kept while the editor is open, per project. */
const languageNumber = (p: Project) => { const l = get().language, i = p.languages.findIndex((x) => x.id === l); return l === '-' ? 0 : i < 0 ? undefined : i + 1 }
const cartridges = new Map<string, Uint8Array>()

export function Preview() {
  const path = useStore((s) => s.path)
  const language = useStore((s) => s.language), target = useStore((s) => s.play), p = useProject(), composing = useStore((s) => (s.tab === 'story' && (s.storyView === 'list' || s.storyView === 'nodes') ? s.sel.scene : undefined))
  const canvas = useRef<HTMLCanvasElement>(null), held = useRef(0), pressed = useRef(0), pausedRef = useRef(false), stepOnce = useRef(false), erased = useRef(false), sim = useRef<Simulator | null>(null)
  const [muted, setMuted] = useState(() => localStorage.getItem('reverie.muted') === '1'), volume = useRef(1)
  volume.current = muted ? 0 : 1
  const [paused, setPaused] = useState(false), [live, setLive] = useState<{ vars: number[]; status: string; error: string; crowded: boolean } | null>(null), [log, setLog] = useState<{ entries: HistoryEntry[]; places: Map<string, CommandPlace> } | null>(null)
  pausedRef.current = paused

  useEffect(() => {
    if (!target) return
    const speaker = new Speaker(() => volume.current)
    let running: Simulator | null = null, raf = 0, stop = false, built: CompileResult, history: History, last = 0, acc = 0, ticks = 0, crowded = 0
    setPaused(false); setLog(null); held.current = 0
    const places = commandPlaces(p), empty = !!target.setup?.emptySaves
    const start = async () => {
      const map = target.kind === 'map' ? { map: target.id!, x: target.x ?? 0, y: target.y ?? 0 } : undefined
      const overrides = target.setup?.values ?? get().overrides
      built = await compileNow({ startScene: target.kind === 'scene' ? target.id : undefined, startMap: map, overrides, language: languageNumber(p) })
      if (stop) return
      set({ result: built })
      if (!built.pack) { notify('The game has errors; see Build and Test.', true); set({ play: null, tab: 'build' }); return }
      const s = await Simulator.create(await loadWasm(), built.pack, empty ? undefined : cartridges.get(path))
      history = new History(places, built.sourceMap)
      if (stop) return
      sim.current = running = s
      canvas.current?.focus(); raf = requestAnimationFrame(loop)
    }
    const loop = (now: number) => {
      if (stop) return
      raf = requestAnimationFrame(loop)
      const s = sim.current!, FRAME = 1000 / 59.7275
      acc = Math.min(acc + (last ? now - last : FRAME), 100); last = now
      let n = 0
      if (pausedRef.current) { acc = 0; if (stepOnce.current) { stepOnce.current = false; n = 1 } } else while (acc >= FRAME) { acc -= FRAME; n++ }
      if (!n && ticks) return
      for (let i = 0; i < n; i++) { s.step(held.current | pressed.current); pressed.current = 0; speaker.push(s.audio()); history.add(s.trace(), s.debug().frame) }
      speaker.flush()
      const g = canvas.current?.getContext('2d'); if (!g) return
      g.putImageData(new ImageData(new Uint8ClampedArray(s.render()), 240, 160), 0, 0)
      if (s.load().line > SCREEN.line) crowded = 60; else if (crowded) crowded--
      if (ticks++ % 6 === 0 || pausedRef.current) {
        const d = s.debug(), vars = p.variables.map((_, i) => s.getVar(i))
        set({ running: d.scriptActive ? commandAt(built.sourceMap, d.pc) : undefined })
        if ([...history.ran].some((id) => !get().ran.has(id))) set({ ran: new Set([...get().ran, ...history.ran]) })
        setLog({ entries: history.entries.slice(-200), places })
        setLive({ vars, crowded: crowded > 0, error: RUNTIME_ERRORS[d.error] ?? '', status: d.mode === 'explore' ? `${p.maps[d.map]?.name ?? 'Map'} (${d.x}, ${d.y})` : 'Narrative' })
      }
    }
    start().catch((e) => { notify((e as Error).message, true); set({ play: null }) })
    return () => { stop = true; if (running && !erased.current && !empty) cartridges.set(path, running.sram()); erased.current = false; cancelAnimationFrame(raf); speaker.close(); sim.current = null; set({ running: undefined }); setLive(null) }
    // The running game keeps the project it was started with; restart to pick up edits.
  }, [target])

  /** Keeps the place and the values of this moment as a setup. */
  const keep = () => {
    if (!target || !live || !sim.current) return
    const d = sim.current.debug(), map = d.mode === 'explore' ? p.maps[d.map] : undefined, at = log?.places.get(log.entries.at(-1)?.id ?? '')?.at
    const place: TestSetup['place'] = map ? { kind: 'map', id: map.id, x: d.x, y: d.y } : at?.kind === 'scene' ? { kind: 'scene', id: at.id } : { kind: 'start' }
    const where = place.kind === 'start' ? 'Start' : place.kind === 'map' ? `${map!.name} (${d.x}, ${d.y})` : p.scenes.find((s) => s.id === place.id)?.name ?? place.id
    edit((x) => { x.tests.push({ id: slug(where, x.tests.map((t) => t.id)), name: where, place, values: Object.fromEntries(p.variables.flatMap((v, i) => (live.vars[i] !== undefined && live.vars[i] !== v.initial ? [[v.id, live.vars[i]!]] : []))), emptySaves: false }) })
    notify(`Kept as the test setup “${where}”. See Build and Test.`)
  }
  if (!target && composing && p.scenes.some((s) => s.id === composing)) return <StageView key={composing} scene={composing} />
  if (!target) return <section className="preview idle"><button type="button" className="primary" onClick={() => play({ kind: 'start' })}>▶ Play from start</button></section>
  const names = target.kind === 'scene' ? p.scenes.find((s) => s.id === target.id)?.name : target.kind === 'map' ? p.maps.find((m) => m.id === target.id)?.name : 'start'
  return <section className="preview">
    <header><b>Preview</b> <span className="hint">from {target.setup?.name ?? names} · simulation</span>{p.languages.length > 0 && <select aria-label="Language of the preview" value={language} onChange={(e) => { set({ language: e.target.value }); play({ ...target }) }}><option value="">Language: as chosen in the game</option><option value="-">{p.meta.language}</option>{p.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</header>
    <canvas ref={canvas} data-testid="screen" width={240} height={160} tabIndex={0} onClick={(e) => e.currentTarget.focus()}
      onKeyDown={(e) => { const k = KEYS[e.code]; if (k) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { held.current |= k; pressed.current |= k } } }} onKeyUp={(e) => { const k = KEYS[e.code]; if (k) held.current &= ~k }} onBlur={() => { held.current = 0 }} />
    <div className="toolbar"><button type="button" onClick={() => play({ ...target })}>Restart</button><button type="button" className={paused ? 'on' : ''} onClick={() => setPaused(!paused)}>{paused ? 'Resume' : 'Pause'}</button><button type="button" disabled={!paused} onClick={() => { stepOnce.current = true }}>Step</button><button type="button" onClick={() => set({ play: null })}>Stop</button><button type="button" className={muted ? 'on' : ''} aria-pressed={muted} onClick={() => { localStorage.setItem('reverie.muted', muted ? '0' : '1'); setMuted(!muted) }}>Mute</button><button type="button" title="Save this place and these values as a test setup" onClick={keep}>Keep as setup</button><button type="button" className="push" title="Forget saved games and kept variables in the preview, then restart" onClick={() => { erased.current = true; cartridges.delete(path); play({ ...target }) }}>Erase saves</button></div>
    <p className="hint">Arrows move · Z = A · X = B{p.meta.reading.skip === 'none' ? '' : p.meta.reading.skip === 'read' ? ' (hold to skip read text)' : ' (hold to skip)'} · Enter = START{p.meta.reading.history !== 'none' && ` · ${PC_KEY[p.meta.reading.history]} = history`}{p.meta.reading.auto !== 'none' && ` · ${PC_KEY[p.meta.reading.auto]} = auto-advance`}. Click the screen first.</p>
    {live?.error && <p className="note error">{live.error}</p>}
    {live?.crowded && <p className="note warning">Parts of characters are missing: together they are too wide for one line of the console’s screen.</p>}
    {live && <><p data-testid="status">{live.status}</p><div className="live"><table><tbody>{p.variables.map((v, i) => <tr key={v.id} className={live.vars[i] !== v.initial ? 'changed' : ''}><td>{v.name}</td><td><input type="number" aria-label={v.name} value={live.vars[i] ?? 0} onChange={(e) => { const n = Number(e.target.value) | 0; sim.current?.setVar(i, n); setLive({ ...live, vars: live.vars.map((x, k) => (k === i ? n : x)) }) }} /></td></tr>)}</tbody></table></div></>}
    {log && log.entries.length > 0 && <details className="history" open={localStorage.getItem('reverie.history') !== '0'} onToggle={(e) => localStorage.setItem('reverie.history', e.currentTarget.open ? '1' : '0')}><summary>History</summary><ol>
      {log.entries.slice(-60).reverse().map((e, i) => { const { command: c, at } = log.places.get(e.id)!, def = COMMANDS.get(c.type); return <li key={`${log.entries.length - i}.${e.id}`}><button type="button" title={`${at.kind === 'scene' ? p.scenes.find((s) => s.id === at.id)?.name : p.maps.find((m) => m.id === at.id)?.name} · show the command`} onClick={() => goTo(at)}><time>{(e.frame / 59.7275).toFixed(1)}</time> <b>{def?.label}</b> <span>{def?.summary(c)}</span>{e.result && <em> {e.result}</em>}{e.count > 1 && <small> ×{e.count}</small>}</button></li> })}
    </ol></details>}
  </section>
}
