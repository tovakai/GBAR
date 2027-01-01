/** The demo's music and sounds, synthesised here. Original work, MIT like the rest. */
import { encodeWav } from '../packages/core/src/sound.ts'
import { writeXm, type Note, type Tune, type Voice } from './tracker.ts'

const wave = (n: number, f: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i)), TAU = Math.PI * 2
const noise = (() => { let s = 7; return () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x3fffffff - 1 } })()
const PIANO: Voice = { name: 'felt piano', volume: 52, env: [[0, 64], [6, 44], [40, 18], [120, 0]], fade: 300, data: wave(512, (i) => { const t = (i / 64) * TAU; return 0.6 * Math.sin(t) + 0.22 * Math.sin(2 * t) + 0.1 * Math.sin(3 * t) + 0.04 * Math.sin(5 * t) }), loop: [0, 512], pan: 110 }
const PAD: Voice = { name: 'pad', volume: 24, env: [[0, 0], [40, 64], [180, 50], [200, 50]], sustain: 2, fade: 260, vib: [0, 60, 6, 6], data: wave(1024, (i) => { const t = (i / 128) * TAU; return 0.4 * Math.sin(t) + 0.3 * Math.sin(2 * t + 1) + 0.18 * Math.sin(1.5 * t) }), loop: [0, 1024], pan: 150 }
const BASS: Voice = { name: 'bass', volume: 56, env: [[0, 50], [4, 64], [60, 30], [110, 0]], fade: 500, data: wave(256, (i) => { const t = (i / 128) * TAU; return 0.8 * Math.sin(t) + 0.15 * Math.sin(2 * t) }), loop: [0, 256] }
const TICK: Voice = { name: 'clock', volume: 26, data: wave(900, (i) => (noise() * 0.4 + Math.sin(i / 3.1) * 0.6) * Math.exp(-i / 70)), pan: 70 }
const RAIL: Voice = { name: 'rail', volume: 40, data: wave(5000, (i) => (Math.sin(i / 5.2) * 0.5 + Math.sin(i / 3.37) * 0.3 + Math.sin(i / 2.19) * 0.2) * Math.exp(-i / 1300)), pan: 190 }

// Notes by name: C4 is 49.
const n = (s: string) => { const m = /^([A-G])(#?)(\d)$/.exec(s)!; return 1 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]!]! + (m[2] ? 1 : 0) + Number(m[3]) * 12 }
type Part = Record<number, string>
/** Channels: melody, echo, pad ×2, bass, clock. */
function pattern(melody: Part, chord: [string, string, string], chord2: [string, string, string], clock: 'both' | 'none' | 'backwards' = 'both'): (Note | undefined)[][] {
  return Array.from({ length: 64 }, (_, r) => {
    const c: (Note | undefined)[] = [], half = r < 32 ? chord : chord2
    if (melody[r]) c[0] = { note: n(melody[r]!), ins: 1 }
    if (melody[r - 6]) c[1] = { note: n(melody[r - 6]!), ins: 1, vol: 0x10 + 14 }
    if (r % 32 === 0) { c[2] = { note: n(half[1]), ins: 2 }; c[3] = { note: n(half[2]), ins: 2 }; c[4] = { note: n(half[0]), ins: 3 } }
    if (r % 32 === 20) c[4] = { note: n(half[0]) + 12, ins: 3, vol: 0x10 + 26 }
    if (clock !== 'none' && r % 8 === 0) c[5] = { note: r % 16 ? 46 : 49, ins: 4, ...(clock === 'backwards' && r % 16 === 0 ? { fx: 14, arg: 0x92 } : {}) }
    return c
  })
}
const tune = (name: string, bpm: number, voices: Voice[], patterns: (Note | undefined)[][][], orders: number[], restart = 0): Tune => ({ name, channels: 6, speed: 6, bpm, orders, restart, patterns, voices })
const ALL = [PIANO, PAD, BASS, TICK]
export const MUSIC: Record<string, { name: string; data: Uint8Array }> = {
  night: { name: 'Five past three', data: writeXm(tune('Five past three', 84, ALL, [
    pattern({}, ['A2', 'C4', 'E4'], ['F2', 'A3', 'C4']),
    pattern({ 0: 'E5', 8: 'C5', 14: 'B4', 16: 'A4', 32: 'C5', 40: 'A4', 46: 'G4', 48: 'F4' }, ['A2', 'C4', 'E4'], ['F2', 'A3', 'C4']),
    pattern({ 0: 'D5', 8: 'B4', 14: 'A4', 16: 'G4', 32: 'E4', 44: 'G#4', 48: 'B4' }, ['G2', 'B3', 'D4'], ['E2', 'G#3', 'B3']),
    pattern({ 0: 'A4', 12: 'E5', 24: 'D5', 32: 'C5', 48: 'A4' }, ['A2', 'C4', 'E4'], ['D2', 'F3', 'A3']),
  ], [0, 1, 2, 1, 3], 1)) },
  stop: { name: 'Line zero', data: writeXm(tune('Line zero', 72, [PIANO, PAD, BASS, RAIL], [
    pattern({ 4: 'E5', 20: 'B4', 36: 'D5', 52: 'A4' }, ['E2', 'G3', 'B3'], ['C2', 'G3', 'E4'], 'none').map((r, i) => (i === 0 || i === 38 ? Object.assign([...r], { 5: { note: i ? 46 : 49, ins: 4 } }) : r)),
    pattern({ 0: 'G5', 12: 'F#5', 16: 'E5', 32: 'B4', 44: 'C5', 48: 'B4' }, ['A2', 'C4', 'E4'], ['B2', 'D#4', 'F#4'], 'none'),
  ], [0, 1])) },
}
const RATE = 16000
export const SOUNDS: Record<string, { name: string; data: Uint8Array }> = {
  door: { name: 'Door', data: encodeWav(wave(6400, (i) => (noise() * 0.5 * Math.exp(-i / 300) + Math.sin(i / 22) * 0.8 * Math.exp(-i / 900)) * (i < 1800 ? 0.45 : 1) + (i > 1800 ? noise() * 0.5 * Math.exp(-(i - 1800) / 250) : 0)).map((v) => v * 0.7), RATE) },
  switch: { name: 'Switch', data: encodeWav(wave(1300, (i) => noise() * 0.7 * Math.exp(-i / 60) + Math.sin(i / 2.4) * 0.5 * Math.exp(-i / 140)), RATE) },
  power: { name: 'Power returns', data: encodeWav(wave(17000, (i) => { const up = Math.min(1, i / 9000); return Math.sin(i * 0.02 + Math.min(i, 9000) ** 2 * 1e-6) * 0.6 * up * Math.exp(-Math.max(0, i - 9000) / 2600) + (i < 500 ? noise() * 0.5 * Math.exp(-i / 90) : 0) }), RATE) },
  bell: { name: 'Tram bell', data: encodeWav(wave(16000, (i) => [0, 5200].reduce((s, at) => (i < at ? s : s + (Math.sin((i - at) * 0.62) * 0.4 + Math.sin((i - at) * 0.93) * 0.25 + Math.sin((i - at) * 1.48) * 0.15) * Math.exp(-(i - at) / 2100)), 0)), RATE) },
  wind: { name: 'Wind', data: encodeWav((() => { let a = 0, b = 0; return wave(36000, (i) => { a += (noise() - a) * 0.09; b += (a - b) * 0.12; return b * (4.2 + 1.9 * Math.sin((i / 36000) * 2 * TAU) + 0.9 * Math.sin((i / 36000) * 5 * TAU + 1)) }) })(), 8000) },
  letter: { name: 'Letter', data: encodeWav(wave(700, (i) => (Math.sin(i * 0.17) * 0.7 + Math.sin(i * 0.34) * 0.2) * Math.min(1, i / 30) * Math.exp(-i / 190)), RATE) },
}
