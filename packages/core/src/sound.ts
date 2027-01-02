/** Turns tracker files and WAVs into data for the console's mixer (audio.c). */
import { isSongFile, readSongFile } from './songfile.ts'
import { parseIt, parseS3m, performImpulse } from './impulse.ts'
import { parseModule, perform, type Pcm, type Performance } from './tracker.ts'

export const MIX_RATE = 18157, MUSIC_VOICES = 12
/** Mixer volume at which one sample at full amplitude fills the output. */
const FULL = 64
/** Music peaks here; three sound effects at full volume still fit on top. */
const MUSIC_PEAK = 0.8

export interface WaveFile { rate: number; /** mono */ data: Float32Array }
export function parseWav(b: Uint8Array): WaveFile {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4))
  if (b.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('this is not a WAV file')
  let fmt = 0, ch = 1, rate = 0, bits = 0
  for (let o = 12; o + 8 <= b.length;) {
    const id = tag(o), n = v.getUint32(o + 4, true), d = o + 8
    if (id === 'fmt ') { fmt = v.getUint16(d, true); ch = v.getUint16(d + 2, true); rate = v.getUint32(d + 4, true); bits = v.getUint16(d + 14, true); if (fmt === 0xfffe) fmt = v.getUint16(d + 24, true) }
    if (id === 'data') {
      const unit = bits / 8, size = Math.min(n, b.length - d), frames = Math.floor(size / unit / ch)
      if (!rate || !ch || !((fmt === 1 && [8, 16, 24, 32].includes(bits)) || (fmt === 3 && bits === 32))) throw new Error('this kind of WAV file is not supported; save it as 16-bit PCM')
      const read = fmt === 3 ? (p: number) => v.getFloat32(p, true) : bits === 8 ? (p: number) => (b[p]! - 128) / 128 : bits === 16 ? (p: number) => v.getInt16(p, true) / 32768 : bits === 24 ? (p: number) => (v.getInt16(p + 1, true) * 256 + b[p]!) / 8388608 : (p: number) => v.getInt32(p, true) / 2147483648
      const data = new Float32Array(frames)
      for (let i = 0; i < frames; i++) { let s = 0; for (let c = 0; c < ch; c++) s += read(d + (i * ch + c) * unit); data[i] = s / ch }
      if (!frames) throw new Error('the recording is empty')
      return { rate, data }
    }
    o = d + n + (n & 1)
  }
  throw new Error('the WAV file contains no sound')
}
/** 16-bit mono WAV. */
export function encodeWav(data: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + data.length * 2), v = new DataView(out.buffer), tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i) }
  tag(0, 'RIFF'); v.setUint32(4, out.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, data.length * 2, true)
  data.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(x * 32767))), true))
  return out
}

/** Windowed-sinc resampling, so that high notes do not fold into noise. */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x
  const ratio = to / from, cut = Math.min(1, ratio) * 0.95, half = Math.ceil(12 / cut), out = new Float32Array(Math.max(1, Math.round(x.length * ratio)))
  const STEPS = 256, kernel = new Float32Array((half + 1) * STEPS + 1)
  for (let i = 0; i < kernel.length; i++) { const t = i / STEPS, a = Math.PI * t * cut; kernel[i] = t >= half ? 0 : (i ? Math.sin(a) / a : 1) * cut * (0.5 + 0.5 * Math.cos((Math.PI * t) / half)) }
  for (let i = 0; i < out.length; i++) {
    const c = i / ratio, lo = Math.max(0, Math.ceil(c - half)), hi = Math.min(x.length - 1, Math.floor(c + half))
    let s = 0
    for (let k = lo; k <= hi; k++) s += x[k]! * kernel[Math.round(Math.abs(c - k) * STEPS)]!
    out[i] = s
  }
  return out
}

export interface Sample8 { data: Int8Array; loop: number }
const peakOf = (d: Float32Array) => { let p = 0; for (const v of d) { const a = Math.abs(v); if (a > p) p = a } return p }
/** Uses all eight bits; `gain` is what the volume must make up for. */
function to8(p: Pcm): { sample: Sample8; gain: number } {
  const peak = peakOf(p.data), k = peak ? 127 / peak : 0
  return { sample: { data: Int8Array.from(p.data, (v) => Math.round(v * k)), loop: p.loop }, gain: (peak * 128) / 127 }
}

/** Mixes a performance as the console does, without rounding. For levels and tests. */
export function render(p: Performance, seconds = Infinity): [Float32Array, Float32Array] {
  const total = Math.ceil(Math.min(seconds, p.ticks.reduce((n, t) => n + t.seconds, 0)) * MIX_RATE), L = new Float32Array(total), R = new Float32Array(total)
  const voices = Array.from({ length: p.voices }, () => ({ d: null as Float32Array | null, loop: -1, pos: 0 }))
  let at = 0
  for (const t of p.ticks) {
    const from = Math.round(at), to = Math.min(total, Math.round((at += t.seconds * MIX_RATE)))
    t.voices.forEach((v, i) => {
      const s = voices[i]!
      if (v.start >= 0) { const q = p.samples[v.start]!; s.d = q.data; s.loop = q.loop; s.pos = v.offset }
      if (!v.on) { s.d = null; return }
      if (!s.d) return
      const d = s.d, step = v.rate / MIX_RATE; let pos = s.pos
      for (let k = from; k < to; k++) {
        if (pos >= d.length) { if (s.loop < 0) { s.d = null; break } pos = s.loop + ((pos - s.loop) % (d.length - s.loop)) }
        const x = d[pos | 0]!; L[k]! += x * v.left; R[k]! += x * v.right; pos += step
      }
      s.pos = pos
    })
    if (from >= total) break
  }
  return [L, R]
}

export interface Song { samples: Sample8[]; stream: Uint8Array; seconds: number; voices: number; loops: boolean; notes: string[]; kind: string }
const START = 1, OFFSET = 2, STEP = 4, VOL = 8, STOP = 16

function encodeSong(p: Performance, volume: number, kind: string): Song {
  const notes = [...p.notes], usedVoices = [...Array(p.voices).keys()].filter((i) => p.ticks.some((t) => t.voices[i]!.on && t.voices[i]!.left + t.voices[i]!.right > 0))
  if (usedVoices.length > MUSIC_VOICES) throw new Error(`the song uses ${usedVoices.length} channels; the console can mix ${MUSIC_VOICES}. Merge or remove channels in your tracker`)
  const usedSamples = [...new Set(p.ticks.flatMap((t) => usedVoices.map((i) => t.voices[i]!.start).filter((s) => s >= 0)))].sort((a, b) => a - b)
  if (usedSamples.length > 256) throw new Error(`the song uses ${usedSamples.length} samples; the limit is 256`)
  const small = new Map(usedSamples.map((s, i) => [s, { i, ...to8(p.samples[s]!) }]))
  const [l, r] = render(p), peak = Math.max(peakOf(l), peakOf(r)), gain = peak ? (MUSIC_PEAK / peak) * (volume / 100) * FULL : 0
  const out: number[] = [], w16 = (v: number) => out.push(v & 255, (v >> 8) & 255), w32 = (v: number) => { w16(v & 0xffff); w16(v >>> 16) }
  const last = usedVoices.map(() => ({ on: false, step: -1, l: -1, r: -1, gain: 1 }))
  let tempo = 0, loopAt = -1, fast = false, quiet = 0
  p.ticks.forEach((t, n) => {
    if (n === p.loop) { loopAt = out.length; tempo = 0; last.forEach((s) => { s.step = s.l = s.r = -1; s.on = true }) }
    const at = out.length, len = Math.round(t.seconds * MIX_RATE * 32)
    let mask = 0
    w16(0)
    if (len !== tempo) { mask |= 0x4000; w16(len); tempo = len }
    usedVoices.forEach((vi, i) => {
      const v = t.voices[vi]!, s = last[i]!, head = out.length
      let f = 0
      out.push(0)
      if (!v.on) { if (s.on) { f = STOP; s.on = false } }
      else {
        if (v.start >= 0) { const q = small.get(v.start)!; f |= START; out.push(q.i); s.gain = q.gain; if (v.offset) { f |= OFFSET; w32(v.offset) } }
        let step = Math.max(1, Math.round((v.rate / MIX_RATE) * 4096)); if (step > 0xffff) { step = 0xffff; fast = true }
        const vol = (x: number) => { const q = x * s.gain * gain; if (q > 255) quiet = Math.max(quiet, q); return Math.min(255, Math.round(q)) }, a = vol(v.left), b = vol(v.right)
        if (step !== s.step) { f |= STEP; w16(step); s.step = step }
        if (a !== s.l || b !== s.r) { f |= VOL; out.push(a, b); s.l = a; s.r = b }
        s.on = true
      }
      if (f) { out[head] = f; mask |= 1 << i } else out.length = head
    })
    out[at] = mask & 255; out[at + 1] = mask >> 8
  })
  w16(0x8000); w32(loopAt < 0 ? 0xffffffff : loopAt)
  if (fast) notes.push('Some notes are higher than the console can play and sound too low')
  if (quiet) notes.push('Some quiet samples cannot be made as loud as in the original')
  return { samples: [...small.values()].map((s) => s.sample), stream: Uint8Array.from(out), seconds: p.ticks.reduce((n, t) => n + t.seconds, 0), voices: usedVoices.length, loops: loopAt >= 0, notes, kind }
}

/** `loop`: start over at the end. Tracker songs continue where the file says. */
export function convertMusic(file: Uint8Array, loop: boolean, volume: number): Song {
  if (String.fromCharCode(...file.subarray(0, 4)) === 'RIFF') {
    const w = parseWav(file), data = resample(w.data, w.rate, MIX_RATE), seconds = data.length / MIX_RATE
    const q = to8({ data, loop: loop ? 0 : -1 }), vol = Math.round(MUSIC_PEAK * FULL * (volume / 100))
    // One tick starts the recording; then either idle for ever or end when it is over.
    const len = 0xffff, s = [1, 0x40, len & 255, len >> 8, START | STEP | VOL, 0, 0, 0x10, vol, vol]
    const idle = s.length, n = loop ? 1 : Math.ceil((data.length * 32) / len)
    for (let i = 0; i < n; i++) s.push(0, 0)
    s.push(0, 0x80, ...(loop ? [idle, 0, 0, 0] : [255, 255, 255, 255]))
    return { samples: [q.sample], stream: Uint8Array.from(s), seconds, voices: 1, loops: loop, notes: [], kind: 'Recording' }
  }
  if (isSongFile(file)) {
    const p = readSongFile(file)
    if (!p.ticks.length) throw new Error('the song is empty')
    // A song that ends starts over from the top when asked to.
    return encodeSong(loop ? { ...p, loop: Math.max(0, p.loop) } : { ...p, loop: -1 }, volume, 'Reverie')
  }
  const tag = String.fromCharCode(...file.subarray(0, 4)), s3m = String.fromCharCode(...file.subarray(44, 48)) === 'SCRM'
  if (tag === 'IMPM' || s3m) {
    let p: Performance
    try { p = performImpulse((s3m ? parseS3m : parseIt)(file), MUSIC_VOICES) } catch (e) { throw e instanceof RangeError || e instanceof TypeError ? new Error('the file is cut off or damaged') : e }
    if (!p.ticks.some((t) => t.voices.some((v) => v.on))) throw new Error('the song is empty')
    return encodeSong(loop ? p : { ...p, ...once(p) }, volume, s3m ? 'S3M' : 'IT')
  }
  const m = parseModule(file), p = perform(m)
  if (!p.ticks.length) throw new Error('the song is empty')
  return encodeSong(loop ? p : { ...p, ...once(p) }, volume, m.kind.toUpperCase())
}
/** The part up to the point where a song starts over. */
function once(p: Performance): Partial<Performance> {
  return { loop: -1, ticks: p.ticks.slice(0, p.end) }
}

export interface Effect { sample: Sample8; seconds: number }
export function convertSound(file: Uint8Array): Effect {
  const w = parseWav(file), data = w.rate > MIX_RATE ? resample(w.data, w.rate, MIX_RATE) : w.data
  return { sample: to8({ data, loop: -1 }).sample, seconds: w.data.length / w.rate }
}
/** A sound that goes on and on. In the last `blend` milliseconds its end goes over into its beginning. */
export function convertBackground(file: Uint8Array, blend = 0): Effect {
  const w = parseWav(file), rate = Math.min(w.rate, MIX_RATE), all = w.rate > MIX_RATE ? resample(w.data, w.rate, MIX_RATE) : w.data
  const k = Math.min(Math.round((blend / 1000) * rate), all.length >> 1), n = all.length - k, data = all.slice(0, n)
  for (let i = 0; i < k; i++) data[i] = all[i]! * Math.sqrt(i / k) + all[n + i]! * Math.sqrt(1 - i / k) // noise keeps its loudness
  return { sample: to8({ data, loop: 0 }).sample, seconds: n / rate }
}
/** Playback step of a sound effect relative to the mixing rate, 4096 = same. */
export const soundStep = (file: Uint8Array) => Math.max(1, Math.round((Math.min(MIX_RATE, parseWav(file).rate) / MIX_RATE) * 4096))
