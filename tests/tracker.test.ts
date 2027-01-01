/** Plays one short song per effect here and in openmpt123 and compares loudness
 *  and wave shape in windows of 25 ms. Needs openmpt123 (package libopenmpt). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { writeMod, writeXm, type Note, type Tune, type Voice } from '../examples/tracker.ts'
import { parseModule, perform } from '../packages/core/src/tracker.ts'
import { convertMusic, render } from '../packages/core/src/sound.ts'

const RATE = 18157, WIN = 454
const present = (() => { try { execFileSync('openmpt123', ['--version'], { stdio: 'ignore' }); return true } catch { return false } })()
const tri = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 64 * 2 * Math.PI) * .8)
const long = Float32Array.from({ length: 6000 }, (_, i) => Math.sin(i * i / 40000) * .8)
const sine: Voice = { data: tri, loop: [0, 64] }, V: Voice[] = [sine, { data: long }, { ...sine, env: [[0, 0], [8, 64], [20, 32], [40, 0]], sustain: 2, fade: 800 }, { ...sine, vib: [0, 16, 8, 24] }, { ...sine, wide: true, pingpong: true, loop: [0, 32] }, { ...sine, env: [[0, 64], [6, 20], [12, 64]], envLoop: [0, 2], fade: 3000 }]
const seq = (...n: (Note | undefined)[]) => n.flatMap((x) => [x, undefined, undefined, undefined])
const N = (note: number, fx = 0, arg = 0, ins = 1, vol = 0): Note => ({ note, ins, fx, arg, vol }), F = (fx: number, arg = 0, vol = 0): Note => ({ fx, arg, vol })
const rep = (x: Note, n: number) => Array(n).fill(x)
const cases: Record<string, (Note | undefined)[]> = {
  plain: seq(N(49), N(56), N(61), N(44)), arp: [N(49, 0, 0x47), ...rep(F(0, 0x47), 15)], up: [N(49), ...rep(F(1, 4), 15)], down: [N(49), ...rep(F(2, 4), 15)],
  porta: [N(49), undefined, N(56, 3, 8), ...rep(F(3), 12)], vibrato: [N(49, 4, 0x68), ...rep(F(4), 15)], portavol: [N(49), N(56, 3, 6), ...rep(F(5, 2), 14)], vibvol: [N(49, 4, 0x46), ...rep(F(6, 1), 15)],
  tremolo: [N(49, 7, 0x48), ...rep(F(7), 15)], offset: [N(49, 9, 8, 2), undefined, undefined, undefined, N(49, 9, 4, 2)], volslide: [N(49, 10, 4), ...rep(F(10, 4), 5), ...rep(F(10, 0x30), 8)], setvol: [N(49, 12, 32), undefined, F(12, 10), undefined, F(12, 64)],
  fine: [N(49), F(14, 0x13), F(14, 0x25), F(14, 0xa0), F(14, 0xb8), F(14, 0xa4)], retrig: [N(49, 14, 0x92, 2), F(14, 0x93)], cut: [N(49, 14, 0xc3), undefined, N(49)], delay: [N(49), undefined, N(56, 14, 0xd3), undefined], patdelay: [N(49, 14, 0xe2), N(56)], patloop: [F(14, 0x60), N(49), N(56), F(14, 0x62), N(61)], speed: [N(49, 15, 3), undefined, N(56, 15, 180), undefined, N(61)], brk: [N(49), N(56, 13, 0)],
}
const xmOnly: Record<string, (Note | undefined)[]> = {
  env: [N(49, 0, 0, 3), ...rep({}, 9), { note: 97 }], envloop: [N(49, 0, 0, 6), ...rep({}, 9), { note: 97 }], autovib: [N(49, 0, 0, 4)], pingpong: [N(49, 0, 0, 5), undefined, N(61, 0, 0, 5)], keyoff: [N(49), undefined, { note: 97 }, undefined, N(49)], volcol: [N(49, 0, 0, 1, 0x30), F(0, 0, 0x62), F(0, 0, 0x73), F(0, 0, 0x84), F(0, 0, 0x98), F(0, 0, 0xb4), F(0, 0, 0xa6)], global: [N(49, 16, 32), F(17, 4), F(17, 0x20)], multi: [N(49, 27, 0x62, 2), F(27, 0), F(27, 0xa2)], tremor: [N(49, 29, 0x21), F(29), F(29)], xfine: [N(49), F(33, 0x18), F(33, 0x2f), F(33, 0x10)], nokey: [N(49, 20, 3)], volporta: [N(49), undefined, { note: 56, vol: 0xf2 }, F(0, 0, 0xf0), F(0, 0, 0xf0)],
}

const pat = (c: (Note | undefined)[]) => Array.from({ length: 64 }, (_, i) => [c[i] ? c[i] : i === 32 ? { note: 49, ins: 1 } : undefined, undefined, undefined, undefined])
const mono = async (bytes: Uint8Array, file: string) => {
  await writeFile(file, bytes)
  await promisify(execFile)('openmpt123', ['--batch', '-q', '--force', '--samplerate', String(RATE), '--channels', '2', '--filter', '1', '--no-float', '--dither', '0', '-o', `${file}.wav`, file])
  const w = await readFile(`${file}.wav`); let o = 12
  while (w.toString('latin1', o, o + 4) !== 'data') o += 8 + w.readUInt32LE(o + 4)
  const n = Math.min(w.readUInt32LE(o + 4), w.length - o - 8) >> 2
  return Float32Array.from({ length: n }, (_, i) => (w.readInt16LE(o + 8 + i * 4) + w.readInt16LE(o + 10 + i * 4)) / 32768)
}
const mine = (bytes: Uint8Array) => { const p = perform(parseModule(bytes)), [l, r] = render({ ...p, ticks: p.ticks.slice(0, p.end) }); return l.map((x, i) => x + r[i]!) }
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += (x[i] ?? 0) ** 2; return Math.sqrt(s / (b - a)) }
/** Share of windows whose loudness or shape differs. */
function difference(ref: Float32Array, own: Float32Array, scale: number): number {
  let bad = 0, count = 0
  for (let s = 0; s + WIN < Math.min(ref.length, own.length); s += WIN, count++) {
    const a = rms(ref, s, s + WIN), b = rms(own, s, s + WIN) * scale
    let best = a > 0.004 ? 0 : 1
    for (let d = -80; best < 0.9 && d <= 80; d++) { let c = 0, aa = 0, bb = 0; for (let i = s; i < s + WIN; i++) { const x = ref[i]!, y = own[i + d] ?? 0; c += x * y; aa += x * x; bb += y * y } best = Math.max(best, c / Math.sqrt(aa * bb || 1)) }
    if (Math.abs(a - b) > 0.05 * Math.max(0.12, a) + 0.004 || best < 0.9) bad++
  }
  return bad / count
}
for (const [ext, write, list] of [['mod', (t: Tune) => writeMod({ ...t, voices: V.slice(0, 2) }), cases], ['xm', writeXm, { ...cases, ...xmOnly }]] as const)
  test(`${ext}: every effect sounds like the reference player`, { skip: present ? false : 'openmpt123 not installed' }, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reverie-mod-'))
    try {
      const song = (c: (Note | undefined)[]) => write({ channels: 4, orders: [0], patterns: [pat(c)], voices: V })
      const plain = song(cases.plain!), ref = await mono(plain, join(dir, `plain.${ext}`)), scale = rms(ref, 0, 20000) / rms(mine(plain), 0, 20000)
      const results = await Promise.all(Object.entries(list).map(async ([name, c]) => { const b = song(c); return [name, difference(await mono(b, join(dir, `${name}.${ext}`)), mine(b), scale)] as const }))
      const sorted = [...results].sort((a, b) => b[1] - a[1])
      console.log(`${ext}: ${results.length} effects, largest differences: ${sorted.slice(0, 3).map(([n, d]) => `${n} ${(d * 100).toFixed(1)}%`).join(', ')}`)
      for (const [name, d] of results) assert.ok(d <= 0.13, `${name}: ${(d * 100).toFixed(0)}% of the windows differ`)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

test('songs: loop points, length and useful errors', () => {
  const rows = (n: number, x: Note) => Array.from({ length: n }, (_, i) => (i % 8 ? [] : [x]))
  const tune: Tune = { channels: 2, orders: [0, 1], restart: 1, patterns: [rows(16, { note: 49, ins: 1 }), rows(32, { note: 52, ins: 1 })], voices: V }
  const p = perform(parseModule(writeXm(tune)))
  assert.equal(p.end, 48 * 6); assert.ok(p.loop >= 16 * 6, 'the intro is not repeated'); assert.equal((p.ticks.length - p.loop) % (32 * 6), 0)
  const once = convertMusic(writeXm(tune), false, 100); assert.ok(Math.abs(once.seconds - 48 * 0.12) < 0.01); assert.equal(once.loops, false)
  assert.equal(convertMusic(writeXm(tune), true, 100).loops, true)
  const wide: Tune = { channels: 14, orders: [0], patterns: [[Array.from({ length: 14 }, () => ({ note: 49, ins: 1 }))]], voices: V }
  assert.throws(() => convertMusic(writeXm(wide), true, 100), /14 channels/)
  assert.throws(() => convertMusic(Uint8Array.from([...Buffer.from('IMPM'), ...Array(100).fill(0)]), true, 100), /save it as XM/)
  assert.throws(() => convertMusic(new Uint8Array(2000), true, 100), /not a MOD, XM, WAV or song file/)
})
