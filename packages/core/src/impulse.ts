/** Reads S3M and IT files and plays them on paper, like tracker.ts does for MOD and XM. In IT a new note can leave the
 *  old one sounding, so voices are not channels: every voice gets one of the places the console has for as long as it sounds. */
import { looped, type Pcm, type Performance, type VoiceTick } from './tracker.ts'

export const CUT = 254, OFF = 255, FADE = 253, NONE = -1
/** `note`: 60 plays a sample at its own rate. `fx`: 1 = A. */
interface Cell { note: number; ins: number; vol: number; fx: number; arg: number }
interface Envelope { points: [number, number][]; loop: [number, number] | null; sustain: [number, number] | null; carry: boolean }
interface Sample { pcm: number; /** the same after the key is released, if the sample has a sustain loop */ released: number; sustain: [number, number, boolean] | null; volume: number; gain: number; pan: number; rate: number; vib: { type: number; speed: number; depth: number; rate: number } }
interface Instrument { map: [number, number][]; vol: Envelope | null; pan: Envelope | null; pitch: Envelope | null; fade: number; gain: number; defaultPan: number; nna: number; dct: number; dca: number; pps: number; ppc: number }
export interface ImpulseModule { kind: 's3m' | 'it'; channels: number; orders: number[]; patterns: Map<number, Cell[][]>; instruments: Instrument[] | null; samples: (Sample | null)[]; pcm: Pcm[]; linear: boolean; old: boolean; /** E and F have a memory of their own, apart from G */ apart: boolean; fast: boolean; speed: number; bpm: number; global: number; pans: number[]; volumes: number[]; notes: string[] }

const SHORT = 'The file ends early; some notes are missing'
const view = (b: Uint8Array) => { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return { u16: (o: number) => v.getUint16(o, true), u32: (o: number) => v.getUint32(o, true), i16: (o: number) => v.getInt16(o, true), i8: (o: number) => v.getInt8(o) } }
const empty = (rows: number, channels: number): Cell[][] => Array.from({ length: rows }, () => Array.from({ length: channels }, () => ({ note: NONE, ins: 0, vol: NONE, fx: 0, arg: 0 })))
const mixed = (l: Float32Array[]) => (l.length === 1 ? l[0]! : l[0]!.map((v, i) => (v + l[1]![i]!) / 2))

export function parseS3m(b: Uint8Array): ImpulseModule {
  const { u16, u32 } = view(b), nOrd = u16(0x20), nIns = u16(0x22), nPat = u16(0x24), notes: string[] = [], signed = u16(0x2a) === 1
  const setting = [...b.subarray(0x40, 0x60)], used = setting.map((v, i) => (v < 16 ? i : -1)).filter((i) => i >= 0), channels = (used.at(-1) ?? -1) + 1
  if (!channels) throw new Error('the song has no channels for samples')
  const pans: number[] = setting.map((v) => (b[0x33]! & 0x80 ? ((v & 8 ? 12 : 3) * 64) / 15 : 32)), at = 0x60 + nOrd
  if (b[0x35] === 252) for (let i = 0; i < 32; i++) { const p = b[at + (nIns + nPat) * 2 + i]!; if (p & 0x20) pans[i] = ((p & 15) * 64) / 15 }
  const pcm: Pcm[] = []; let adlib = 0
  const samples = Array.from({ length: nIns }, (_, i): Sample | null => {
    const h = u16(at + i * 2) * 16, type = b[h]; if (type !== 1) { if (type! > 1) adlib++; return null }
    const d = ((b[h + 13]! << 16) | u16(h + 14)) * 16, flags = b[h + 31]!, wide = flags & 4, length = u32(h + 16), rate = u32(h + 32) || 8363, sides = flags & 2 ? 2 : 1
    if (d + length * (wide ? 2 : 1) > b.length) throw new Error('the file is cut off')
    const side = (k: number) => Float32Array.from({ length }, (_, j) => { const o = d + (k * length + j) * (wide ? 2 : 1); return wide ? ((signed ? u16(o) : u16(o) ^ 0x8000) << 16 >> 16) / 32768 : ((signed ? b[o]! : b[o]! ^ 0x80) << 24 >> 24) / 128 })
    const from = u32(h + 20); pcm.push(looped(mixed(Array.from({ length: sides }, (_, k) => side(k))), from, flags & 1 ? u32(h + 24) - from : 0, false))
    return { pcm: pcm.length - 1, released: -1, sustain: null, volume: Math.min(64, b[h + 28]!), gain: 1, pan: -1, rate, vib: { type: 0, speed: 0, depth: 0, rate: 0 } }
  })
  if (adlib) notes.push(`${adlib} instrument${adlib > 1 ? 's' : ''} made for an AdLib card ${adlib > 1 ? 'are' : 'is'} silent; the console plays samples only`)
  const patterns = new Map<number, Cell[][]>()
  for (let p = 0; p < nPat; p++) {
    const rows = empty(64, channels), h = u16(at + (nIns + p) * 2) * 16; patterns.set(p, rows); if (!h) continue
    for (let o = h + 2, r = 0; r < 64;) {
      if (o >= b.length) { notes.push(SHORT); break }
      const m = b[o++]!; if (!m) { r++; continue }
      const c = rows[r]![m & 31] ?? { note: NONE, ins: 0, vol: NONE, fx: 0, arg: 0 }
      if (m & 32) { const n = b[o++]!; c.note = n === 255 ? NONE : n === 254 ? CUT : (n >> 4) * 12 + (n & 15) + 12; c.ins = b[o++]! }
      if (m & 64) { const v = b[o++]!; c.vol = v <= 64 ? v : NONE }
      if (m & 128) { c.fx = b[o++]!; c.arg = b[o++]!; if (c.fx > 26) c.fx = 0 }
    }
  }
  unplayed(patterns, samples, notes)
  if ([...patterns.values()].some((p) => p.some((r) => r.some((c) => c.fx === 26)))) notes.push('The song uses filters or MIDI commands (Z), which the console cannot play')
  return { kind: 's3m', channels, orders: [...b.subarray(0x60, at)], patterns, instruments: null, samples, pcm, linear: false, old: true, apart: false, fast: !!(u16(0x26) & 64) || u16(0x28) === 0x1300, speed: b[0x31] || 6, bpm: b[0x32]! >= 33 ? b[0x32]! : 125, global: Math.min(64, b[0x30] || 64) * 2, pans, volumes: Array(channels).fill(64), notes }
}

/** Samples packed by Impulse Tracker: differences with as few bits as they need, in blocks. Returns the place after them. */
function unpack(b: Uint8Array, at: number, out: Float32Array, wide: boolean, twice: boolean): number {
  const most = wide ? 17 : 9, bits = wide ? 16 : 8, sign = (v: number) => (v << (32 - bits)) >> (32 - bits)
  for (let n = 0; n < out.length;) {
    const size = b[at]! | (b[at + 1]! << 8), end = Math.min(b.length, at + 2 + size); let o = at + 2, have = 0, hold = 0, width = most, d1 = 0, d2 = 0
    if (at + 2 > b.length) throw new Error('the file is cut off')
    const read = (k: number) => { while (have < k) { hold += (o < end ? b[o]! : 0) * 2 ** have; o++; have += 8 } const v = hold % 2 ** k; hold = Math.floor(hold / 2 ** k); have -= k; return v }
    for (const stop = Math.min(out.length, n + (wide ? 0x4000 : 0x8000)); n < stop && o <= end;) {
      let v = read(width)
      if (width < 7) { if (v === 1 << (width - 1)) { const w = read(wide ? 4 : 3) + 1; width = w < width ? w : w + 1; continue } }
      else if (width < most) { const border = ((1 << bits) - 1 >> (most - width)) - bits / 2; if (v > border && v <= border + bits) { const w = v - border; width = w < width ? w : w + 1; continue } }
      else if (v & (1 << bits)) { width = (v + 1) & 255; if (!width || width > most) throw new Error('a packed sample is damaged'); continue }
      if (width < bits) v = (v << (32 - width)) >> (32 - width)
      d1 = sign(d1 + v); d2 = sign(d2 + d1); out[n++] = (twice ? d2 : d1) / 2 ** (bits - 1)
    }
    at = end
  }
  return at
}

export function parseIt(b: Uint8Array): ImpulseModule {
  const { u16, u32, i8 } = view(b), nOrd = u16(0x20), nIns = u16(0x22), nSmp = u16(0x24), nPat = u16(0x26), made = u16(0x2a), flags = u16(0x2c), notes: string[] = []
  const offsets = 0xc0 + nOrd, pcm: Pcm[] = []
  if (flags & 4 && made < 0x200) throw new Error('this old IT version is not supported; save it again with a current tracker')
  const samples = Array.from({ length: nSmp }, (_, i): Sample | null => {
    const h = u32(offsets + (nIns + i) * 4), f = b[h + 18]!, length = u32(h + 48); if (!(f & 1) || !length) return null
    const wide = !!(f & 2), sides = f & 4 ? 2 : 1, cvt = b[h + 46]!, unit = wide ? 2 : 1, parts: Float32Array[] = []; let d = u32(h + 72)
    if (!(f & 8) && d + length * unit * sides > b.length) throw new Error('the file is cut off')
    for (let k = 0; k < sides; k++) {
      const out = new Float32Array(length); parts.push(out); let last = 0
      if (f & 8) { d = unpack(b, d, out, wide, !!(cvt & 4)); continue }
      for (let j = 0; j < length; j++, d += unit) { const raw = (wide ? u16(d) : b[d]!) ^ (cvt & 1 ? 0 : wide ? 0x8000 : 0x80); last = cvt & 4 ? last + raw : raw; out[j] = wide ? (last << 16 >> 16) / 32768 : (last << 24 >> 24) / 128 }
    }
    const data = mixed(parts), plain = looped(data, u32(h + 52), f & 16 ? u32(h + 56) - u32(h + 52) : 0, !!(f & 64)), from = u32(h + 64), sustain: Sample['sustain'] = f & 32 && u32(h + 68) - from > 1 ? [from, Math.min(length, u32(h + 68)) - from, !!(f & 128)] : null
    const pan = b[h + 47]!; if (sustain) pcm.push(looped(data, sustain[0], sustain[1], sustain[2])); pcm.push(plain)
    return { pcm: pcm.length - (sustain ? 2 : 1), released: sustain ? pcm.length - 1 : -1, sustain, volume: Math.min(64, b[h + 19]!), gain: Math.min(64, b[h + 17]!) / 64, pan: pan & 128 ? Math.min(64, pan & 127) : -1, rate: u32(h + 60) || 8363, vib: { speed: b[h + 76]!, depth: b[h + 77]!, rate: b[h + 78]!, type: b[h + 79]! } }
  })
  let filters = 0, random = false
  const envelope = (o: number): Envelope | null => {
    const f = b[o]!, n = Math.min(25, b[o + 1]!); if (!(f & 1) || !n) return null
    return { points: Array.from({ length: n }, (_, i) => [u16(o + 7 + i * 3), i8(o + 6 + i * 3)]), loop: f & 2 ? [b[o + 2]!, b[o + 3]!] : null, sustain: f & 4 ? [b[o + 4]!, b[o + 5]!] : null, carry: !!(f & 8) }
  }
  const instruments = flags & 4 ? Array.from({ length: nIns }, (_, i): Instrument => {
    const h = u32(offsets + i * 4), isFilter = b[h + 0x1d4]! & 128; if ((b[h + 0x3a]! & 128 && (b[h + 0x3a]! & 127) < 127) || (isFilter && b[h + 0x1d4]! & 1)) filters++
    if (b[h + 26] || b[h + 27]) random = true
    return { map: Array.from({ length: 120 }, (_, k) => [b[h + 64 + k * 2]!, b[h + 65 + k * 2]!]), vol: envelope(h + 0x130), pan: envelope(h + 0x182), pitch: isFilter ? null : envelope(h + 0x1d4), fade: u16(h + 20), gain: Math.min(128, b[h + 24]!) / 128, defaultPan: b[h + 25]! & 128 ? -1 : Math.min(64, b[h + 25]!), nna: b[h + 17]!, dct: b[h + 18]!, dca: b[h + 19]!, pps: i8(h + 22), ppc: b[h + 23]! }
  }) : null
  const patterns = new Map<number, Cell[][]>(); let channels = 0
  for (let p = 0; p < nPat; p++) {
    const h = u32(offsets + (nIns + nSmp + p) * 4); if (!h) { patterns.set(p, empty(64, 64)); continue }
    const n = Math.min(200, u16(h + 2)), rows = empty(n, 64), masks: number[] = [], last = empty(1, 64)[0]!; patterns.set(p, rows)
    for (let o = h + 8, r = 0, end = o + u16(h); r < n && o < end;) {
      if (o >= b.length) { notes.push(SHORT); break }
      const v = b[o++]!; if (!v) { r++; continue }
      const i = (v - 1) & 63, m = v & 128 ? (masks[i] = b[o++]!) : masks[i] ?? 0, c = rows[r]![i]!, l = last[i]!; channels = Math.max(channels, i + 1)
      if (m & 1) { const x = b[o++]!; l.note = x < 120 || x >= CUT ? x : x >= 128 && x < 253 ? FADE : NONE }
      if (m & 2) l.ins = b[o++]!
      if (m & 4) l.vol = b[o++]!
      if (m & 8) { l.fx = b[o++]!; l.arg = b[o++]! }
      if (m & 0x11) c.note = l.note; if (m & 0x22) c.ins = l.ins; if (m & 0x44) c.vol = l.vol; if (m & 0x88) { c.fx = l.fx; c.arg = l.arg }
      if (c.fx === 26) filters++
    }
  }
  if (filters) notes.push('The song uses filters or MIDI commands (Z), which the console cannot play; those notes sound brighter')
  for (const rows of patterns.values()) for (const r of rows) r.length = Math.max(1, channels)
  unplayed(patterns, samples, notes, random, [...b.subarray(0x40, 0x40 + channels)].some((p) => (p & 127) === 100))
  return { kind: 'it', channels: Math.max(1, channels), orders: [...b.subarray(0xc0, offsets)], patterns, instruments, samples, pcm, linear: !!(flags & 8), old: !!(flags & 16), apart: !!(flags & 32), fast: false, speed: b[0x32] || 6, bpm: b[0x33]! >= 31 ? b[0x33]! : 125, global: Math.min(128, b[0x30]!),
    pans: [...b.subarray(0x40, 0x80)].map((v) => ((v & 127) > 64 ? 32 : v & 127)), volumes: [...b.subarray(0x80, 0xc0)].map((v, i) => (b[0x40 + i]! & 128 ? 0 : Math.min(64, v))), notes }
}

interface Voice {
  /** envelopes switched off by the song: 1 volume, 2 panning, 4 pitch */
  off: number
  slot: number; channel: number; front: boolean; ins: Instrument | null; smp: Sample; pcm: number; note: number; at: number; base: number
  vol: number; pan: number; volume: number; key: boolean; fading: boolean; fade: number; nna: number; pos: [number, number, number]; vib: number; vibDepth: number; start: number; offset: number; rate: number; loud: number
}
interface Chan {
  v: Voice | null; ins: number; vol: number; pan: number; volume: number; note: number; target: number; mem: Record<string, number>
  vibPos: number; vibSpeed: number; vibDepth: number; tremPos: number; tremSpeed: number; tremDepth: number; panPos: number; panSpeed: number; panDepth: number; loopRow: number; loopCount: number; dPitch: number; dVol: number; dPan: number; quiet: boolean
}
/** Says what the song asks for and will not get. */
function unplayed(patterns: Map<number, Cell[][]>, samples: (Sample | null)[], notes: string[], random = false, surround = false) {
  const other = new Set<string>(); if (samples.some((s) => s && s.vib.depth && s.vib.type === 3)) random = true
  for (const rows of patterns.values()) for (const r of rows) for (const { fx, arg } of r) {
    if (fx !== 19) continue
    const hi = arg >> 4, lo = arg & 15
    if (hi >= 3 && hi <= 5 && (lo & 3) === 3) random = true
    else if (arg === 0x91) surround = true
    else if (hi === 1 || hi === 2 || (hi === 9 && lo > 1) || hi === 15) other.add(`S${arg.toString(16).toUpperCase().padStart(2, '0')}`)
  }
  if (random) notes.push('The song varies notes at random, which is left out: every pass sounds the same')
  if (surround) notes.push('The song uses surround sound; it plays in the middle instead')
  if (other.size) notes.push(`Commands without effect here: ${[...other].sort().join(', ')}`)
}

/** Scream Tracker's own, slightly uneven semitones. */
const PERIODS = [1712, 1616, 1524, 1440, 1356, 1280, 1208, 1140, 1076, 1016, 960, 907]
const PORTA = [0, 1, 4, 8, 16, 32, 64, 96, 128, 255], RETRIG = (v: number, q: number) => [v, v - 1, v - 2, v - 4, v - 8, v - 16, (v * 2) / 3, v / 2, v, v + 1, v + 2, v + 4, v + 8, v + 16, v * 1.5, v * 2][q]!
/** The waves of vibrato and tremolo, a turn is 64: sine, falling ramp, square. Scream Tracker's ramp starts in the middle, its square goes below zero. */
const wave = (type: number, pos: number, scream = false): number => { const p = pos & 63; switch (type & 3) { case 1: return scream ? (p < 32 ? -p / 32 : 2 - p / 32) : 1 - p / 32; case 2: return p < 32 ? 1 : scream ? -1 : 0; default: return Math.sin((p / 32) * Math.PI) } }
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

/** `places`: voices that can sound at once. */
export function performImpulse(m: ImpulseModule, places = 12, maxSeconds = 1200): Performance {
  const it = m.kind === 'it', ticks: Performance['ticks'] = [], seen = new Map<string, number>(), visits = new Map<string, number>(), notes = [...new Set(m.notes)]
  const ch: Chan[] = Array.from({ length: m.channels }, (_, i) => ({ v: null, ins: 0, vol: 0, pan: m.pans[i]!, volume: m.volumes[i]!, note: NONE, target: 0, mem: {}, vibPos: 0, vibSpeed: 0, vibDepth: 0, tremPos: 0, tremSpeed: 0, tremDepth: 0, panPos: 0, panSpeed: 0, panDepth: 0, loopRow: 0, loopCount: 0, dPitch: 0, dVol: 0, dPan: 0, quiet: false }))
  const slots: (Voice | null)[] = Array(places).fill(null); let stolen = 0
  let speed = m.speed, bpm = m.bpm, global = m.global, order = -1, row = 0, loop = -1, seconds = 0, end = -1
  const next = (from: number) => { let o = from; while (m.orders[o] === 254) o++; return m.orders[o] === undefined || m.orders[o] === 255 ? -1 : o }
  order = next(0); if (order < 0) return { voices: places, samples: m.pcm, ticks, loop: -1, end: 0, notes }

  // Pitch counts in 1/64 semitones, or in periods as on the Amiga: then a slide is wider for low notes.
  const pitchOf = (note: number, s: Sample) => (m.linear ? note * 64 : it ? 14317056 / (s.rate * 2 ** ((note - 60) / 12)) : (8363 * PERIODS[note % 12]! * 2 ** (5 - Math.floor(note / 12))) / s.rate), rateOf = (p: number, s: Sample) => (m.linear ? s.rate * 2 ** ((p - 3840) / 768) : 14317056 / Math.max(1, p))
  const up = (p: number, units: number) => (m.linear ? p + units : Math.max(1, p - units))
  /** Impulse Tracker keeps whole Hz after every slide. */
  const whole = (p: number) => (it && !m.linear ? 14317056 / Math.max(1, Math.floor(14317056 / p)) : p)
  // All commands of an S3M share one memory.
  const recall = (c: Chan, k: string, v: number) => { const key = it ? k : 'all'; if (v) c.mem[key] = v; return c.mem[key] ?? 0 }
  /** What a slide does in this tick: x0 up, 0x down, xF and Fx once at the start of the row. */
  const slide = (a: number, k: number, always = false) => { const hi = a >> 4, lo = a & 15; if (lo === 15 && hi) return k ? 0 : hi; if (hi === 15 && lo) return k ? 0 : -lo; if (!k && !always) return 0; return lo ? (hi && it ? 0 : -lo) : hi }
  const drop = (v: Voice) => { if (slots[v.slot] === v) slots[v.slot] = null; const c = ch[v.channel]!; if (c.v === v) c.v = null }
  const release = (v: Voice) => {
    if (!v.key) return; v.key = false
    if (v.ins && (!v.ins.vol || v.ins.vol.loop)) v.fading = true
    if (v.smp.released >= 0) { const [from, n, both] = v.smp.sustain!; let p = v.at; if (p >= from) { p = (p - from) % (both ? 2 * n : n); p = from + (p < n ? p : 2 * n - 1 - p) } v.pcm = v.smp.released; v.start = v.pcm; v.offset = Math.floor(p); v.at = p }
  }
  const act = (v: Voice, how: number) => { if (how === 0) drop(v); else if (how === 2) release(v); else if (how === 3) v.fading = true }
  const place = (v: Voice) => {
    let s = slots.indexOf(null)
    if (s < 0) { stolen++; const all = slots as Voice[], back = all.filter((x) => !x.front), q = (back.length ? back : all).reduce((a, x) => (x.loud < a.loud ? x : a)); s = q.slot; drop(q) }
    slots[s] = v; v.slot = s
  }
  const defaults = (c: Chan, smp: Sample, ins: Instrument | null) => { c.vol = smp.volume; if (ins && ins.defaultPan >= 0) c.pan = ins.defaultPan; if (smp.pan >= 0) c.pan = smp.pan }
  const strike = (c: Chan, i: number, x: Cell) => {
    const porta = x.fx === 7 || x.fx === 12 || (it && x.vol >= 193 && x.vol <= 202)
    if (x.note === CUT) { if (c.v) drop(c.v) } else if (x.note === OFF) { if (c.v) release(c.v) } else if (x.note === FADE) { if (c.v) c.v.fading = true }
    if (x.ins) c.ins = x.ins
    const played = x.note >= 0 && x.note < 120 ? x.note : c.note; if (played < 0) return
    const ins = m.instruments ? m.instruments[c.ins - 1] ?? null : null, [note, number] = ins ? ins.map[played]! : [played, c.ins], smp = m.instruments && !ins ? null : m.samples[number - 1] ?? null
    if (x.ins && smp) { defaults(c, smp, ins); if (c.v && porta && m.apart) { c.v.pos = [0, 0, 0]; c.v.fade = 1024; c.v.fading = false } }
    if (x.note < 0 || x.note >= 120) return
    c.note = played
    if (!smp) { if (c.v) drop(c.v); return }
    if (porta && c.v) { c.target = pitchOf(note, smp); return }
    const old = c.v; let pos: Voice['pos'] = [0, 0, 0]
    if (ins && old?.ins === ins) pos = [ins.vol, ins.pan, ins.pitch].map((e, k) => (e?.carry ? old.pos[k]! : 0)) as Voice['pos']
    if (m.instruments) for (const v of slots) if (v && v.channel === i && v.ins?.dct && (v === old ? v.nna !== 0 : true)) { // the same note again
      const same = v.ins === ins && (v.ins.dct === 1 ? v.note === played : v.ins.dct === 2 ? v.smp === smp : true); if (same) act(v, [0, 2, 3][v.ins.dca] ?? 0)
    }
    if (old && c.v === old) { if (m.instruments && old.nna) { act(old, old.nna); old.front = false; old.vol = c.vol; old.pan = c.pan; old.volume = c.volume } else drop(old) }
    const shift = ins?.pps ? ((played - ins.ppc) * ins.pps) / 8 : 0; if (shift && ins!.defaultPan >= 0) c.pan = clamp(c.pan + shift, 0, 64)
    const length = m.pcm[smp.pcm]!.data.length; let offset = 0
    if (x.fx === 15) { offset = recall(c, 'O', x.arg) * 256 + (c.mem.Oh ?? 0) * 65536; if (offset >= length) offset = it && !m.old ? 0 : Math.max(0, m.pcm[smp.pcm]!.loop >= 0 ? m.pcm[smp.pcm]!.loop : length - 1) }
    const v: Voice = { slot: 0, channel: i, front: true, ins, smp, pcm: smp.pcm, note: played, at: offset, base: pitchOf(note, smp), vol: 0, pan: 0, volume: 64, key: true, fading: false, fade: 1024, nna: ins?.nna ?? 0, pos, vib: 0, vibDepth: 0, start: smp.pcm, offset, rate: 0, loud: 1, off: 0 }
    place(v); c.v = v; c.target = v.base; c.dPan = 0; if (!((c.mem.S3 ?? 0) & 4)) c.vibPos = 0; if (!((c.mem.S4 ?? 0) & 4)) c.tremPos = 0; c.mem.Qc = 0
  }
  const tonePorta = (c: Chan, units: number) => { const v = c.v; if (v) v.base = v.base < c.target ? Math.min(c.target, v.base + units) : Math.max(c.target, v.base - units) }
  const pitchSlide = (c: Chan, units: number) => { if (c.v) c.v.base = whole(up(c.v.base, units)) }
  // Each of the three players does it differently. The old ones go twice as far, and down first.
  const vibrato = (c: Chan, k: number) => {
    if (it && (!m.old || k)) c.vibPos += c.vibSpeed
    c.dPitch = wave(c.mem.S3 ?? 0, c.vibPos, !it) * c.vibDepth * (m.old ? -2 : 1)
    if (!it && k) c.vibPos += c.vibSpeed
  }
  const envelope = (e: Envelope, v: Voice, k: number, volume: boolean): number => {
    const p = e.points; let pos = v.pos[k]!
    const round = v.key && e.sustain ? e.sustain : e.loop, last = p.at(-1)![0]; let i = 0
    while (i < p.length - 1 && p[i + 1]![0] <= pos) i++
    const a = p[i]!, b = p[i + 1], value = b && b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (pos - a[0])) / (b[0] - a[0]) : a[1]
    pos++
    if (round) { if (pos > p[round[1]]![0]) pos = p[round[0]]![0] }
    else if (pos > last) { pos = last + 1; if (volume) { if (!p.at(-1)![1]) v.fade = 0; v.fading = true } }
    v.pos[k] = pos; return value
  }

  for (;;) {
    const here = `${order}.${row}`, n = (visits.get(here) ?? 0) + 1
    const state = JSON.stringify([here, speed, bpm, global, ch.map((c) => ({ ...c, v: 0, vibPos: c.vibPos & 63, tremPos: c.tremPos & 63, panPos: c.panPos & 63 })), slots.map((v) => v && { ...v, ins: 0, smp: 0, start: 0, offset: 0, loud: 0, vib: v.vib & 255, at: m.pcm[v.pcm]!.loop >= 0 ? 0 : Math.round(v.at) })])
    const before = seen.get(state)
    if (before !== undefined) { loop = before; break }
    if (n > 6 * 64) { loop = ticks.length ? 0 : -1; break }
    if (seconds > maxSeconds) { notes.push(`Only the first ${Math.round(maxSeconds / 60)} minutes are used`); loop = 0; break }
    seen.set(state, ticks.length); visits.set(here, n)

    const pattern = m.patterns.get(m.orders[order]!), cells = pattern?.[row]
    let jump = -1, brk = -1, patLoop = -1, repeat = 0, extra = 0
    for (const x of cells ?? []) { if (x.fx === 1 && x.arg) speed = x.arg; if (x.fx === 19 && x.arg >> 4 === 14 && !repeat) repeat = x.arg & 15; if (it && x.fx === 19 && x.arg >> 4 === 6) extra += x.arg & 15 }
    const last = speed + extra, length = last * (repeat + 1)
    for (let t = 0; t < length; t++) {
      const k = t % last
      ch.forEach((c, i) => {
        const x = cells?.[i]; c.dPitch = c.dVol = 0; c.quiet = false
        if (!x) return
        const { fx } = x; let { arg } = x; if (fx === 19) arg = recall(c, 'S', arg); const hi = arg >> 4, lo = arg & 15, late = fx === 19 && hi === 13 ? lo || 1 : 0
        if (t === late) {
          if (x.note !== NONE || x.ins) strike(c, i, x)
          const v = x.vol
          if (v >= 0 && v <= 64) c.vol = v
          else if (v >= 128 && v <= 192) { c.pan = v - 128; c.dPan = 0 }
        }
        if (it && x.vol > 64) { // volume column
          const v = x.vol, d = v <= 104 ? (v - 65) % 10 : 0
          if (v <= 74) { if (!k) c.vol = clamp(c.vol + recall(c, 'V', d), 0, 64) } else if (v <= 84) { if (!k) c.vol = clamp(c.vol - recall(c, 'V', d), 0, 64) } else if (v <= 94) { if (k) c.vol = clamp(c.vol + recall(c, 'V', d), 0, 64) } else if (v <= 104) { if (k) c.vol = clamp(c.vol - recall(c, 'V', d), 0, 64) }
          else if (v <= 114) { const a = recall(c, 'E', (v - 105) * 4); if (k) pitchSlide(c, -a * 4) } else if (v <= 124) { const a = recall(c, 'E', (v - 115) * 4); if (k) pitchSlide(c, a * 4) }
          else if (v >= 193 && v <= 202) { const a = recall(c, m.apart ? 'G' : 'E', PORTA[v - 193]!); if (k) tonePorta(c, a * 4) } else if (v >= 203 && v <= 212) { if (v > 203) c.vibDepth = (v - 203) * 4; vibrato(c, k) }
        }
        const volSlide = () => { c.vol = clamp(c.vol + slide(recall(c, 'D', arg), k, m.fast), 0, 64) }
        switch (fx) {
          case 2: if (!t) { jump = arg; brk = Math.max(0, brk) } break
          case 3: if (!t) { brk = it ? arg : hi * 10 + lo; if (jump < 0) jump = order + 1 } break
          case 4: volSlide(); break
          case 5: case 6: { const a = recall(c, 'E', arg), way = fx === 5 ? -1 : 1; if (a >= 0xf0) { if (!k) pitchSlide(c, way * (a & 15) * 4) } else if (a >= 0xe0) { if (!k) pitchSlide(c, way * (a & 15)) } else if (k) pitchSlide(c, way * a * 4); break }
          case 7: { const a = recall(c, it && !m.apart ? 'E' : 'G', arg); if (k) tonePorta(c, a * 4); break }
          case 8: case 21: if (!t) { const a = it ? arg : recall(c, 'H', arg); if (a >> 4) c.vibSpeed = a >> 4; if (a & 15) c.vibDepth = (a & 15) * (fx === 8 ? 4 : 1) } vibrato(c, k); break
          case 9: { const a = recall(c, 'I', arg), plus = !it || m.old ? 1 : 0, on = Math.max(1, (a >> 4) + plus), off = Math.max(1, (a & 15) + plus); const w = c.mem.In ?? 0; c.quiet = w % (on + off) >= on; c.mem.In = (w + 1) % (on + off); break }
          case 10: { const a = recall(c, 'J', arg), s = [0, a >> 4, a & 15][k % 3]!; if (c.v) c.dPitch = m.linear ? s * 64 : c.v.base * (1 - 2 ** (-s / 12)); break }
          case 11: vibrato(c, k); volSlide(); break
          case 12: if (k) tonePorta(c, (c.mem[it ? (m.apart ? 'G' : 'E') : 'porta'] ?? 0) * 4); volSlide(); break
          case 13: if (!t && arg <= 64) c.volume = arg; break
          case 14: c.volume = clamp(c.volume + slide(recall(c, 'N', arg), k), 0, 64); break
          case 16: c.pan = clamp(c.pan - slide(recall(c, 'P', arg), k), 0, 64); break
          case 17: { const a = recall(c, 'Q', arg), every = Math.max(1, a & 15); const w = (c.mem.Qc ?? 0) + 1; if (w > every && c.v) { c.mem.Qc = 1; c.v.start = c.v.pcm; c.v.offset = 0; c.v.at = 0; c.vol = clamp(Math.floor(RETRIG(c.vol, a >> 4)), 0, 64) } else c.mem.Qc = w; break }
          case 18: { if (!t) { const a = recall(c, 'R', arg); if (a >> 4) c.tremSpeed = a >> 4; if (a & 15) c.tremDepth = a & 15 } c.dVol = wave(c.mem.S4 ?? 0, c.tremPos, !it) * c.tremDepth * 2; if ((it && !m.old) || k) c.tremPos += c.tremSpeed; break }
          case 20: { const a = it ? recall(c, 'T', arg) : arg; if (a >= 32) { if (!t) bpm = a } else if (it && k) bpm = clamp(a >> 4 ? bpm + (a & 15) : bpm - (a & 15), 32, 255); break }
          case 22: if (!t && (it ? arg <= 128 : arg <= 64)) global = it ? arg : arg * 2; break
          case 23: global = clamp(global + slide(recall(c, 'W', arg), k) * (it ? 1 : 2), 0, 128); break
          case 24: if (!t) { c.dPan = 0; if (it) c.pan = (arg * 64) / 255; else if (arg <= 128) c.pan = arg / 2 } break
          case 25: { if (!t) { const a = recall(c, 'Y', arg); if (a >> 4) c.panSpeed = a >> 4; if (a & 15) c.panDepth = a & 15 } c.dPan = wave(c.mem.S5 ?? 0, c.panPos >> 2) * c.panDepth * 2; c.panPos += c.panSpeed; break }
          case 19: switch (hi) {
            case 3: c.mem.S3 = lo; break
            case 4: c.mem.S4 = lo; break
            case 5: c.mem.S5 = lo; break
            case 7: if (!t) { const back = (how: number) => { for (const v of [...slots]) if (v && v.channel === i && !v.front) act(v, how) }; if (lo < 3) back([0, 2, 3][lo]!); else if (lo < 7 && c.v) c.v.nna = lo - 3; else if (lo < 13 && c.v) { const bit = 1 << ((lo - 7) >> 1); c.v.off = lo & 1 ? c.v.off | bit : c.v.off & ~bit } } break
            case 8: if (!t) { c.pan = (lo * 64) / 15; c.dPan = 0 } break
            case 10: if (it) c.mem.Oh = lo; break
            case 11: if (!t) { if (!lo) c.loopRow = row; else if (!c.loopCount) { c.loopCount = lo; patLoop = c.loopRow } else if (--c.loopCount) patLoop = c.loopRow; else c.loopRow = row + 1 } break
            case 12: if (k === Math.max(1, lo) && c.v) drop(c.v); break
          } break
        }
        if (fx === 7 && arg) c.mem.porta = arg
      })
      const sec = 2.5 / bpm, out = Array.from({ length: places }, (): VoiceTick => ({ start: -1, offset: 0, sample: 0, rate: 0, left: 0, right: 0, on: false }))
      for (const v of [...slots]) {
        if (!v) continue
        const c = ch[v.channel]!, { ins, smp } = v
        const e = ins?.vol && !(v.off & 1) ? envelope(ins.vol, v, 0, true) / 64 : 1, pe = ins?.pan && !(v.off & 2) ? envelope(ins.pan, v, 1, false) : 0, fe = ins?.pitch && !(v.off & 4) ? envelope(ins.pitch, v, 2, false) * 32 : 0
        let p = v.base + 0; if (v.front) p = up(p, c.dPitch)
        if (smp.vib.depth) { p = up(p, (wave(smp.vib.type, v.vib / 4) * v.vibDepth) / 256); v.vibDepth = Math.min(smp.vib.depth * 256, v.vibDepth + smp.vib.rate); v.vib += smp.vib.speed }
        v.rate = rateOf(p, smp) * 2 ** (fe / 768)
        const vol = v.front ? clamp(c.vol + c.dVol, 0, 64) : v.vol, volume = v.front ? c.volume : v.volume, place = clamp((v.front ? c.pan : v.pan) + (v.front ? c.dPan : 0), 0, 64), pan = clamp(place + (pe * (32 - Math.abs(place - 32))) / 32, 0, 64) / 64
        const amp = (vol / 64) * (volume / 64) * smp.gain * (ins?.gain ?? 1) * e * (v.fade / 1024) * (global / 128) * (v.front && c.quiet ? 0 : 1)
        out[v.slot] = { start: v.start, offset: v.offset, sample: v.pcm, rate: v.rate, left: (1 - pan) * amp, right: pan * amp, on: true }
        v.start = -1; v.offset = 0; v.loud = amp; v.at += v.rate * sec
        if (v.fading) v.fade = Math.max(0, v.fade - (ins?.fade ?? 0))
        const s = m.pcm[v.pcm]!; if (!v.fade || (s.loop < 0 && v.at >= s.data.length)) drop(v)
      }
      ticks.push({ seconds: sec, voices: out }); seconds += sec
    }
    if (patLoop >= 0) { row = patLoop; continue }
    const was = order; let wrapped = false
    if (jump >= 0) { order = jump; row = Math.max(0, brk) } else row++
    if (row >= (m.patterns.get(m.orders[order]!)?.length ?? 64)) { row = 0; if (jump < 0) order++ }
    if (jump >= 0 || row === 0) ch.forEach((c) => { c.loopRow = 0; c.loopCount = 0 })
    const to = next(order); if (to < 0) { order = next(0); row = 0; wrapped = true } else order = to
    if (end < 0 && (wrapped || order < was || (order === was && jump >= 0 && row === 0))) end = ticks.length
  }
  if (stolen) notes.push(`Up to ${places} voices sound at once; ${stolen} time${stolen > 1 ? 's' : ''} a quiet one had to end early`)
  return { voices: places, samples: m.pcm, ticks, loop, end: end < 0 ? ticks.length : end, notes }
}
