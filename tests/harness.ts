/** Plays a project in the simulator while recording input, then replays the
 *  recording on the real ROM in mGBA and compares pictures and state. */
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { KEY, SRAM_BYTES, Simulator, TITLE_ID, buildRom, compile, encodePng, loadProject, type CompileOptions, type CompileResult, type Project } from '../packages/core/src/index.ts'
import { nodeFS, runtimeBin, runtimeWasm } from '../packages/core/src/node.ts'

export const repo = fileURLToPath(new URL('..', import.meta.url))
export const RUNNER = join(repo, 'tools/mgba-runner/build/mgba-runner')
export const demoDir = join(repo, 'examples/last-tram')

export async function compileDir(dir: string, edit?: (p: Project) => void, opt: Partial<CompileOptions> = {}) {
  const fs = nodeFS(dir), project = await loadProject(fs)
  edit?.(project)
  const result = await compile(project, { readAsset: (f) => fs.read(f), ...opt })
  return { project, result }
}

export interface Shot { frame: number; name: string; rgba: Uint8Array; vars: number[]; x: number; y: number; map: number; mode: string }
export class Player {
  keys: number[] = []; shots: Shot[] = []; visited = new Set<string>()
  cartridge: Uint8Array = new Uint8Array(0)
  /** Save memory after the replay in mGBA. */
  emulated: Uint8Array | null = null
  /** What mGBA played during the replay, 16-bit stereo at 32768 Hz. */
  heard: Int16Array = new Int16Array(0)
  sim: Simulator; result: CompileResult; project: Project
  constructor(sim: Simulator, project: Project, result: CompileResult) { this.sim = sim; this.project = project; this.result = result }
  /** `sram` is what an earlier session left in the cartridge. */
  static async start(project: Project, result: CompileResult, sram?: Uint8Array) {
    if (!result.pack) throw new Error(result.diagnostics.map((d) => d.message).join('\n'))
    const pl = new Player(await Simulator.create(await runtimeWasm(), result.pack, sram), project, result)
    pl.cartridge = sram ?? new Uint8Array(SRAM_BYTES).fill(0xff); return pl
  }
  frame(k = 0, n = 1) { for (let i = 0; i < n; i++) { this.sim.step(k); this.keys.push(k); this.visited.add(this.command()); const e = this.sim.debug().error; if (e) throw new Error(`runtime error ${e} at frame ${this.keys.length}`) } }
  tap(k: number) { this.frame(k, 2); this.frame(0, 2) }
  get(id: string) { return this.sim.getVar(this.result.variables.get(id)!) }
  shot(name: string) {
    const d = this.sim.debug()
    this.shots.push({ frame: this.keys.length, name, rgba: new Uint8Array(this.sim.render()), vars: Array.from({ length: Math.min(64, this.project.variables.length) }, (_, i) => this.sim.getVar(i)), x: d.x, y: d.y, map: d.map, mode: d.mode })
  }
  /** Advances dialogue until `done`, never answering a choice by accident. */
  until(done: () => boolean, limit = 6000) {
    for (let i = 0; i < limit; i++) { if (done()) return; const b = this.sim.debug(); const w = this.waitKind(); this.frame(b.scriptActive && w === 'text' && i % 6 === 0 ? KEY.A : 0) }
    throw new Error('gave up waiting: ' + JSON.stringify(this.sim.debug()))
  }
  waitKind(): string {
    const id = this.command(); if (!id) return ''
    if (id === TITLE_ID) return this.sim.debug().choosing ? 'choice' : ''
    return JSON.stringify(this.project).includes(`{"id":"${id}","type":"choice"`) ? 'choice' : 'text'
  }
  command() { const pc = this.sim.debug().pc; let hit = ''; for (const [o, id] of this.result.sourceMap) { if (o > pc) break; hit = id } return hit }
  /** True once any command of the scene has executed. */
  saw(scene: string) { return this.project.scenes.find((s) => s.id === scene)!.commands.some((c) => this.visited.has(c.id)) }
  /** Until the player has control. A map's enter script starts a frame after the
   *  script that loaded the map, so require a few quiet frames. */
  free() { let quiet = 0; this.until(() => (quiet = this.sim.debug().scriptActive || !this.keys.length ? 0 : quiet + 1) > 4) }
  toChoice() { this.until(() => this.waitKind() === 'choice'); this.frame(0, 4) }
  pick(i: number) { for (let k = 0; k < i; k++) this.tap(KEY.DOWN); this.tap(KEY.A) }
  /** Walks a path like "R3 U2 A" on the 16px grid. */
  walk(path: string) {
    for (const s of path.split(' ')) {
      const k = { L: KEY.LEFT, R: KEY.RIGHT, U: KEY.UP, D: KEY.DOWN, A: KEY.A }[s[0]!]!
      if (s === 'A') { this.tap(k); continue }
      const n = Number(s.slice(1) || 1), start = this.sim.debug(), goal = { x: start.x + (s[0] === 'L' ? -n : s[0] === 'R' ? n : 0), y: start.y + (s[0] === 'U' ? -n : s[0] === 'D' ? n : 0) }
      for (let i = 0; ; i++) {
        const d = this.sim.debug()
        if ((d.x === goal.x && d.y === goal.y) || d.scriptActive || d.map !== start.map) break
        if (i > 400) throw new Error(`walk ${s} blocked at ${d.x},${d.y}`)
        this.frame(k)
      }
      this.frame(0, 10)
    }
  }
  /** Turns toward a direction without moving; the way must be blocked. */
  face(d: 'L' | 'R' | 'U' | 'D') { this.tap({ L: KEY.LEFT, R: KEY.RIGHT, U: KEY.UP, D: KEY.DOWN }[d]) }
}

export interface Capture { frame: number; lag: number; vblank: number; mode: number; error: number; map: number; x: number; y: number; vars: number[]; rgb: Uint8Array }
export async function replay(p: Player, save?: string, dirty = false): Promise<Capture[]> {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-'))
  try {
    const rom = buildRom(await runtimeBin(), p.result.pack!, p.project.meta.romTitle, p.project.meta.gameCode)
    await writeFile(join(dir, 'g.gba'), rom)
    const lines: [number, string][] = []
    p.keys.forEach((k, i) => { if (k !== (p.keys[i - 1] ?? 0)) lines.push([i, `K ${i} ${k}`]) })
    p.shots.forEach((s) => lines.push([s.frame, `S ${s.frame}`]))
    lines.push([p.keys.length + 1, `E ${p.keys.length + 1}`])
    await writeFile(join(dir, 's.txt'), lines.sort((a, b) => a[0] - b[0]).map((l) => l[1]).join('\n') + '\n')
    await mkdir(join(dir, 'o')); await writeFile(join(dir, 'g.sav'), p.cartridge)
    const { stdout } = await promisify(execFile)(RUNNER, [join(dir, 'g.gba'), join(dir, 's.txt'), join(dir, 'o'), join(dir, 'g.sav'), join(dir, 'g.pcm')], { maxBuffer: 1 << 26, env: { ...process.env, ...(dirty ? { REVERIE_DIRTY: '1' } : {}) } })
    p.emulated = new Uint8Array(await readFile(join(dir, 'g.sav')))
    const pcm = new Uint8Array(await readFile(join(dir, 'g.pcm'))); p.heard = new Int16Array(pcm.buffer, 0, pcm.length >> 1)
    const out: Capture[] = []
    for (const l of stdout.trim().split('\n')) { const j = JSON.parse(l); out.push({ ...j, rgb: new Uint8Array(await readFile(join(dir, `o/${j.frame}.rgb`))) }) }
    if (save) {
      await mkdir(save, { recursive: true })
      for (const s of p.shots) {
        const c = out.find((o) => o.frame === s.frame); if (!c) continue
        const data = new Uint8Array(240 * 160 * 4).fill(255)
        for (let i = 0; i < 38400; i++) data.set(c.rgb.subarray(i * 3, i * 3 + 3), i * 4)
        await writeFile(join(save, `${s.name}.png`), encodePng({ width: 240, height: 160, data }))
      }
    }
    return out
  } finally { await rm(dir, { recursive: true, force: true }) }
}

/** Number of pixels differing by more than `tolerance` 5-bit steps. */
export function pixelDiff(a: Shot, b: Capture, tolerance: number): number {
  let n = 0
  for (let i = 0; i < 38400; i++) for (let k = 0; k < 3; k++) if (Math.abs((a.rgba[i * 4 + k]! >> 3) - (b.rgb[i * 3 + k]! >> 3)) > tolerance) { n++; break }
  return n
}
