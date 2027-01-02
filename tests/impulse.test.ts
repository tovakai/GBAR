/** S3M and IT: one short song per command, here and in openmpt123 (package libopenmpt). Compares loudness and wave shape of
 *  both sides in windows of 25 ms, and what the importer says. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { convertMusic, render } from '../packages/core/src/sound.ts'
import { parseIt, parseS3m, performImpulse } from '../packages/core/src/impulse.ts'
import { compile, emptyProject } from '../packages/core/src/index.ts'
import { Player, replay } from './harness.ts'
import { level, same, type Stereo } from './hearing.ts'
import { writeIt, writeS3m, type Cell, type Ins, type Smp, type Song } from './impulse-files.ts'

const RATE = 18157, WIN = 454
const present = (() => { try { execFileSync('openmpt123', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()
const tri = Float32Array.from({ length: 64 }, (_, i) => Math.sin((i / 64) * 2 * Math.PI) * 0.8), long = Float32Array.from({ length: 6000 }, (_, i) => Math.sin((i * i) / 40000) * 0.8)
const sine: Smp = { data: tri, loop: [0, 64] }, ramp = Float32Array.from({ length: 3000 }, (_, i) => Math.sin((i / 50) * 2 * Math.PI) * (i < 1500 ? 0.4 : 0.8))
const rep = (c: Cell, n: number): Cell[] => Array(n).fill(c), N = (n: number, x?: string, f: Partial<Cell> = {}): Cell => ({ n, i: 1, ...(x && { x }), ...f }), X = (x: string): Cell => ({ x }), _ = undefined
type Rows = (Cell | undefined)[]
const both: Record<string, Rows> = {
  plain: [N(60), _, _, _, N(67), _, _, _, N(72), _, _, _, N(55)], volumes: [N(60, _, { v: 20 }), _, { v: 50 }, _, { v: 0 }, _, N(60), _, { i: 1 }], speed: [N(60, 'A03'), _, N(64), _, N(60, 'A09'), N(64)], tempo: [N(60, 'T50'), _, N(64), _, N(60, 'TB0'), N(64)],
  slides: [N(60, 'D04'), ...rep(X('D00'), 4), ...rep(X('D30'), 4), X('D4F'), X('DF6'), X('D0F'), N(60, 'D0F'), N(60, _, { v: 10 }), X('DF0')],
  down: [N(60, 'E04'), ...rep(X('E00'), 9), X('EF4'), X('EE8')], up: [N(60, 'F04'), ...rep(X('F00'), 9), X('FF4'), X('FE8')], lowdown: [N(40, 'E08'), ...rep(X('E08'), 5), N(40, 'F08'), ...rep(X('F08'), 5)],
  porta: [N(60), _, N(67, 'G08'), ...rep(X('G00'), 10)], portaback: [N(67), N(60, 'G20'), ...rep(X('G00'), 10)], vibrato: [N(60, 'H46'), ...rep(X('H00'), 12)], fastvib: [N(60, 'H8F'), ...rep(X('H00'), 12)], finevib: [N(60, 'U4F'), ...rep(X('U4F'), 12)],
  arpeggio: [N(60, 'J47'), ...rep(X('J00'), 12)], vibvol: [N(60, 'H46'), ...rep(X('K02'), 12)], portavol: [N(60), N(67, 'G06'), ...rep(X('L02'), 12)], offset: [N(60, 'O08', { i: 2 }), _, _, N(60, 'O04', { i: 2 }), _, _, N(60, 'O00', { i: 2 })],
  retrig: [N(60, 'Q03', { i: 2 }), X('Q03'), _, N(60, 'Q12', { i: 2 }), ...rep(X('Q12'), 4), N(60, 'QB4', { i: 2, v: 10 }), ...rep(X('QB4'), 4)], tremolo: [N(60, 'R46', { v: 32 }), ...rep(X('R00'), 12)], tremor: [N(60, 'I32'), ...rep(X('I00'), 12)],
  waves: [X('S31'), N(60, 'H48'), ...rep(X('H00'), 4), X('S32'), N(60, 'H48'), ...rep(X('H00'), 4)], tremwave: [X('S42'), N(60, 'R48', { v: 32 }), ...rep(X('R00'), 8)], cut: [N(60, 'SC3'), _, N(60), _, { n: 254 }, _, N(64)], delay: [N(60), _, N(67, 'SD3'), _, N(60, 'SD1')],
  patdelay: [N(60, 'SE2'), N(67), _, N(60)], loop: [N(60), X('SB0'), N(67), X('SB2'), N(72)], pan: [N(60, 'S80'), _, X('S8F'), _, X('S84'), _, X('X40')], global: [N(60, 'V20'), _, X('V40'), _, X('W02'), ...rep(X('W00'), 4)],
}
const s3mOnly: Record<string, Rows> = { memory: [N(60, 'D02'), X('E00'), X('H46'), X('D00'), X('F00')] }
const itOnly: Record<string, Rows> = {
  channel: [N(60, 'M20'), _, X('M40'), _, X('N03'), ...rep(X('N00'), 4), X('NF2')], panslide: [N(60, 'X00'), ...rep(X('P03'), 3), X('PF8'), ...rep(X('P20'), 3)], panbrello: [N(60, 'Y48'), ...rep(X('Y00'), 12)], temposlide: [N(60, 'T02'), ...rep(X('T02'), 4), N(64, 'T14'), ...rep(X('T14'), 4)], ticks: [N(60, 'S63'), N(64), N(67)],
  colslides: [N(60, _, { v: 30 }), { v: 70 }, { v: 78 }, { v: 88 }, { v: 65 + 20 }, { v: 99 }], colpitch: [N(60), { v: 107 }, { v: 105 }, { v: 117 }, _], colporta: [N(60), N(67, _, { v: 196 }), ...rep({ v: 193 }, 8)], colvib: [N(60, 'H42'), ...rep({ v: 208 }, 6)], colpan: [N(60, _, { v: 128 }), _, { v: 192 }, _, { v: 150 }],
  highoffset: [X('SA0'), N(60, 'O40', { i: 2 })], memories: [N(60, 'E04'), X('E00'), N(72, 'G00'), X('G00'), X('G10'), X('F00')],
}
const env = { points: [[0, 0], [8, 64], [20, 32], [40, 0]] as [number, number][] }
/** Instruments by themselves: on channel 1, and what goes on in the background. */
const inst: Record<string, [Partial<Ins>, Rows, Smp?]> = {
  volenv: [{ vol: env, fade: 64 }, [N(60), ...rep({}, 9), N(67), _, { n: 255 }]], sustain: [{ vol: { ...env, sustain: [2, 2] }, fade: 32 }, [N(60), ...rep({}, 9), { n: 255 }]], envloop: [{ vol: { points: [[0, 64], [6, 16], [12, 64]], loop: [0, 2] }, fade: 20 }, [N(60), ...rep({}, 7), { n: 255 }]], susloop: [{ vol: { points: [[0, 64], [6, 16], [12, 64], [30, 0]], sustain: [0, 2] }, fade: 20 }, [N(60), ...rep({}, 7), { n: 255 }]],
  panenv: [{ pan: { points: [[0, -32], [20, 32], [40, 0]] } }, [N(60)]], pitchenv: [{ pitch: { points: [[0, 0], [10, 24], [30, -12], [50, 0]] } }, [N(60)]], carry: [{ vol: { ...env, carry: true } }, [N(60), _, N(64), _, N(67)]], off: [{ fade: 40 }, [N(60), _, { n: 255 }]], fade: [{ fade: 40, vol: { points: [[0, 64], [100, 64]] } }, [N(60), _, { n: 246 }]], gain: [{ gain: 64, defaultPan: 10 }, [N(60), _, N(64)]],
  goon: [{ nna: 1, vol: env }, [N(60), N(67), N(72), _, _, N(60)]], nnaoff: [{ nna: 2, fade: 50 }, [N(60), _, N(67), _, N(72)]], nnafade: [{ nna: 3, fade: 50, vol: { points: [[0, 64], [200, 64]] } }, [N(60), _, N(67), _, N(72)]], dctcut: [{ nna: 1, dct: 1, dca: 0 }, [N(60), _, N(67), _, N(60)]], dctoff: [{ nna: 1, dct: 2, dca: 1, fade: 30 }, [N(60), _, N(67), _, N(72)]], pastnotes: [{ nna: 1 }, [N(60), N(67), N(72), X('S70')]], newaction: [{ nna: 0, fade: 30 }, [N(60), X('S74'), N(67), _, _, N(72)]],
  envoff: [{ vol: env, pitch: { points: [[0, 0], [10, 24], [30, -12], [50, 0]] }, pan: { points: [[0, -32], [20, 32], [40, 0]] } }, [N(60), _, X('S77'), _, X('S7B'), _, X('S78'), X('S79'), _, X('S7C'), X('S7A')]],
  map: [{ map: (n: number) => [n < 62 ? n + 12 : n, n < 66 ? 1 : 2] }, [N(60), _, N(64), _, N(67)]], pps: [{ defaultPan: 32, pps: [8, 60] }, [N(48), _, N(60), _, N(72)]],
  susloopsample: [{ fade: 10 }, [N(60), ...rep({}, 5), { n: 255 }], { data: ramp, loop: [1500, 3000], sustain: [0, 1000] }], sussample: [{ vol: { points: [[0, 64], [300, 64]] } }, [N(60), ...rep({}, 7), { n: 255 }], { data: ramp, sustain: [0, 500] }],
}
const smp: Record<string, Smp> = { wide: { ...sine, wide: true }, unsigned: { ...sine, unsigned: true }, wideunsigned: { ...sine, wide: true, unsigned: true }, stereo: { ...sine, stereo: true }, rate: { ...sine, rate: 22050 }, pingpong: { data: tri.subarray(0, 40), loop: [0, 32], pingpong: true }, quiet: { ...sine, volume: 40, gain: 32, pan: 10 }, autovib: { ...sine, vib: [30, 20, 40, 0] }, autovibfast: { ...sine, vib: [60, 30, 255, 1] }, packed: { data: long, packed: 1 }, packedtwice: { data: long, packed: 2 }, packedwide: { data: long, packed: 1, wide: true }, packedwidetwice: { data: Float32Array.from({ length: 20000 }, (_, i) => Math.sin(i / (20 + i / 900)) * (i % 5000 < 2500 ? 0.8 : 0.01)), packed: 2, wide: true } }

const pat = (c: Rows, again = true) => Array.from({ length: 64 }, (_, i) => [c[i] ? c[i] : i === 32 ? N(60) : undefined, undefined]).slice(0, again ? 64 : 24)
type Sides = [Float32Array, Float32Array]
const reference = async (bytes: Uint8Array, file: string): Promise<Sides> => {
  await writeFile(file, bytes); await promisify(execFile)('openmpt123', ['--batch', '-q', '--force', '--samplerate', String(RATE), '--channels', '2', '--filter', '1', '--no-float', '--dither', '0', '-o', `${file}.wav`, file])
  const w = await readFile(`${file}.wav`); let o = 12; while (w.toString('latin1', o, o + 4) !== 'data') o += 8 + w.readUInt32LE(o + 4)
  const n = Math.min(w.readUInt32LE(o + 4), w.length - o - 8) >> 2, side = (k: number) => Float32Array.from({ length: n }, (_, i) => w.readInt16LE(o + 8 + k * 2 + i * 4) / 32768); return [side(0), side(1)]
}
const own = (b: Uint8Array): Sides => { const p = performImpulse(b[0] === 73 ? parseIt(b) : parseS3m(b)); return render({ ...p, ticks: p.ticks.slice(0, p.end) }) }
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += (x[i] ?? 0) ** 2; return Math.sqrt(s / (b - a)) }
/** Share of windows whose loudness or shape differs, for the worse side. */
function difference(ref: Sides, mine: Sides, scale: number): number {
  return Math.max(...[0, 1].map((side) => {
    const r = ref[side]!, m = mine[side]!; let bad = 0, count = 0
    for (let s = 0; s + WIN < Math.min(r.length, m.length); s += WIN, count++) {
      const a = rms(r, s, s + WIN), b = rms(m, s, s + WIN) * scale; let best = a > 0.004 ? 0 : 1
      for (let d = -80; best < 0.9 && d <= 80; d++) { let c = 0, aa = 0, bb = 0; for (let i = s; i < s + WIN; i++) { const x = r[i]!, y = m[i + d] ?? 0; c += x * y; aa += x * x; bb += y * y } best = Math.max(best, c / Math.sqrt(aa * bb || 1)) }
      if (Math.abs(a - b) > 0.05 * Math.max(0.12, a) + 0.004 || best < 0.9) bad++
    }
    return bad / count
  }))
}
async function compare(name: string, songs: [string, Uint8Array][], plain: Uint8Array) {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-imp-'))
  try {
    const ref = await reference(plain, join(dir, `plain.${name}`)), scale = rms(ref[0], 0, 20000) / rms(own(plain)[0], 0, 20000), results: [string, number][] = []
    for (let i = 0; i < songs.length; i += 8) results.push(...await Promise.all(songs.slice(i, i + 8).map(async ([n, b]): Promise<[string, number]> => [n, difference(await reference(b, join(dir, `${n}.${name}`)), own(b), scale)])))
    results.sort((a, b) => b[1] - a[1]); console.log(`${name}: ${results.length} songs, largest differences: ${results.slice(0, process.env.ALL ? 99 : 3).map(([n, d]) => `${n} ${(d * 100).toFixed(1)}%`).join(', ')}`)
    for (const [n, d] of results) assert.ok(d <= 0.13, `${n}: ${(d * 100).toFixed(0)}% of the windows differ`)
  } finally { await rm(dir, { recursive: true, force: true }) }
}
const samples: Smp[] = [sine, { data: long }], song = (c: Rows, f: Partial<Song> = {}): Song => ({ channels: 2, orders: [0], patterns: [pat(c)], samples, ...f })
const list = (l: Record<string, Rows>, write: (s: Song) => Uint8Array, tag = '', f: Partial<Song> = {}) => Object.entries(l).map(([n, c]): [string, Uint8Array] => [n + tag, write(song(c, f))])
const skip = present ? false : 'openmpt123 not installed'

test('s3m: every command sounds like the reference player', { skip }, () => compare('s3m', [...list({ ...both, ...s3mOnly }, writeS3m), ...list({ slides: both.slides! }, writeS3m, ' fast', { fast: true }), ...list({ plain: both.plain! }, writeS3m, ' pans', { pans: [2, 13] }), ['wide', writeS3m(song(both.plain!, { samples: [smp.wide!] }))], ['stereo', writeS3m(song(both.plain!, { samples: [smp.stereo!] }))], ['rate', writeS3m(song(both.down!, { samples: [smp.rate!] }))]], writeS3m(song(both.plain!, { pans: [7, 7] }))))
test('it: every command sounds like the reference player', { skip }, () => compare('it', [...list({ ...both, ...itOnly }, writeIt), ...list({ ...both, ...itOnly }, writeIt, ' old', { old: true, linear: false }), ...list({ memories: itOnly.memories!, porta: both.porta! }, writeIt, ' apart', { apart: true })], writeIt(song(both.plain!))))
test('it: instruments, samples and packed samples sound like in the reference player', { skip }, () => compare('it', [...Object.entries(inst).map(([n, [i, c, s]]): [string, Uint8Array] => [n, writeIt(song(c, { patterns: [pat(c, !i.nna && !/newaction/.test(n))], samples: [s ?? sine, samples[1]!], instruments: [{ sample: 1, ...i }, { sample: 2 }] }))]), ...Object.entries(smp).map(([n, s]): [string, Uint8Array] => [n, writeIt(song(both.plain!, { samples: [s] }))])], writeIt(song(both.plain!))))

/** The comparison above looks at shapes and forgives small differences in pitch; here every tick counts. */
test('vibrato, tremolo, arpeggio and slides: pitch and loudness in every tick', { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-imp-')), tick = RATE * 0.02, n = 36
  try {
    const long = (x: string, then: Cell, pre?: string, f: Partial<Cell> = {}): Rows => [...(pre ? [X(pre)] : []), N(84, x, f), ...rep(then, 8)], list: [string, Rows, Partial<Song>?][] = [['H4F', long('H4F', X('H00'))], ['U8F', long('U8F', X('U00'))], ['K01', long('H4F', X('K01'))], ['J47', long('J47', X('J00'))], ['G08', [N(84), N(91, 'G08'), ...rep(X('G00'), 7)]], ['E03', long('E03', X('E00'))], ...['S30', 'S31', 'S32'].map((w): [string, Rows] => [`${w} H4F`, long('H4F', X('H00'), w)]), ...['S40', 'S41', 'S42'].map((w): [string, Rows] => [`${w} R4A`, long('R4A', X('R00'), w, { v: 32 })])]
    const songs: [string, string, Uint8Array][] = list.flatMap(([name, c]): [string, string, Uint8Array][] => [[`s3m ${name}`, 's3m', writeS3m(song(c))], [`it ${name}`, 'it', writeIt(song(c))], [`it amiga ${name}`, 'it', writeIt(song(c, { linear: false }))], [`it old ${name}`, 'it', writeIt(song(c, { old: true }))]])
    for (const v of [[10, 30, 255, 0], [10, 30, 255, 1], [30, 60, 255, 0], [60, 20, 40, 2], [20, 30, 0, 0]] as [number, number, number, number][]) songs.push([`sample ${v}`, 'it', writeIt(song([N(84)], { samples: [{ ...sine, vib: v }] }))])
    songs.push(['column', 'it', writeIt(song([N(84, 'H41'), ...rep({ v: 212 }, 8)]))])
    /** Pitch in 1/64 semitones and loudness on a scale of 64. */
    const measure = (x: Sides, t: number, k: number) => { const a = Math.round((t + 0.1) * tick), z = Math.round((t + 1) * tick); let first = -1, last = -1, c = 0; for (let i = a + 1; i < z; i++) if (x[0][i - 1]! <= 0 && x[0][i]! > 0) { const at = i - x[0][i]! / (x[0][i]! - x[0][i - 1]!); if (first < 0) first = at; else c++; last = at } return [c > 3 ? 768 * Math.log2((RATE * c) / (last - first) / 522.7) : 0, rms(x[0], a, z) * k] }
    const plain = writeIt(song([N(84)])), pr = rms((await reference(plain, join(dir, 'plain.it')))[0], 0, 9000), pm = rms(own(plain)[0], 0, 9000), off: string[] = []
    for (let i = 0; i < songs.length; i += 8) await Promise.all(songs.slice(i, i + 8).map(async ([name, ext, b]) => { const r = await reference(b, join(dir, `${name.replace(/\W/g, '_')}.${ext}`)), m = own(b); let bad = 0; for (let t = 0; t < n; t++) { const [p, l] = measure(r, t, 64 / pr), [q, now] = measure(m, t, 64 / pm), h = name.endsWith('R4A') && t > 6 ? (now! + measure(m, t - 1, 64 / pm)[1]!) / 2 : now /* openmpt123 smooths a tremolo over the whole tick */; if (Math.abs(p! - q!) > Math.max(6, Math.abs(p!) * 0.05) || Math.abs(l! - h!) > 3) bad++ } if (bad > 2) off.push(`${name}: ${bad} of ${n} ticks`) }))
    console.log(`${songs.length} songs tick by tick, ${off.length} differ`); assert.deepEqual(off, [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('songs: length, loop, voices, and what the importer says', () => {
  const rows = (c: Cell[], n = 16) => Array.from({ length: n }, (_, i) => (i ? [] : c)), one = (c: Cell[], f: Partial<Song> = {}): Song => ({ channels: c.length, orders: [0, 254, 1, 255, 0], patterns: [rows(c), rows(c, 32)], samples: [sine], ...f })
  const it = convertMusic(writeIt(one([N(60)])), true, 100); assert.equal(it.loops, true); assert.equal(it.kind, 'IT'); assert.deepEqual(it.notes, []); assert.equal(it.voices, 1); const once = convertMusic(writeIt(one([N(60)])), false, 100); assert.equal(once.loops, false); assert.ok(Math.abs(once.seconds - 48 * 0.12) < 0.01, `${once.seconds}`)
  const s3m = convertMusic(writeS3m(one([N(60), N(64)])), false, 100); assert.equal(s3m.kind, 'S3M'); assert.ok(Math.abs(s3m.seconds - 128 * 0.12) < 0.01); assert.equal(s3m.voices, 2)
  // Jumps back: the part before is not repeated.
  const back = performImpulse(parseIt(writeIt({ ...one([N(60)]), patterns: [rows([N(60)]), [...rows([N(64)], 15), [X('B02')]]] }))); assert.equal(back.end, 32 * 6); assert.ok(back.loop >= 16 * 6); assert.equal((back.ticks.length - back.loop) % (16 * 6), 0)
  // More voices than the console has: channels are no limit by themselves, and too many notes end the quietest.
  const many = Array.from({ length: 20 }, (_, i) => (i % 2 ? undefined : N(48 + i, undefined, { v: 20 + i }))) as Cell[]; assert.equal(convertMusic(writeIt(one(many)), true, 100).voices, 10)
  const crowd = convertMusic(writeIt(one(Array.from({ length: 16 }, (_, i) => N(48 + i, undefined, { v: 20 + i })))), false, 100); assert.equal(crowd.voices, 12); assert.match(crowd.notes.join(), /Up to 12 voices sound at once; \d+ times a quiet one had to end early/)
  const left = performImpulse(parseIt(writeIt(one(Array.from({ length: 13 }, (_, i) => N(60, undefined, { v: i === 5 ? 3 : 40 })))))); assert.equal(left.ticks[3]!.voices.filter((v) => v.on).length, 12)
  const filtered = convertMusic(writeIt(one([N(60)], { instruments: [{ sample: 1, cutoff: 60 }] })), true, 100); assert.match(filtered.notes.join(), /filters/)
  for (const [c, f, e] of [[N(60, 'S33'), {}, /at random/], [N(60), { samples: [{ ...sine, vib: [20, 20, 20, 3] }] }, /at random/], [N(60, 'S91'), {}, /surround/], [N(60), { pans: [100] }, /surround/], [N(60, 'S9E'), {}, /without effect here: S9E/]] as [Cell, Partial<Song>, RegExp][]) assert.match(convertMusic(writeIt(one([c], f)), true, 100).notes.join(), e)
  assert.match(convertMusic(writeS3m(one([N(60, 'S21')])), true, 100).notes.join(), /without effect here: S21/); assert.match(convertMusic(writeS3m(one([N(60, 'Z21')])), true, 100).notes.join(), /filters/)
  assert.match(convertMusic(writeS3m(one([N(60)])).subarray(0, -40), true, 100).notes.join(), /ends early/)
  for (const [b, e] of [[writeIt(one([N(60)])).subarray(0, -20), /cut off/], [writeIt(one([N(60)], { samples: [smp.packedwide!] })).subarray(0, -9000), /cut off|damaged/], [writeS3m(one([N(60)])).subarray(0, 250), /cut off|damaged/], [Uint8Array.from([...Buffer.from('IMPM'), ...Array(100).fill(0)]), /empty|cut off|damaged/], [writeIt(one([N(60)], { instruments: [{ sample: 1 }] })).map((v, i) => (i === 0x2b ? 1 : v)), /old IT version/]] as const) assert.throws(() => convertMusic(b, true, 100), e)
})

test('the ROM in mGBA plays an IT and an S3M song as the preview does', async () => {
  // Notes that go on under the next one, envelopes, a released sustain loop, stereo, packed samples and the commonest commands.
  const ring: Cell[] = [N(60), N(64), N(67), N(72)], tune = (r: number): (Cell | undefined)[] => [r % 4 ? undefined : ring[(r / 4) % 4], r % 8 ? (r % 8 === 5 ? { n: 255 } : undefined) : { n: 48 + (r % 16 ? 3 : 0), i: 2 }, r % 3 ? X('H00') : { n: 79, i: 3, v: 30, x: 'H46' }, r % 16 ? X('E00') : { n: 55, i: 3, v: 25, x: 'E01' }]
  const tuned = { channels: 4, orders: [0], bpm: 140, patterns: [Array.from({ length: 64 }, (_, r) => tune(r))], samples: [{ ...sine, stereo: true }, { data: ramp, loop: [1500, 3000], sustain: [0, 1000], packed: 2, wide: true }, sine] as Smp[] }
  const files: Record<string, Uint8Array> = { it: writeIt({ ...tuned, pans: [10, 54, 32, 32], instruments: [{ sample: 1, nna: 2, fade: 60, vol: { points: [[0, 64], [30, 20]] } }, { sample: 2, fade: 30 }, { sample: 3 }] }), s3m: writeS3m({ ...tuned, pans: [2, 13, 7, 7] }) }
  for (const file of ['it', 's3m']) {
    const p = emptyProject('Music'); p.assets = [{ id: 'song', name: 'song', file, kind: 'music', loop: true, volume: 100 }]
    p.scenes[0]!.commands = [{ id: 'a', type: 'playMusic', music: 'song', frames: 0 }, { id: 'b', type: 'wait', frames: 900 }]
    const r = await compile(p, { readAsset: async (f) => files[f]! }); assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), [])
    const pl = await Player.start(p, r), out: Stereo = { l: [], r: [] }; for (let i = 0; i < 400; i++) { pl.frame(0); const a = pl.sim.audio(); out.l.push(...a.left); out.r.push(...a.right) }
    pl.shot('end'); const got = await replay(pl); same(out, pl.heard); assert.ok(level(out.l, 30000, 90000) > 5); console.log(`${file} in the ROM: ${got[0]!.lag} dropped frames`); assert.equal(got[0]!.lag, 0); assert.equal(got[0]!.error, 0)
  }
})
