/** Quick preview: the game runtime compiled to WebAssembly, in a canvas. */
import { useEffect, useRef, useState } from 'react'
import { KEY, RUNTIME_ERRORS, Simulator, commandAt, type CompileResult } from '@reverie/core'
import wasmUrl from '@reverie/core/runtime/runtime.wasm?url'
import { StageView } from './stage.tsx'
import { Speaker } from './audio.ts'
import { compileNow, get, notify, play, set, useProject, useStore } from './store.ts'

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
const cartridges = new Map<string, Uint8Array>()

export function Preview() {
  const path = useStore((s) => s.path)
  const target = useStore((s) => s.play), p = useProject(), composing = useStore((s) => (s.tab === 'story' && s.storyView === 'list' ? s.sel.scene : undefined))
  const canvas = useRef<HTMLCanvasElement>(null), held = useRef(0), pressed = useRef(0), pausedRef = useRef(false), stepOnce = useRef(false), erased = useRef(false), sim = useRef<Simulator | null>(null)
  const [muted, setMuted] = useState(() => localStorage.getItem('reverie.muted') === '1'), volume = useRef(1)
  volume.current = muted ? 0 : 1
  const [paused, setPaused] = useState(false), [live, setLive] = useState<{ vars: number[]; status: string; error: string } | null>(null)
  pausedRef.current = paused

  useEffect(() => {
    if (!target) return
    const speaker = new Speaker(() => volume.current)
    let running: Simulator | null = null, raf = 0, stop = false, built: CompileResult, last = 0, acc = 0, ticks = 0
    setPaused(false); held.current = 0
    const start = async () => {
      const map = target.kind === 'map' ? { map: target.id!, x: target.x ?? 0, y: target.y ?? 0 } : undefined
      const { overrides } = get()
      built = await compileNow({ startScene: target.kind === 'scene' ? target.id : undefined, startMap: map, overrides })
      if (stop) return
      set({ result: built })
      if (!built.pack) { notify('The game has errors; see Build and Test.', true); set({ play: null, tab: 'build' }); return }
      const s = await Simulator.create(await loadWasm(), built.pack, cartridges.get(path))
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
      for (let i = 0; i < n; i++) { s.step(held.current | pressed.current); pressed.current = 0; speaker.push(s.audio()) }
      speaker.flush()
      const g = canvas.current?.getContext('2d'); if (!g) return
      g.putImageData(new ImageData(new Uint8ClampedArray(s.render()), 240, 160), 0, 0)
      if (ticks++ % 6 === 0 || pausedRef.current) {
        const d = s.debug(), vars = p.variables.map((_, i) => s.getVar(i))
        set({ running: d.scriptActive ? commandAt(built.sourceMap, d.pc) : undefined })
        setLive({ vars, error: RUNTIME_ERRORS[d.error] ?? '', status: d.mode === 'explore' ? `${p.maps[d.map]?.name ?? 'Map'} (${d.x}, ${d.y})` : 'Narrative' })
      }
    }
    start().catch((e) => { notify((e as Error).message, true); set({ play: null }) })
    return () => { stop = true; if (running && !erased.current) cartridges.set(path, running.sram()); erased.current = false; cancelAnimationFrame(raf); speaker.close(); sim.current = null; set({ running: undefined }); setLive(null) }
    // The running game keeps the project it was started with; restart to pick up edits.
  }, [target])

  if (!target && composing && p.scenes.some((s) => s.id === composing)) return <StageView key={composing} scene={composing} />
  if (!target) return <section className="preview idle"><button type="button" className="primary" onClick={() => play({ kind: 'start' })}>▶ Play from start</button></section>
  const names = target.kind === 'scene' ? p.scenes.find((s) => s.id === target.id)?.name : target.kind === 'map' ? p.maps.find((m) => m.id === target.id)?.name : 'start'
  return <section className="preview">
    <header><b>Preview</b> <span className="hint">from {names} · simulation</span></header>
    <canvas ref={canvas} data-testid="screen" width={240} height={160} tabIndex={0} onClick={(e) => e.currentTarget.focus()}
      onKeyDown={(e) => { const k = KEYS[e.code]; if (k) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { held.current |= k; pressed.current |= k } } }} onKeyUp={(e) => { const k = KEYS[e.code]; if (k) held.current &= ~k }} onBlur={() => { held.current = 0 }} />
    <div className="toolbar"><button type="button" onClick={() => play({ ...target })}>Restart</button><button type="button" className={paused ? 'on' : ''} onClick={() => setPaused(!paused)}>{paused ? 'Resume' : 'Pause'}</button><button type="button" disabled={!paused} onClick={() => { stepOnce.current = true }}>Step</button><button type="button" onClick={() => set({ play: null })}>Stop</button><button type="button" className={muted ? 'on' : ''} aria-pressed={muted} onClick={() => { localStorage.setItem('reverie.muted', muted ? '0' : '1'); setMuted(!muted) }}>Mute</button><button type="button" className="push" title="Forget saved games and kept variables in the preview, then restart" onClick={() => { erased.current = true; cartridges.delete(path); play({ ...target }) }}>Erase saves</button></div>
    <p className="hint">Arrows move · Z = A · X = B (hold to skip) · Enter = START. Click the screen first.</p>
    {live?.error && <p className="note error">{live.error}</p>}
    {live && <><p data-testid="status">{live.status}</p><div className="live"><table><tbody>{p.variables.map((v, i) => <tr key={v.id} className={live.vars[i] !== v.initial ? 'changed' : ''}><td>{v.name}</td><td><input type="number" aria-label={v.name} value={live.vars[i] ?? 0} onChange={(e) => { const n = Number(e.target.value) | 0; sim.current?.setVar(i, n); setLive({ ...live, vars: live.vars.map((x, k) => (k === i ? n : x)) }) }} /></td></tr>)}</tbody></table></div></>}
  </section>
}
