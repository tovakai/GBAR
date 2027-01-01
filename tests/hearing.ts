/** Compares what the preview plays with what mGBA recorded. */
import assert from 'node:assert/strict'

export type Stereo = { l: number[]; r: number[] }
export const level = (x: ArrayLike<number>, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += x[i]! ** 2; return Math.sqrt(s / (b - a)) }
/** Compares quarter-second windows; the delay must be the same throughout, or something was dropped.
 *  mGBA's output filter shifts low notes by a few samples; a lost DMA block would be 29, a frame 549. */
export function same(out: Stereo, heard: Int16Array) {
  const K = 32768 / 18157, delays: number[] = []
  for (const side of ['l', 'r'] as const) {
    const own = out[side], rom = Float32Array.from({ length: heard.length >> 1 }, (_, i) => heard[i * 2 + (side === 'l' ? 0 : 1)]!)
    const match = (from: number, d: number, N = 2000) => { let c = 0, a = 0, b = 0, mx = 0, my = 0; for (let i = 0; i < N; i++) { mx += own[from + i]!; my += rom[Math.round((from + i) * K) + d]! } mx /= N; my /= N; for (let i = 0; i < N; i++) { const x = own[from + i]! - mx, y = rom[Math.round((from + i) * K) + d]! - my; c += x * y; a += x * x; b += y * y } return c / Math.sqrt(a * b || 1) }
    // A long stretch first: a steady tone alone would fit at every period.
    let delay = 0, top = 0
    for (let d = 0; d <= 7500; d++) { const c = match(4000, d, 9000); if (c > top) { top = c; delay = d } }
    for (let from = 4000; from + 9000 < own.length; from += 4500) {
      if (level(own, from, from + 2000) < 2) continue
      let best = 0, where = 0, closest = 0 // `where` prefers the common delay unless another fits clearly better
      for (const d of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8, 9, -9, 10, -10, 11, -11, 12, -12].map((x) => x + delay)) { if ((from + 2000) * K + d + 1 >= rom.length) break; const c = match(from, d); closest = Math.max(closest, c); if (c > best + 0.01) { best = c; where = d } }
      delays.push(where)
      assert.ok(closest > 0.97, `${side} at ${(from / 18157).toFixed(2)} s: similarity ${closest.toFixed(3)}`)
    }
  }
  assert.ok(delays.length > 6, 'enough sound to compare'); assert.ok(Math.max(...delays) - Math.min(...delays) <= 16, `delay drifts: ${Math.min(...delays)}..${Math.max(...delays)}`)
  return delays[0]!
}

/** How alike both are at a place, 0..1, after the same low-pass filter on both sides, and the delay in samples of mGBA's output. */
export function alike(own: number[], heard: Int16Array, from: number, around = [0, 7000], channel = 0): [number, number] {
  const K = 32768 / 18157, filtered = (get: (i: number) => number, at: number, w: number) => { let t = 0, n = 0; for (let v = Math.ceil(at - w); v <= at + w; v++) { const g = 1 - Math.abs(v - at) / w; t += g * get(v); n += g } return t / n }
  const X = Array.from({ length: 1000 }, (_, i) => filtered((v) => own[v] ?? 0, from + i * 3, 2)), mx = X.reduce((s, v) => s + v) / X.length
  const at = (d: number) => { const Y = X.map((_, i) => filtered((v) => heard[v * 2 + channel] ?? 0, (from + i * 3) * K + d, 2 * K)), my = Y.reduce((s, v) => s + v) / Y.length; let c = 0, a = 0, b = 0; X.forEach((x, i) => { c += (x - mx) * (Y[i]! - my); a += (x - mx) ** 2; b += (Y[i]! - my) ** 2 }); return c / (Math.sqrt(a * b) || 1) }
  let best = 0, where = 0; const look = (lo: number, hi: number, by: number) => { for (let d = lo; d <= hi; d += by) { const v = at(d); if (v > best) { best = v; where = d } } }
  look(around[0]!, around[1]!, 4); look(where - 4, where + 4, 0.5); return [best, where]
}
