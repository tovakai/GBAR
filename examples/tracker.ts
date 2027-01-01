/** Writes XM and MOD files. Used for the demo's music and for player tests. */
export interface Note { /** 1 = C-0, 49 = C-4, 97 = key off */ note?: number; ins?: number; vol?: number; fx?: number; arg?: number }
export interface Voice { name?: string; data: Float32Array; loop?: [number, number]; pingpong?: boolean; volume?: number; pan?: number; relative?: number; fine?: number; wide?: boolean; env?: [number, number][]; sustain?: number; envLoop?: [number, number]; fade?: number; vib?: [number, number, number, number] }
export interface Tune { name?: string; channels: number; speed?: number; bpm?: number; linear?: boolean; restart?: number; orders: number[]; /** [pattern][row][channel] */ patterns: (Note | undefined)[][][]; voices: Voice[] }

class Bytes {
  b: number[] = []
  u8(...v: number[]) { for (const x of v) this.b.push(x & 255); return this }
  u16(v: number) { return this.u8(v, v >> 8) }
  u32(v: number) { return this.u16(v & 0xffff).u16(v >>> 16) }
  text(s: string, n: number, pad = 0) { for (let i = 0; i < n; i++) this.b.push(i < s.length ? s.charCodeAt(i) : pad); return this }
}
export function writeXm(t: Tune): Uint8Array {
  const o = new Bytes().text('Extended Module: ', 17).text(t.name ?? '', 20).u8(0x1a).text('Reverie', 20).u16(0x104)
  o.u32(276).u16(t.orders.length).u16(t.restart ?? 0).u16(t.channels).u16(t.patterns.length).u16(t.voices.length).u16(t.linear === false ? 0 : 1).u16(t.speed ?? 6).u16(t.bpm ?? 125)
  for (let i = 0; i < 256; i++) o.u8(t.orders[i] ?? 0)
  for (const rows of t.patterns) {
    const d = new Bytes()
    for (const r of rows) for (let c = 0; c < t.channels; c++) { const n = r[c] ?? {}; d.u8(n.note ?? 0, n.ins ?? 0, n.vol ?? 0, n.fx ?? 0, n.arg ?? 0) }
    o.u32(9).u8(0).u16(rows.length).u16(d.b.length); for (const x of d.b) o.b.push(x)
  }
  for (const v of t.voices) {
    const env = v.env ?? [], w = v.wide ? 2 : 1, [ls, le] = v.loop ?? [0, 0]
    o.u32(263).text(v.name ?? '', 22).u8(0).u16(1).u32(40)
    for (let i = 0; i < 96; i++) o.u8(0)
    for (let i = 0; i < 12; i++) o.u16(env[i]?.[0] ?? 0).u16(env[i]?.[1] ?? 0)
    for (let i = 0; i < 12; i++) o.u16(0).u16(0)
    o.u8(env.length, 0, v.sustain ?? 0, v.envLoop?.[0] ?? 0, v.envLoop?.[1] ?? 0, 0, 0, 0, env.length ? 1 | (v.sustain !== undefined ? 2 : 0) | (v.envLoop ? 4 : 0) : 0, 0, ...(v.vib ?? [0, 0, 0, 0])).u16(v.fade ?? 0)
    for (let i = 0; i < 22; i++) o.u8(0)
    o.u32(v.data.length * w).u32(ls * w).u32((le - ls) * w).u8(v.volume ?? 64, v.fine ?? 0, (v.loop ? (v.pingpong ? 2 : 1) : 0) | (v.wide ? 16 : 0), v.pan ?? 128, v.relative ?? 0, 0).text(v.name ?? '', 22)
    let last = 0
    for (const s of v.data) { const x = Math.round(Math.max(-1, Math.min(1, s)) * (v.wide ? 32767 : 127)); if (v.wide) o.u16(x - last); else o.u8(x - last); last = x }
  }
  return Uint8Array.from(o.b)
}
export function writeMod(t: Tune): Uint8Array {
  const o = new Bytes().text(t.name ?? '', 20), be = (v: number) => o.u8(v >> 8, v)
  for (let i = 0; i < 31; i++) { const v = t.voices[i], [a, b] = v?.loop ?? [0, 2]; o.text(v?.name ?? '', 22); be((v?.data.length ?? 0) >> 1); o.u8((v?.fine ?? 0) & 15, v ? v.volume ?? 64 : 0); be(a >> 1); be((b - a) >> 1) }
  o.u8(t.orders.length, t.restart ?? 127); for (let i = 0; i < 128; i++) o.u8(t.orders[i] ?? 0)
  o.text(t.channels === 4 ? 'M.K.' : `${t.channels}CHN`, 4)
  for (const rows of t.patterns) for (let r = 0; r < 64; r++) for (let c = 0; c < t.channels; c++) { const n = rows[r]?.[c] ?? {}, p = n.note ? Math.round(428 / 2 ** ((n.note - 49) / 12)) : 0, i = n.ins ?? 0; o.u8((i & 0xf0) | (p >> 8), p, ((i & 15) << 4) | (n.fx ?? 0), n.arg ?? 0) }
  for (const v of t.voices) for (let i = 0; i < (v.data.length & ~1); i++) o.u8(Math.round(v.data[i]! * 127))
  return Uint8Array.from(o.b)
}
