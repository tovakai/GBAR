/** Writes S3M and IT files for the player tests. */
/** `n`: 60 plays at the sample's own rate; 254 cut, 255 off, 246 fade. `x`: command like "D04". `v`: the volume column as in the file. */
export interface Cell { n?: number; i?: number; v?: number; x?: string }
export interface Env { points: [number, number][]; loop?: [number, number]; sustain?: [number, number]; carry?: boolean }
export interface Smp { data: Float32Array; loop?: [number, number]; pingpong?: boolean; sustain?: [number, number]; volume?: number; gain?: number; pan?: number; rate?: number; wide?: boolean; packed?: 1 | 2; stereo?: boolean; unsigned?: boolean; vib?: [number, number, number, number] }
export interface Ins { sample: number; map?: (n: number) => [number, number]; vol?: Env; pan?: Env; pitch?: Env; fade?: number; gain?: number; nna?: number; dct?: number; dca?: number; defaultPan?: number; cutoff?: number; pps?: [number, number] }
export interface Song { channels: number; orders: number[]; /** [pattern][row][channel] */ patterns: (Cell | undefined)[][][]; samples: Smp[]; instruments?: Ins[]; speed?: number; bpm?: number; global?: number; linear?: boolean; old?: boolean; apart?: boolean; pans?: number[]; fast?: boolean }

class Bytes {
  b: number[] = []
  u8(...v: number[]) { for (const x of v) this.b.push(x & 255); return this }
  u16(v: number) { return this.u8(v, v >> 8) }
  u32(v: number) { return this.u16(v & 0xffff).u16(v >>> 16) }
  text(s: string, n: number) { for (let i = 0; i < n; i++) this.b.push(i < s.length ? s.charCodeAt(i) : 0); return this }
  align(n: number) { while (this.b.length % n) this.b.push(0); return this.b.length }
  put32(at: number, v: number) { for (let i = 0; i < 4; i++) this.b[at + i] = (v >>> (8 * i)) & 255 }
}
const fx = (x?: string): [number, number] => (x ? [x.charCodeAt(0) - 64, parseInt(x.slice(1), 16)] : [0, 0])
const pcm = (s: Smp, x: number) => Math.round(Math.max(-1, Math.min(1, x)) * (s.wide ? 32767 : 127))

export function writeS3m(t: Song): Uint8Array {
  const o = new Bytes().text('', 28).u8(0x1a, 16).u16(0), orders = [...t.orders, 255]; if (orders.length % 2) orders.push(255)
  o.u16(orders.length).u16(t.samples.length).u16(t.patterns.length).u16(t.fast ? 64 : 0).u16(0x1320).u16(2).text('SCRM', 4).u8(t.global ?? 64, t.speed ?? 6, t.bpm ?? 125, 0xb0, 16, t.pans ? 252 : 0).text('', 10)
  for (let i = 0; i < 32; i++) o.u8(i < t.channels ? (i & 1 ? 8 : 0) + (i >> 1) : 255)
  o.u8(...orders); const at = o.b.length; for (let i = 0; i < t.samples.length + t.patterns.length; i++) o.u16(0)
  if (t.pans) for (let i = 0; i < 32; i++) o.u8(t.pans[i] === undefined ? 0 : 0x20 | t.pans[i]!)
  const para = (k: number) => { const a = o.align(16) / 16; o.b[at + k * 2] = a & 255; o.b[at + k * 2 + 1] = a >> 8 }
  t.samples.forEach((s, k) => {
    para(k); const h = o.b.length, [a, b] = s.loop ?? [0, 0]; o.u8(1).text('', 15).u32(s.data.length).u32(a).u32(b).u8(s.volume ?? 64, 0, 0, (s.loop ? 1 : 0) | (s.stereo ? 2 : 0) | (s.wide ? 4 : 0)).u32(s.rate ?? 8363).text('', 40).text('SCRS', 4)
    const d = o.align(16) / 16; o.b[h + 13] = d >> 16; o.b[h + 14] = d & 255; o.b[h + 15] = (d >> 8) & 255
    for (let side = 0; side < (s.stereo ? 2 : 1); side++) for (const x of s.data) { const v = pcm(s, x); if (s.wide) o.u16(v ^ 0x8000); else o.u8(v ^ 0x80) }
  })
  t.patterns.forEach((rows, k) => {
    para(t.samples.length + k); const h = o.b.length; o.u16(0)
    for (let r = 0; r < 64; r++) { rows[r]?.forEach((c, i) => { if (!c) return; const [e, a] = fx(c.x), m = (c.n !== undefined || c.i ? 32 : 0) | (c.v !== undefined ? 64 : 0) | (e ? 128 : 0); if (!m) return; o.u8(m | i); if (m & 32) o.u8(c.n === undefined ? 255 : c.n >= 253 ? 254 : (Math.floor((c.n - 12) / 12) << 4) | (c.n % 12), c.i ?? 0); if (m & 64) o.u8(c.v!); if (m & 128) o.u8(e, a) }); o.u8(0) }
    o.b[h] = (o.b.length - h) & 255; o.b[h + 1] = (o.b.length - h) >> 8
  })
  return Uint8Array.from(o.b)
}

/** Packs like Impulse Tracker: the width changes whenever a few values in a row need more or fewer bits. */
function pack(s: Smp, twice: boolean): number[] {
  const out: number[] = [], bits = s.wide ? 16 : 8, most = bits + 1, size = s.wide ? 0x4000 : 0x8000
  for (let from = 0; from < s.data.length; from += size) {
    const v = [...s.data.subarray(from, from + size)].map((x) => pcm(s, x)), wrap = (x: number) => (x << (32 - bits)) >> (32 - bits), d = (l: number[]) => l.map((x, i) => wrap(x - (l[i - 1] ?? 0))), list = twice ? d(d(v)) : d(v)
    const block: number[] = []; let hold = 0, have = 0, width = most; const put = (x: number, n: number) => { for (let i = 0; i < n; i++) { hold |= ((x >> i) & 1) << have; if (++have === 8) { block.push(hold); hold = have = 0 } } }
    const fits = (x: number, w: number): boolean => { if (w === most) return true; if (w < 7) return x > -(1 << (w - 1)) && x < 1 << (w - 1); const border = ((1 << bits) - 1 >> (most - w)) - bits / 2, u = x & ((1 << w) - 1); return x >= -(1 << (w - 1)) && x < 1 << (w - 1) && !(u > border && u <= border + bits) }
    list.forEach((x, i) => {
      let want = 1; while (!list.slice(i, i + 12).every((y) => fits(y, want))) want++
      if (want !== width && (want > width || i % 16 === 0) && (want > width ? !fits(x, width) : true)) {
        if (width < 7) { put(1 << (width - 1), width); put((want < width ? want : want - 1) - 1, s.wide ? 4 : 3) } else if (width < most) put(((1 << bits) - 1 >> (most - width)) - bits / 2 + (want < width ? want : want - 1), width); else put((1 << bits) | (want - 1), width)
        width = want
      }
      put(x & (2 ** Math.min(width, bits) - 1), width)
    })
    if (have) block.push(hold); out.push(block.length & 255, block.length >> 8, ...block)
  }
  return out
}

export function writeIt(t: Song): Uint8Array {
  const ins = t.instruments ?? [], o = new Bytes().text('IMPM', 4).text('', 26).u8(4, 16), orders = [...t.orders, 255]
  o.u16(orders.length).u16(ins.length).u16(t.samples.length).u16(t.patterns.length).u16(0x214).u16(0x214).u16(1 | (t.instruments ? 4 : 0) | (t.linear === false ? 0 : 8) | (t.old ? 16 : 0) | (t.apart ? 32 : 0)).u16(0).u8(t.global ?? 128, 48, t.speed ?? 6, t.bpm ?? 125, 128, 0).u16(0).u32(0).u32(0)
  for (let i = 0; i < 64; i++) o.u8(i < t.channels ? t.pans?.[i] ?? 32 : 32 | 128); for (let i = 0; i < 64; i++) o.u8(64)
  o.u8(...orders); const at = o.b.length; for (let i = 0; i < ins.length + t.samples.length + t.patterns.length; i++) o.u32(0); let k = at; const here = () => { o.put32(k, o.b.length); k += 4 }
  for (const s of ins) {
    here(); o.text('IMPI', 4).text('', 13).u8(s.nna ?? 0, s.dct ?? 0, s.dca ?? 0).u16(s.fade ?? 0).u8(s.pps?.[0] ?? 0, s.pps?.[1] ?? 60, s.gain ?? 128, s.defaultPan ?? 160, 0, 0).u16(0x214).u8(1, 0).text('', 26).u8(s.cutoff === undefined ? 0 : 128 | s.cutoff, 0, 0, 0).u16(0)
    for (let n = 0; n < 120; n++) o.u8(...(s.map?.(n) ?? [n, s.sample]))
    for (const e of [s.vol, s.pan, s.pitch]) { o.u8(e ? 1 | (e.loop ? 2 : 0) | (e.sustain ? 4 : 0) | (e.carry ? 8 : 0) : 0, e?.points.length ?? 0, ...(e?.loop ?? [0, 0]), ...(e?.sustain ?? [0, 0])); for (let i = 0; i < 25; i++) o.u8(e?.points[i]?.[1] ?? 0).u16(e?.points[i]?.[0] ?? 0); o.u8(0) }
    o.text('', 4)
  }
  const data: number[] = []
  for (const s of t.samples) {
    here(); const [a, b] = s.loop ?? [0, 0], [c, d] = s.sustain ?? [0, 0]
    o.text('IMPS', 4).text('', 13).u8(s.gain ?? 64, 1 | (s.wide ? 2 : 0) | (s.stereo ? 4 : 0) | (s.packed ? 8 : 0) | (s.loop ? 16 : 0) | (s.sustain ? 32 : 0) | (s.pingpong ? (s.sustain ? 128 : 64) : 0), s.volume ?? 64).text('', 26).u8((s.unsigned ? 0 : 1) | (s.packed === 2 ? 4 : 0), s.pan === undefined ? 32 : s.pan | 128)
    o.u32(s.data.length).u32(a).u32(b).u32(s.rate ?? 8363).u32(c).u32(d); data.push(o.b.length); o.u32(0).u8(...(s.vib ?? [0, 0, 0, 0]))
  }
  for (const rows of t.patterns) {
    here(); const d = new Bytes()
    for (const r of rows) { r.forEach((c, i) => { if (!c) return; const [e, a] = fx(c.x), m = (c.n !== undefined ? 1 : 0) | (c.i ? 2 : 0) | (c.v !== undefined ? 4 : 0) | (e ? 8 : 0); if (!m) return; d.u8((i + 1) | 128, m); if (m & 1) d.u8(c.n!); if (m & 2) d.u8(c.i!); if (m & 4) d.u8(c.v!); if (m & 8) d.u8(e, a) }); d.u8(0) }
    o.u16(d.b.length).u16(rows.length).u32(0); for (const x of d.b) o.b.push(x)
  }
  t.samples.forEach((s, i) => {
    o.put32(data[i]!, o.b.length)
    for (let side = 0; side < (s.stereo ? 2 : 1); side++) if (s.packed) for (const x of pack(s, s.packed === 2)) o.b.push(x); else for (const x of s.data) { const v = pcm(s, x); if (s.wide) o.u16(s.unsigned ? v ^ 0x8000 : v); else o.u8(s.unsigned ? v ^ 0x80 : v) }
  })
  return Uint8Array.from(o.b)
}
