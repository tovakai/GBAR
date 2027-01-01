/** Runs the game runtime compiled to WebAssembly. Same C code as the ROM, with
 *  a software renderer in place of the display hardware. Simulation, not emulation. */
export const KEY = { A: 1, B: 2, SELECT: 4, START: 8, RIGHT: 16, LEFT: 32, UP: 64, DOWN: 128, R: 256, L: 512 } as const
export const RUNTIME_ERRORS = ['', 'Invalid data pack', 'Invalid opcode', 'Expression stack error', 'Scenes are calling each other too deeply', 'No free sprite slot (at most 4 characters on screen)', 'Missing resource reference']

export const SRAM_BYTES = 32768

interface Exports {
  memory: WebAssembly.Memory; __heap_base: WebAssembly.Global
  rv_boot(p: number): void; rv_frame(k: number): void; rv_render(): number; rv_debug_ptr(): number; rv_vars_ptr(): number; rv_sram_ptr(): number; rv_touch_vars(): void; rv_audio_ring(): number; rv_audio_mixed(): number; rv_trace(): number; rv_objects(): number; rv_object_load(): number; rv_traced(): number
}
export interface DebugState { frame: number; mode: 'narrative' | 'explore'; scriptActive: boolean; /** The player is choosing from a menu. */ choosing: boolean; error: number; pc: number; map: number; picture: number; x: number; y: number; maxOps: number }

/** `top` is the top of the stack before the operation: the value stored or tested. */
export interface TraceItem { pc: number; op: number; top: number }

export class Simulator {
  private x: Exports
  private constructor(x: Exports) { this.x = x }
  /** `sram` is the content of the cartridge's save memory; blank if omitted. */
  static async create(wasm: Uint8Array, pack: Uint8Array, sram?: Uint8Array): Promise<Simulator> {
    const { instance } = await WebAssembly.instantiate(wasm as BufferSource, {})
    const x = instance.exports as unknown as Exports
    const base = (Number(x.__heap_base.value) + 15) & ~15
    const need = base + pack.length - x.memory.buffer.byteLength
    if (need > 0) x.memory.grow(Math.ceil(need / 65536))
    new Uint8Array(x.memory.buffer).set(pack, base)
    const s = new Uint8Array(x.memory.buffer, x.rv_sram_ptr(), SRAM_BYTES)
    s.fill(0xff); if (sram) s.set(sram.subarray(0, SRAM_BYTES))
    x.rv_boot(base)
    return new Simulator(x)
  }
  /** A copy of the save memory. */
  sram(): Uint8Array { return new Uint8Array(this.x.memory.buffer, this.x.rv_sram_ptr(), SRAM_BYTES).slice() }
  private read = 0
  /** Operations executed since the last call, except arithmetic. The oldest are lost beyond 2048. */
  trace(): TraceItem[] {
    const SIZE = 2048, total = this.x.rv_traced(), from = Math.max(this.read, total - SIZE), d = new DataView(this.x.memory.buffer), base = this.x.rv_trace(), out: TraceItem[] = []
    for (let i = from; i < total; i++) { const at = base + (i % SIZE) * 8, w = d.getUint32(at, true); out.push({ pc: w & 0xffffff, op: w >>> 24, top: d.getInt32(at + 4, true) }) }
    this.read = total
    return out
  }
  private heard = 0
  /** Sound mixed since the last call, 304 samples per frame at 18157 Hz. */
  audio(): { left: Int8Array; right: Int8Array } {
    const SIZE = 304, FRAMES = 4, mixed = this.x.rv_audio_mixed(), n = Math.min(mixed - this.heard, FRAMES - 1), left = new Int8Array(n * SIZE), right = new Int8Array(n * SIZE)
    for (let i = 0; i < n; i++) {
      const slot = this.x.rv_audio_ring() + ((mixed - n + i) % FRAMES) * SIZE
      left.set(new Int8Array(this.x.memory.buffer, slot, SIZE), i * SIZE); right.set(new Int8Array(this.x.memory.buffer, slot + SIZE * FRAMES + 64, SIZE), i * SIZE)
    }
    this.heard = mixed
    return { left, right }
  }
  step(keys = 0): void { this.x.rv_frame(keys) }
  /** RGBA, 240x160. The view is invalidated by the next call. */
  render(): Uint8ClampedArray { return new Uint8ClampedArray(this.x.memory.buffer, this.x.rv_render(), 240 * 160 * 4) }
  /** Objects on screen, and the most cycles they need in one line of the picture last rendered (see SCREEN). */
  load(): { objects: number; line: number } { return { objects: this.x.rv_objects(), line: this.x.rv_object_load() } }
  debug(): DebugState {
    const d = new DataView(this.x.memory.buffer, this.x.rv_debug_ptr())
    return { frame: d.getUint32(4, true), mode: d.getUint8(8) ? 'explore' : 'narrative', scriptActive: !!d.getUint8(9), choosing: d.getUint8(10) === 3, error: d.getUint8(11), pc: d.getUint32(12, true),
      map: d.getUint16(16, true), picture: d.getUint16(18, true), x: d.getInt16(20, true), y: d.getInt16(22, true), maxOps: d.getUint32(28, true) }
  }
  getVar(i: number): number { return new DataView(this.x.memory.buffer).getInt32(this.x.rv_vars_ptr() + i * 4, true) }
  setVar(i: number, v: number): void { new DataView(this.x.memory.buffer).setInt32(this.x.rv_vars_ptr() + i * 4, v, true); this.x.rv_touch_vars() }
}

export function commandAt(map: [number, string][], pc: number): string | undefined {
  let lo = 0, hi = map.length - 1, hit: string | undefined
  while (lo <= hi) { const m = (lo + hi) >> 1; if (map[m]![0] <= pc) { hit = map[m]![1]; lo = m + 1 } else hi = m - 1 }
  return hit || undefined
}
