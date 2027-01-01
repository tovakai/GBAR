/** Reads MOD and XM files and plays them on paper: the result lists, per tick,
 *  what every voice does. The console then needs no knowledge of effects. */

export interface Pcm { /** -1..1 */ data: Float32Array; /** loops from here to the end; -1 = plays once */ loop: number }
/** State of a voice after a tick. Volumes are linear, 1 = full sample amplitude. */
export interface VoiceTick { /** sample started in this tick, or -1 */ start: number; offset: number; sample: number; /** Hz at which samples advance */ rate: number; left: number; right: number; on: boolean }
export interface Performance { voices: number; samples: Pcm[]; ticks: { seconds: number; voices: VoiceTick[] }[]; /** tick to continue at after the last one, or -1 */ loop: number; /** ticks until the song first starts over */ end: number; notes: string[] }

interface Cell { note: number; ins: number; vol: number; fx: number; arg: number }
interface Envelope { points: [number, number][]; sustain: number; loopStart: number; loopEnd: number }
interface Sample { pcm: number; volume: number; panning: number; relative: number; fine: number }
interface Instrument { samples: Sample[]; map: number[]; vol: Envelope | null; pan: Envelope | null; fade: number; vib: { type: number; sweep: number; depth: number; rate: number } }
interface Module { kind: 'mod' | 'xm'; channels: number; orders: number[]; restart: number; patterns: Cell[][][]; instruments: Instrument[]; pcm: Pcm[]; linear: boolean; speed: number; bpm: number; pans: number[]; notes: string[] }

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))
const OFF = 97

/** Cuts at the loop end, unfolds back-and-forth loops and makes short loops long
 *  enough that the mixer rarely has to wrap. */
function looped(data: Float32Array, start: number, length: number, pingpong: boolean): Pcm {
  const end = Math.min(data.length, start + length)
  if (length < 2 || start >= end - 1) return { data, loop: -1 }
  const body = data.subarray(start, end), unit = pingpong ? Float32Array.from([...body, ...body.slice().reverse()]) : body
  const times = Math.max(1, Math.ceil(1024 / unit.length)), out = new Float32Array(start + unit.length * times)
  out.set(data.subarray(0, start))
  for (let i = 0; i < times; i++) out.set(unit, start + i * unit.length)
  return { data: out, loop: start }
}

function parseMod(b: Uint8Array): Module {
  const tag = text(b, 1080, 4)
  const channels = ['M.K.', 'M!K!', 'FLT4', 'M&K!'].includes(tag) ? 4 : /^\dCHN$/.test(tag) ? Number(tag[0]) : /^\d\dCH$/.test(tag) ? Number(tag.slice(0, 2)) : 0
  const be = (o: number) => (b[o]! << 8) | b[o + 1]!
  const length = b[950]!, orders = [...b.subarray(952, 952 + length)], count = Math.max(...b.subarray(952, 1080)) + 1
  const patterns: Cell[][][] = []
  let at = 1084
  if (at + count * 64 * channels * 4 > b.length) throw new Error('the file is cut off')
  for (let p = 0; p < count; p++) patterns.push(Array.from({ length: 64 }, () => Array.from({ length: channels }, () => {
    const [a, c, d, e] = b.subarray(at, (at += 4)) as unknown as [number, number, number, number], period = ((a & 15) << 8) | c
    return { note: period ? 49 + 12 * Math.log2(428 / period) : 0, ins: (a & 0xf0) | (d >> 4), vol: 0, fx: d & 15, arg: e }
  })))
  const pcm: Pcm[] = [], instruments: Instrument[] = []
  for (let i = 0; i < 31; i++) {
    const h = 20 + i * 30, n = be(h + 22) * 2, raw = b.subarray(at, at + n), start = be(h + 26) * 2, len = be(h + 28) * 2
    at += n
    const data = Float32Array.from(raw, (v) => ((v << 24) >> 24) / 128), fine = b[h + 24]! & 15
    pcm.push(looped(data, start, len > 2 ? len : 0, false))
    instruments.push({ samples: [{ pcm: i, volume: Math.min(64, b[h + 25]!), panning: 128, relative: 0, fine: (fine > 7 ? fine - 16 : fine) * 16 }], map: Array(96).fill(0), vol: null, pan: null, fade: 0, vib: { type: 0, sweep: 0, depth: 0, rate: 0 } })
  }
  const restart = b[951]! < length ? b[951]! : 0
  // The Amiga plays voices hard left and right, which is tiring in headphones.
  return { kind: 'mod', channels, orders, restart, patterns, instruments, pcm, linear: false, speed: 6, bpm: 125, pans: Array.from({ length: channels }, (_, i) => ([0, 3].includes(i & 3) ? 64 : 192)), notes: [] }
}

function parseXm(b: Uint8Array): Module {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), u16 = (o: number) => v.getUint16(o, true), u32 = (o: number) => v.getUint32(o, true)
  if (u16(58) < 0x104) throw new Error('this old XM version is not supported; save it again with a current tracker')
  const size = u32(60), length = u16(64), channels = u16(68), nPat = u16(70), nIns = u16(72)
  const orders = [...b.subarray(80, 80 + length)], patterns: Cell[][][] = [], pcm: Pcm[] = [], instruments: Instrument[] = []
  let at = 60 + size
  for (let p = 0; p < nPat; p++) {
    const head = u32(at), rows = u16(at + 5), packed = u16(at + 7)
    let o = at + head
    const empty = !packed
    patterns.push(Array.from({ length: rows }, () => Array.from({ length: channels }, () => {
      const c: Cell = { note: 0, ins: 0, vol: 0, fx: 0, arg: 0 }
      if (empty) return c
      const f = b[o]!, m = f & 0x80 ? (o++, f) : 31
      if (m & 1) c.note = b[o++]!
      if (m & 2) c.ins = b[o++]!
      if (m & 4) c.vol = b[o++]!
      if (m & 8) c.fx = b[o++]!
      if (m & 16) c.arg = b[o++]!
      return c
    })))
    at += head + packed
  }
  for (let i = 0; i < nIns; i++) {
    const head = u32(at), n = u16(at + 27)
    const ins: Instrument = { samples: [], map: Array(96).fill(0), vol: null, pan: null, fade: 0, vib: { type: 0, sweep: 0, depth: 0, rate: 0 } }
    if (n) {
      const hs = u32(at + 29), flags = [b[at + 233]!, b[at + 234]!]
      ins.map = [...b.subarray(at + 33, at + 129)]
      const env = (o: number, count: number, s: number, f: number): Envelope | null => f & 1 && count ? { points: Array.from({ length: Math.min(12, count) }, (_, k) => [u16(o + k * 4), u16(o + k * 4 + 2)]), sustain: f & 2 ? b[s]! : -1, loopStart: f & 4 ? b[s + 1]! : -1, loopEnd: f & 4 ? b[s + 2]! : -1 } : null
      ins.vol = env(at + 129, b[at + 225]!, at + 227, flags[0]!); ins.pan = env(at + 177, b[at + 226]!, at + 230, flags[1]!)
      ins.vib = { type: b[at + 235]!, sweep: b[at + 236]!, depth: b[at + 237]!, rate: b[at + 238]! }; ins.fade = u16(at + 239)
      let h = at + head, d = h + n * hs
      for (let k = 0; k < n; k++, h += hs) {
        const len = u32(h), type = b[h + 14]!, wide = type & 16, unit = wide ? 2 : 1, data = new Float32Array(Math.floor(len / unit))
        let acc = 0
        for (let j = 0; j < data.length; j++) { if (wide) { acc = ((acc + u16(d + j * 2)) << 16) >> 16; data[j] = acc / 32768 } else { acc = ((acc + b[d + j]!) << 24) >> 24; data[j] = acc / 128 } }
        d += len
        const loop = type & 3
        ins.samples.push({ pcm: pcm.length, volume: Math.min(64, b[h + 12]!), fine: v.getInt8(h + 13), panning: b[h + 15]!, relative: v.getInt8(h + 16) })
        pcm.push(looped(data, Math.floor(u32(h + 4) / unit), loop ? Math.floor(u32(h + 8) / unit) : 0, loop === 2))
      }
      at = d
    } else at += head
    instruments.push(ins)
  }
  return { kind: 'xm', channels, orders, restart: u16(66) < length ? u16(66) : 0, patterns, instruments, pcm, linear: !!(u16(74) & 1), speed: u16(76) || 6, bpm: u16(78) || 125, pans: Array(channels).fill(128), notes: [] }
}

export function parseModule(b: Uint8Array): Module {
  if (text(b, 0, 17) === 'Extended Module: ') return parseXm(b)
  if (b.length > 1084 && /^(M\.K\.|M!K!|M&K!|FLT4|\dCHN|\d\dCH)$/.test(text(b, 1080, 4))) return parseMod(b)
  if (text(b, 0, 4) === 'IMPM' || text(b, 44, 4) === 'SCRM') throw new Error('IT and S3M files are not supported yet. Open the song in a tracker such as OpenMPT and save it as XM')
  throw new Error('this is not a MOD, XM, WAV or song file')
}

interface Chan {
  ins: Instrument | null; smp: Sample | null; on: boolean; period: number; target: number; vol: number; pan: number; key: boolean; fade: number
  volPos: number; panPos: number; vibPos: number; vibSpeed: number; vibDepth: number; tremPos: number; tremSpeed: number; tremDepth: number; autoPos: number; autoAmp: number
  mem: Record<string, number>; loopRow: number; loopCount: number; note: number
  dPeriod: number; dVol: number; held: number; start: number; offset: number
}
const wave = (type: number, pos: number): number => { const p = pos & 63; switch (type & 3) { case 1: return 1 - ((p + 32) & 63) / 31.5; case 2: return p < 32 ? 1 : -1; default: return Math.sin((p / 32) * Math.PI) } }

export function perform(m: Module, maxSeconds = 1200): Performance {
  const ticks: Performance['ticks'] = [], seen = new Map<string, number>(), visits = new Map<string, number>()
  const ch: Chan[] = Array.from({ length: m.channels }, (_, i) => ({ ins: null, smp: null, on: false, period: 0, target: 0, vol: 0, pan: m.pans[i]!, key: false, fade: 1, volPos: 0, panPos: 0, vibPos: 0, vibSpeed: 0, vibDepth: 0, tremPos: 0, tremSpeed: 0, tremDepth: 0, autoPos: 0, autoAmp: 0, mem: {}, loopRow: 0, loopCount: 0, note: 0, dPeriod: 0, dVol: 0, held: 0, start: -1, offset: 0 }))
  let speed = m.speed, bpm = m.bpm, global = 64, order = 0, row = 0, loop = -1, seconds = 0, end = -1
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
  const periodOf = (note: number, s: Sample) => { const n = note - 1 + s.relative; return m.linear ? 7680 - n * 64 - s.fine / 2 : 1712 * 2 ** ((48 - n - s.fine / 128) / 12) }
  const rateOf = (p: number) => (m.linear ? 8363 * 2 ** ((4608 - p) / 768) : ((m.kind === 'mod' ? 8287 : 8363) * 1712) / Math.max(1, p))
  const recall = (c: Chan, k: string, v: number) => { if (v) c.mem[k] = v; return c.mem[k] ?? 0 }
  const slide = (x: number) => (x >> 4 ? x >> 4 : -(x & 15))
  const envAt = (e: Envelope, pos: number) => { const p = e.points; let i = 0; while (i < p.length - 1 && p[i + 1]![0] <= pos) i++; const a = p[i]!, b = p[i + 1]; return b && b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (pos - a[0])) / (b[0] - a[0]) : a[1] }
  const envStep = (e: Envelope, pos: number, key: boolean) => { if (key && e.sustain >= 0 && pos === e.points[e.sustain]?.[0]) return pos; const end = e.points[e.loopEnd]?.[0]; let n = pos + 1; if (end !== undefined && e.loopStart >= 0 && n >= end) n = e.points[e.loopStart]![0]; return Math.min(n, e.points.at(-1)![0]) }

  const fresh = (c: Chan) => { if (!c.smp) return; c.vol = c.smp.volume; if (m.kind === 'xm') c.pan = c.smp.panning; c.key = true; c.fade = 1; c.volPos = c.panPos = 0; c.autoPos = 0; c.autoAmp = c.ins!.vib.sweep ? 0 : 1 }
  const release = (c: Chan) => { c.key = false; if (!c.ins?.vol) c.vol = 0 }
  const strike = (c: Chan, x: Cell) => {
    if (x.note === OFF) { if (x.ins && c.smp) { fresh(c) } release(c); return }
    const porta = x.fx === 3 || x.fx === 5 || x.vol >> 4 === 15
    if (x.ins) c.ins = m.instruments[x.ins - 1] ?? null
    if (x.note && c.ins) { const s = c.ins.samples[c.ins.map[Math.min(95, Math.round(x.note) - 1)] ?? 0]; if (!(porta && c.on)) c.smp = s ?? null; if (!s) c.on = false }
    if (x.note && c.smp) {
      const p = periodOf(x.note, c.smp)
      if (porta && c.on) c.target = p
      else { c.period = c.target = p; c.note = x.note; c.on = true; c.start = c.smp.pcm; c.offset = x.fx === 9 ? recall(c, '9', x.arg) * 256 : 0; c.vibPos = c.tremPos = c.mem.Rc = 0; if (!x.ins) { c.key = true; c.fade = 1; c.volPos = c.panPos = 0 } }
    }
    if (x.ins) { if (!c.ins) { c.on = false; c.smp = null } else { c.smp ??= c.ins.samples[0] ?? null; fresh(c) } }
  }
  const tonePorta = (c: Chan, v: number) => { const d = v * 4; if (c.period < c.target) c.period = Math.min(c.target, c.period + d); else c.period = Math.max(c.target, c.period - d) }
  const vibrato = (c: Chan, move = true) => { c.dPeriod = wave(c.mem.E4 ?? 0, c.vibPos) * c.vibDepth * 8; if (move) c.vibPos += c.vibSpeed }

  for (;;) {
    // A row that starts in exactly the state it once had closes the circle.
    const place = `${order}.${row}`, n = (visits.get(place) ?? 0) + 1
    const state = JSON.stringify([place, speed, bpm, global, ch.map((c) => (c.on ? { ...c, start: 0, offset: 0, ins: m.instruments.indexOf(c.ins!), vibPos: c.vibPos & 63, tremPos: c.tremPos & 63, autoPos: c.autoPos & 255 } : [c.mem, c.loopRow, c.loopCount, c.pan]))])
    const before = seen.get(state)
    if (before !== undefined) { loop = before; break }
    if (n > 6 * 64) { loop = ticks.length ? 0 : -1; break }
    if (seconds > maxSeconds) { m.notes.push(`Only the first ${Math.round(maxSeconds / 60)} minutes are used`); loop = 0; break }
    seen.set(state, ticks.length); visits.set(place, n)

    const pattern = m.patterns[m.orders[order]!], cells = pattern?.[row]
    let jump = -1, brk = -1, delay = 0, patLoop = -1
    for (const x of cells ?? []) if (x.fx === 15 && x.arg && x.arg < 32) speed = x.arg
    const last = speed
    let length = last
    for (let t = 0; t < length; t++) {
      const k = t % last
      ch.forEach((c, i) => {
        const x = cells?.[i]; c.dPeriod = 0; c.dVol = 0; c.start = -1; c.offset = 0
        if (!x) return
        // FastTracker leaves a voice that tremor switched off silent until its volume is set again.
        if (x.fx !== 29 && c.mem.Ton === 0) { if (x.note || x.ins || x.vol || [5, 6, 10, 12].includes(x.fx)) delete c.mem.Ton; else c.dVol = -64 }
        const { fx, arg } = x, hi = arg >> 4, lo = arg & 15, late = fx === 14 && hi === 13 ? lo : 0
        if (t === late && (t > 0 || !late)) {
          if (x.note || x.ins) strike(c, x)
          const v = x.vol
          if (v >= 0x10 && v <= 0x50) c.vol = v - 0x10
          if (v >> 4 === 12) c.pan = (v & 15) * 17
          if (v >> 4 === 15 && v & 15) c.mem['3'] = (v & 15) * 16
          if (v >> 4 === 10) c.vibSpeed = v & 15 || c.vibSpeed
          if (v >> 4 === 8) c.vol = clamp(c.vol - (v & 15), 0, 64)
          if (v >> 4 === 9) c.vol = clamp(c.vol + (v & 15), 0, 64)
        }
        if (k > 0) { // volume column slides
          const v = x.vol, a = v & 15
          switch (v >> 4) { case 6: c.vol = clamp(c.vol - a, 0, 64); break; case 7: c.vol = clamp(c.vol + a, 0, 64); break; case 11: if (a) c.vibDepth = a; vibrato(c); break; case 13: c.pan = clamp(c.pan - a, 0, 255); break; case 14: c.pan = clamp(c.pan + a, 0, 255); break; case 15: tonePorta(c, c.mem['3'] ?? 0); break }
        }
        if (k === 0) switch (fx) {
          case 1: recall(c, '1', arg); break
          case 2: recall(c, '2', arg); break
          case 3: recall(c, '3', arg); break
          case 4: if (hi) c.vibSpeed = hi; if (lo) c.vibDepth = lo; break
          case 7: if (hi) c.tremSpeed = hi; if (lo) c.tremDepth = lo; break
          case 8: c.pan = arg; break
          case 11: if (t === 0) { jump = arg; brk = Math.max(brk, 0) } break
          case 12: if (t === 0) c.vol = Math.min(64, arg); break
          case 13: if (t === 0) { brk = hi * 10 + lo; if (jump < 0) jump = order + 1 } break
          case 15: if (t === 0) { if (arg >= 32) bpm = arg } break
          case 16: global = Math.min(64, arg); break
          case 20: break
          case 21: c.volPos = c.panPos = arg; break
          case 27: recall(c, 'R', lo); if (hi) c.mem.Rv = hi; break
          case 33: if (hi === 1) c.period -= recall(c, 'X1', lo); if (hi === 2) c.period += recall(c, 'X2', lo); break
          case 14: if (t === 0) switch (hi) {
            case 1: c.period -= recall(c, 'E1', lo) * 4; break
            case 2: c.period += recall(c, 'E2', lo) * 4; break
            case 4: c.mem.E4 = lo; break
            case 5: if (c.smp && x.note && x.note < OFF) c.period = periodOf(x.note, { ...c.smp, fine: (lo - 8) * 16 }); break
            case 6: if (!lo) c.loopRow = row; else if (c.loopCount === 0) { c.loopCount = lo; patLoop = c.loopRow } else if (--c.loopCount) patLoop = c.loopRow; break
            case 7: c.mem.E7 = lo; break
            case 8: c.pan = lo * 17; break
            case 10: c.vol = clamp(c.vol + recall(c, 'EA', lo), 0, 64); break
            case 11: c.vol = clamp(c.vol - recall(c, 'EB', lo), 0, 64); break
            case 14: delay = Math.max(delay, lo); break
          }
        }
        switch (fx) {
          case 0: if (arg && c.period) { const semi = [0, hi, lo][m.kind === 'xm' ? (k ? (last - k) % 3 : 0) : k % 3]!; /* FastTracker counts down */ c.dPeriod = m.linear ? -semi * 64 : c.period * (2 ** (-semi / 12) - 1) } break
          case 1: if (k) c.period -= (c.mem['1'] ?? 0) * 4; break
          case 2: if (k) c.period += (c.mem['2'] ?? 0) * 4; break
          case 3: if (k) tonePorta(c, c.mem['3'] ?? 0); break
          case 5: if (k) { tonePorta(c, c.mem['3'] ?? 0); c.vol = clamp(c.vol + slide(m.kind === 'xm' ? recall(c, 'A', arg) : arg), 0, 64) } break
          case 4: vibrato(c, k > 0); break
          case 6: vibrato(c, k > 0); if (k) c.vol = clamp(c.vol + slide(m.kind === 'xm' ? recall(c, 'A', arg) : arg), 0, 64); break
          case 7: if (k) { c.held = wave(c.mem.E7 ?? 0, c.tremPos) * c.tremDepth * 4; c.tremPos += c.tremSpeed } c.dVol = m.kind === 'xm' || k ? c.held : 0; break
          case 10: if (k) c.vol = clamp(c.vol + slide(m.kind === 'xm' ? recall(c, 'A', arg) : arg), 0, 64); break
          case 14: if (hi === 9 && lo && (t || (m.kind === 'mod' && !x.note)) && t % lo === 0 && c.smp) c.start = c.smp.pcm; if (hi === 12 && k === lo) c.vol = 0; break
          case 17: { const g = recall(c, 'H', arg); if (k) global = clamp(global + slide(g), 0, 64); break }
          case 20: if (k === arg) release(c); break
          case 25: { const g = recall(c, 'P', arg); if (k) c.pan = clamp(c.pan + slide(g), 0, 255); break }
          case 27: { const every = c.mem.R ?? 0; c.mem.Rc = (c.mem.Rc ?? 0) + 1; if (every && c.mem.Rc >= every && c.smp) { c.mem.Rc = 0; c.start = c.smp.pcm; const q = c.mem.Rv ?? 0; c.vol = clamp([c.vol, c.vol - 1, c.vol - 2, c.vol - 4, c.vol - 8, c.vol - 16, (c.vol * 2) / 3, c.vol / 2, c.vol, c.vol + 1, c.vol + 2, c.vol + 4, c.vol + 8, c.vol + 16, c.vol * 1.5, c.vol * 2][q]!, 0, 64) } break }
          case 29: { const g = recall(c, 'T', arg); if (k) { c.mem.Tn = (c.mem.Tn ?? 0) - 1; if (c.mem.Tn < 0) { c.mem.Ton = c.mem.Ton ? 0 : 1; c.mem.Tn = c.mem.Ton ? g >> 4 : g & 15 } } if (k || c.mem.Ton !== undefined) c.dVol = c.mem.Ton ? 0 : -64; break }
        }
        c.period = clamp(c.period, 1, 32000)
      })
      if (t === 0 && delay) length = last * (delay + 1)
      const out = ch.map((c): VoiceTick => {
        if (!c.on || !c.smp || !c.ins) return { start: -1, offset: 0, sample: 0, rate: 0, left: 0, right: 0, on: false }
        const { ins } = c, e = ins.vol ? envAt(ins.vol, c.volPos) / 64 : 1, pe = ins.pan ? envAt(ins.pan, c.panPos) - 32 : 0
        let p = c.period + c.dPeriod
        if (ins.vib.depth) { p += wave([0, 2, 1, 1][ins.vib.type & 3]!, c.autoPos >> 2) * ins.vib.depth * c.autoAmp; c.autoPos += ins.vib.rate; if (ins.vib.sweep) c.autoAmp = Math.min(1, c.autoAmp + 1 / ins.vib.sweep) }
        const amp = (clamp(c.vol + c.dVol, 0, 64) / 64) * e * c.fade * (global / 64), pan = clamp(c.pan + ((128 - Math.abs(c.pan - 128)) * pe) / 32, 0, 255) / 255
        const [left, right] = m.kind === 'xm' ? [Math.sqrt(1 - pan) * amp, Math.sqrt(pan) * amp] : [(1 - pan) * amp, pan * amp]
        const v: VoiceTick = { start: c.start, offset: c.offset, sample: c.smp.pcm, rate: rateOf(p), left, right, on: true }
        if (ins.vol) c.volPos = envStep(ins.vol, c.volPos, c.key)
        if (ins.pan) c.panPos = envStep(ins.pan, c.panPos, c.key)
        if (!c.key) { c.fade = Math.max(0, c.fade - ins.fade / 32768); if (!c.fade) c.on = false }
        return v
      })
      ticks.push({ seconds: 2.5 / bpm, voices: out }); seconds += 2.5 / bpm
    }
    if (patLoop >= 0) { row = patLoop; continue }
    const was = order; let wrapped = false
    if (jump >= 0) { order = jump; row = Math.max(0, brk) } else row++
    if (row >= (m.patterns[m.orders[order]!]?.length ?? 64)) { row = 0; if (jump < 0) order++ }
    if (jump >= 0 || row === 0) ch.forEach((c) => { c.loopRow = 0; c.loopCount = 0 })
    if (order >= m.orders.length) { order = m.restart; wrapped = true }
    if (end < 0 && (wrapped || order < was || (order === was && jump >= 0 && row === 0))) end = ticks.length
  }
  return { voices: m.channels, samples: m.pcm, ticks, loop, end: end < 0 ? ticks.length : end, notes: m.notes }
}
