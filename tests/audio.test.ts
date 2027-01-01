/** What the ROM plays in mGBA is what the preview plays. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, convertMusic, emptyProject, encodeWav, parseWav, readSongFile, render, resample, type Command, type Project } from '../packages/core/src/index.ts'
import { parseModule, perform } from '../packages/core/src/tracker.ts'
import { writeSong, writeXm, type Note, type Tune } from '../examples/tracker.ts'
import { Player, replay } from './harness.ts'
import { level, same, type Stereo } from './hearing.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `a${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const tone = (len: number, period: number, decay = 0) => Float32Array.from({ length: len }, (_, i) => Math.sin((i / period) * 2 * Math.PI) * Math.exp(-i * decay))
const row = (...x: (Note | undefined)[]) => x
const tune: Tune = { channels: 4, bpm: 140, orders: [0], patterns: [Array.from({ length: 32 }, (_, i) => row(i % 4 ? undefined : { note: [37, 44, 40, 47][(i / 4) % 4]!, ins: 1 }, i % 3 ? undefined : { note: 61 + (i % 5), ins: 2, fx: 4, arg: 0x46 }, i % 8 ? undefined : { note: 25, ins: 1 }))],
  voices: [{ data: tone(64, 64), loop: [0, 64], pan: 60, volume: 50 }, { data: tone(4000, 32, 0.001), pan: 200 }] }
const files: Record<string, Uint8Array> = { song: writeXm(tune), other: writeXm({ ...tune, patterns: [[row({ note: 73, ins: 1 }), ...Array(15).fill([])]] }), beep: encodeWav(tone(9000, 20, 0.0003), 22050), long: encodeWav(tone(60000, 50), 18157) }
const readAsset = async (f: string) => files[f]!
function game(commands: Command[]): Project {
  const p = emptyProject('Audio')
  p.assets = [{ id: 'song', name: 'song', file: 'song', kind: 'music', loop: true, volume: 100 }, { id: 'other', name: 'other', file: 'other', kind: 'music', loop: true, volume: 100 }, { id: 'long', name: 'long', file: 'long', kind: 'music', loop: true, volume: 100 }, { id: 'beep', name: 'beep', file: 'beep', kind: 'sound', volume: 100 }]
  p.variables = ['a'].map((id) => ({ id, name: id, kind: 'number', initial: 0 }))
  p.scenes[0]!.commands = commands
  return p
}
async function play(p: Project, frames: number, sram?: Uint8Array, keys: (f: number) => number = () => 0) {
  const r = await compile(p, { readAsset }); assert.deepEqual(r.diagnostics, [])
  const pl = await Player.start(p, r, sram), out: Stereo = { l: [], r: [] }
  for (let i = 0; i < frames; i++) { pl.frame(keys(i)); const a = pl.sim.audio(); out.l.push(...a.left); out.r.push(...a.right) }
  return { pl, out, r }
}
test('music and sounds: the ROM in mGBA plays what the preview plays', async () => {
  const { pl, out } = await play(game([cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 90 }), cmd('playSound', { sound: 'beep', side: 'left' }), cmd('wait', { frames: 20 }), cmd('playSound', { sound: 'beep', volume: 60 }), cmd('wait', { frames: 100 }), cmd('playMusic', { music: 'other', frames: 30 }), cmd('wait', { frames: 900 })]), 420)
  pl.shot('end'); const got = await replay(pl), d = same(out, pl.heard)
  console.log(`sound delay ${((d / 32768) * 1000).toFixed(0)} ms, ${got[0]!.lag} dropped frames`)
  assert.equal(got[0]!.lag, 0); assert.equal(got[0]!.error, 0)
})

test('song files: the same song as from a tracker, in the ROM too, and damage is explained', async () => {
  const p = perform(parseModule(files.song!)), file = writeSong(p, 'Söng'), from = convertMusic(files.song!, true, 100), to = convertMusic(file, true, 100)
  assert.equal(to.kind, 'Reverie'); assert.equal(to.voices, from.voices); assert.equal(to.loops, true); assert.ok(Math.abs(to.seconds - from.seconds) < 1e-3)
  assert.deepEqual(to.samples.map((s) => s.loop), from.samples.map((s) => s.loop)); assert.deepEqual(to.samples.map((s) => [...s.data]), from.samples.map((s) => [...s.data]))
  const [a] = render(p, 6), [b] = render(readSongFile(file), 6); let off = 0, all = 0; a.forEach((x, i) => { off += (x - b[i]!) ** 2; all += x * x })
  assert.ok(off / all < 1e-3, `differs by ${(off / all).toFixed(5)}`)
  files.file = file
  const g = game([cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 200 })]); g.assets = g.assets.map((x) => (x.id === 'song' ? { ...x, file: 'file' } : x))
  const { pl, out } = await play(g, 200); pl.shot('end'); const got = await replay(pl); same(out, pl.heard); assert.equal(got[0]!.lag, 0)
  // A song that ends can be asked to start over; asked not to, one that repeats ends.
  const ends = writeSong({ ...p, loop: -1, ticks: p.ticks.slice(0, p.end) })
  assert.deepEqual([convertMusic(ends, true, 100).loops, convertMusic(ends, false, 100).loops, convertMusic(file, false, 100).loops], [true, false, false])
  for (let n = 4; n < file.length; n += Math.max(1, file.length >> 7)) assert.throws(() => convertMusic(file.subarray(0, n), true, 100), /song file is damaged/, `cut at ${n}`)
  const change = (at: number, v: number) => { const c = file.slice(); c[at] = v; return () => convertMusic(c, true, 100) }
  assert.throws(change(4, 2), /newer version/); assert.throws(change(6, 0), /no voices/); assert.throws(change(8, 0), /damaged/); assert.throws(change(19, 1), /goes on after its end/)
})

test('music: looping, fading, volume, stopping, and the same song goes on', async () => {
  const song = convertMusic(files.song!, true, 100), frames = Math.round(song.seconds * 59.7275)
  const a = (await play(game([cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 3600 })]), frames + 200)).out.l
  assert.ok(level(a, a.length - 30000, a.length) > 5, 'still playing after the end')
  const two = (await play(game([cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 50 }), cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 3600 })]), 150)).out.l
  assert.deepEqual(two, a.slice(0, two.length), 'asking for the song that plays changes nothing')
  const f = (await play(game([cmd('playMusic', { music: 'long' }), cmd('wait', { frames: 60 }), cmd('musicVolume', { volume: 50, frames: 10 }), cmd('wait', { frames: 60 }), cmd('stopMusic', { frames: 30 }), cmd('wait', { frames: 999 })]), 240)).out.l
  const at = (frame: number) => level(f, frame * 304, frame * 304 + 2000)
  assert.ok(Math.abs(at(80) / at(30) - 0.5) < 0.04); assert.ok(at(135) < at(80) && at(135) > 0); assert.equal(at(170), 0)
})

test('music resumes from a save, and survives long updates without gaps', async () => {
  const p = game([cmd('checkSave', { slot: 1, variable: 'a' }), cmd('if', { condition: { var: 'a' }, then: [cmd('loadGame', { slot: 1 })], else: [] }), cmd('playMusic', { music: 'song' }), cmd('wait', { frames: 5 }), cmd('saveGame', { slot: 1 }), cmd('wait', { frames: 999 })])
  const first = await play(p, 60), again = await play(p, 200, first.pl.sim.sram())
  assert.ok(level(again.out.l, again.out.l.length - 9000, again.out.l.length) > 5)
  // Saving and text at full speed while 12 voices play at high pitch.
  const heavy: Tune = { ...tune, channels: 12, patterns: [Array.from({ length: 32 }, (_, i) => Array.from({ length: 12 }, (_, c) => (i % 2 ? undefined : { note: 50 + ((i + c * 5) % 30), ins: 1 })))] }
  files.song = writeXm(heavy)
  const h = await play(game([cmd('playMusic', { music: 'song' }), cmd('textSpeed', { speed: 0 }), cmd('repeat', { mode: 'forever', commands: [cmd('saveGame', { slot: 1 }), cmd('narration', { text: 'Twelve voices, saving all the time and text at once. {pause 5}', noWait: true })] })]), 400, undefined, (i) => (i % 9 ? 0 : KEY.A))
  h.pl.shot('end'); const got = await replay(h.pl); same(h.out, h.pl.heard)
  console.log(`12 voices with constant saving: ${got[0]!.lag} dropped frames in 400`)
})

test('wav: formats, resampling and a clean top end', () => {
  const x = tone(5000, 40), back = parseWav(encodeWav(x, 44100))
  assert.equal(back.rate, 44100); back.data.forEach((v, i) => assert.ok(Math.abs(v - x[i]!) < 1e-4))
  const high = resample(tone(44100, 44100 / 12000), 44100, 18157), low = resample(tone(44100, 44100 / 2000), 44100, 18157)
  assert.ok(level(high, 1000, 17000) < 0.01, 'tones above the limit are removed'); assert.ok(Math.abs(level(low, 1000, 17000) - Math.SQRT1_2) < 0.01)
  assert.throws(() => parseWav(new Uint8Array(100)), /not a WAV/)
})

test('the comparison itself notices a dropped frame', () => {
  const l: number[] = [], noise = (i: number) => Math.round(40 * Math.sin(i * i / 9000) + 20 * Math.sin(i / 7)), N = 60000
  for (let i = 0; i < N; i++) l.push(noise(i))
  const heard = (skip: number) => Int16Array.from({ length: 2 * 105000 }, (_, k) => { const t = Math.floor((k >> 1) * 18157 / 32768) ; return 100 * noise(t > 30000 ? t + skip : t) })
  same({ l, r: l }, heard(0)); assert.throws(() => same({ l, r: l }, heard(304)))
})
