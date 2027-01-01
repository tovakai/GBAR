/** Background sounds and the sounds of text: in the preview, in mGBA, from a save, and what the compiler says. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, convertBackground, emptyProject, encodeWav, linksOf, preparePiece, takePiece, findUses, usesOf, type Command, type Project, type TextSound } from '../packages/core/src/index.ts'
import { writeXm, type Note, type Tune } from '../examples/tracker.ts'
import { Player, replay } from './harness.ts'
import { alike, level, same, type Stereo } from './hearing.ts'

let n = 0, seed = 5
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) / 2 ** 23 - 1 }
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `b${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const R = 18157, tone = (len: number, period: number, decay = 0) => Float32Array.from({ length: len }, (_, i) => Math.sin((i / period) * 2 * Math.PI) * Math.exp(-i * decay))
const white = Float32Array.from({ length: 30040 }, rnd), rumble = Float32Array.from({ length: 30000 }, (_, i) => { let s = 0; for (let k = 0; k < 40; k++) s += white[i + k]!; return s / 12 })
const loud: Tune = { channels: 12, bpm: 140, orders: [0], voices: [{ data: tone(64, 64), loop: [0, 64], pan: 128, volume: 50 }], patterns: [Array.from({ length: 32 }, (_, i) => Array.from({ length: 12 }, (_, c): Note | undefined => (i % 2 ? undefined : { note: 50 + ((i + c * 5) % 30), ins: 1 })))] }
const files: Record<string, Uint8Array> = { song: writeXm(loud), hum: encodeWav(tone(R, R / 110), R), high: encodeWav(tone(R, R / 440), R), rain: encodeWav(Float32Array.from({ length: 30000 }, rnd), 22050), rumble: encodeWav(rumble, 22050), blip: encodeWav(tone(900, 24, 0.004), R), long: encodeWav(tone(2 * R, 30), R), beep: encodeWav(tone(9000, 20, 0.0003), 22050) }
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = emptyProject('Audio'); p.assets = Object.keys(files).map((id) => (id === 'song' ? { id, name: id, file: id, kind: 'music' as const, loop: true, volume: 100 } : { id, name: id, file: id, kind: 'sound' as const, volume: 40 }))
  p.variables = [{ id: 'a', name: 'a', kind: 'number', initial: 0 }]; p.characters = ['mira', 'ake'].map((id) => ({ id, name: id, displayName: id, color: '#ffffff', expressions: [] })); p.scenes[0]!.commands = commands; edit?.(p); return p
}
const build = (p: Project) => compile(p, { readAsset: async (f) => files[f]! })
async function play(p: Project, frames: number, keys: (f: number) => number = () => 0, sram?: Uint8Array) {
  const r = await build(p); assert.deepEqual(r.diagnostics, []); const pl = await Player.start(p, r, sram), out: Stereo = { l: [], r: [] }
  for (let i = 0; i < frames; i++) { pl.frame(keys(i)); const a = pl.sim.audio(); out.l.push(...a.left); out.r.push(...a.right) }
  return { pl, out }
}
const wait = (frames: number) => cmd('wait', { frames }), bg = (sound: string, f = {}) => cmd('backgroundSound', { sound, volume: 100, frames: 0, ...f }), stop = (layer: string, frames = 0) => cmd('stopBackgroundSound', { layer, frames })
/** How much there is of a tone, from `frame` on. */
const power = (x: number[], hz: number, frame: number, frames = 12) => { let a = 0, b = 0; const from = frame * 304, to = from + frames * 304; for (let i = from; i < to; i++) { a += x[i]! * Math.cos((i * 2 * Math.PI * hz) / R); b += x[i]! * Math.sin((i * 2 * Math.PI * hz) / R) } return (2 * Math.hypot(a, b)) / (to - from) }
const near = (a: number, b: number, t: number, m: string) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a.toFixed(2)}, not ${b.toFixed(2)}`)
const voice = (f: Partial<TextSound> = {}): TextSound => ({ sound: 'blip', volume: 100, pitch: 100, every: 2, vary: 0, ...f })

test('two layers: they go on, cross over, change their loudness and stop', async () => {
  const { out } = await play(game([bg('hum'), wait(60), bg('hum'), bg('high', { layer: '2', volume: 50, side: 'left' }), wait(60), cmd('gotoScene', { scene: 'next' })], (p) => { p.scenes.push({ id: 'next', name: 'Next', commands: [wait(40), bg('high', { frames: 40 }), wait(80), bg('high', { volume: 25, frames: 20 }), wait(60), stop('2', 20), wait(60), stop('both'), wait(99)] }) }), 440)
  const full = power(out.l, 110, 20); assert.ok(full > 20, `${full}`); near(power(out.l, 110, 150), full, 1, 'still there in the next scene'); near(power(out.l, 440, 80) / full, 0.5, 0.03, 'half as loud'); assert.ok(power(out.r, 440, 80) < power(out.l, 440, 80) / 2, 'on the left')
  const alone = (await play(game([bg('hum'), wait(400)]), 120)).out.l; for (let i = 0; i < 60 * 304; i++) if (alone[i] !== out.l[i]) assert.fail(`differs at ${i}`); near(power(out.r, 110, 62, 5), power(alone, 110, 62, 5), 3, 'asked for again, it goes on')
  const middle = [power(out.r, 110, 177, 6), power(out.r, 440, 177, 6)]; assert.ok(middle.every((v) => v > full * 0.25 && v < full * 0.8), `both while crossing over: ${middle}`); assert.ok(power(out.r, 110, 215) < 1); assert.ok(power(out.r, 440, 280) < full * 0.4, 'quieter'); near(power(out.l, 440, 340) / full, 0.25, 0.03, 'one layer left'); assert.equal(level(out.l, 400 * 304, 440 * 304), 0)
})

test('there is no gap where a background sound begins again, and its end can go over into its beginning', async () => {
  const a = (await play(game([bg('hum'), wait(999)]), 200)).out.l; let most = 0; for (let i = 3000; i < a.length; i++) most = Math.max(most, Math.abs(a[i]! - a[i - 1]!)); assert.ok(most <= 7, `a jump of ${most}`)
  const ramp = encodeWav(Float32Array.from({ length: 10000 }, (_, i) => i / 10000), R), cut = convertBackground(ramp).sample.data, soft = convertBackground(ramp, 100).sample.data, seam = (d: Int8Array) => Math.abs(d[0]! - d.at(-1)!); assert.ok(seam(cut) > 100); assert.ok(seam(soft) < 3, `${seam(soft)}`); assert.equal(cut.length, 10000); assert.equal(soft.length, 10000 - 1816)
  const noise = convertBackground(files.rain!, 500).sample.data, loudness = [0, 1, 2, 3, 4].map((k) => level(noise, k * 1800, k * 1800 + 1800)); assert.ok(Math.max(...loudness) / Math.min(...loudness) < 1.12, loudness.map((v) => v.toFixed(0)).join()); assert.equal(convertBackground(files.blip!, 5000).sample.data.length, 450, 'at most half of it')
})

test('letters are heard: some of them, no spaces, in the voice of whoever speaks', async () => {
  const say = (speaker: string, text: string, f = {}) => cmd('say', { speaker, text, noWait: true, ...f }), line = 'aaaaaaaaaaaaaaaaaaaaaaaa', edit = (p: Project) => { p.meta.text.framesPerChar = 4; p.characters[0]!.textSound = voice(); p.characters[1]!.textSound = voice({ pitch: 200, every: 4 }); p.assets.find((a) => a.id === 'blip')!.file = 'click' }
  files.click = encodeWav(tone(300, 12), R) // short enough to be counted
  const starts = (x: number[]) => { const l: number[] = []; let quiet = 999; x.forEach((v, i) => { if (v) { if (quiet > 60) l.push(i / 304); quiet = 0 } else quiet++ }); return l }, hear = async (c: Command[], frames = 130, keys?: (f: number) => number, more?: (p: Project) => void) => starts((await play(game([...c, wait(999)], (p) => { edit(p); more?.(p) }), frames, keys)).out.l)
  const all = await hear([say('mira', line)]); assert.equal(all.length, 12); all.forEach((v, i) => { if (i) near(v - all[i - 1]!, 8, 0.2, 'every second letter') }); assert.equal((await hear([say('ake', line)])).length, 6)
  assert.equal((await hear([say('mira', 'a b c d e f g h')])).length, 4, 'spaces are silent'); assert.equal((await hear([cmd('narration', { text: line, noWait: true })])).length, 0); assert.equal((await hear([cmd('narration', { text: line, noWait: true })], 130, undefined, (p) => { p.meta.text.sound = voice({ every: 3 }) })).length, 8)
  const quick = await hear([say('mira', line)], 130, undefined, (p) => { p.meta.text.framesPerChar = 1; p.characters[0]!.textSound!.every = 1 }); assert.equal(quick.length, 8, 'not more often than every third frame'); assert.ok((await hear([say('mira', line)], 130, (f) => (f === 30 ? KEY.A : 0))).length <= 5, 'text shown at once is silent')
  const wave = async (who: string) => { const x = (await play(game([say(who, 'a'), wait(99)], edit), 10)).out.l, at = x.findIndex((v) => v); return x.slice(at, at + 400).findLastIndex((v) => v) }; near(await wave('mira') / await wave('ake'), 2, 0.15, 'an octave higher is half as long')
  const lengths = new Set<number>(); const varied = (await play(game([say('mira', line), wait(999)], (p) => { edit(p); p.characters[0]!.textSound!.vary = 20 }), 130)).out.l, at = starts(varied); at.forEach((s) => { const i = Math.round(s * 304); lengths.add(varied.slice(i, i + 900).findLastIndex((v) => v)) }); assert.ok(lengths.size > 5, 'the pitch changes')
})

test('everything at once: mGBA plays what the preview plays, and the pace is kept', async () => {
  const p = game([cmd('playMusic', { music: 'song', frames: 0 }), bg('rumble', { volume: 60, frames: 30 }), bg('hum', { layer: '2', frames: 30 }), cmd('repeat', { mode: 'times', count: 9, commands: [cmd('say', { speaker: 'mira', text: 'Rain, a hum, and every letter of this line is heard.', noWait: true }), cmd('playSound', { sound: 'beep', side: 'left' }), bg('high', { frames: 50 }), cmd('playSound', { sound: 'beep', side: 'right' }), bg('rumble', { layer: '2', frames: 50 }), cmd('playSound', { sound: 'beep' }), wait(20), bg('rumble', { frames: 50 }), bg('hum', { layer: '2', frames: 50 }), wait(20)] })], (q) => { q.meta.text.framesPerChar = 1; q.characters[0]!.textSound = voice({ every: 1, vary: 10 }) })
  const quiet = (q: Project) => { for (const a of q.assets) (a as { volume: number }).volume = 15; return q } // clipped tones are harder to compare
  const { pl, out } = await play(quiet(p), 400); pl.shot('end'); const got = (await replay(pl))[0]!; console.log(`12 music, 3 sound, 4 background and 1 text voice: ${got.lag} dropped frames in 400`); assert.equal(got.error, 0); assert.ok(got.lag <= 2, `${got.lag} dropped`)
  const delays: number[] = []; for (let f = 3000; f + 4000 < out.l.length; f += 9000) for (const side of [0, 1]) { const [v, d] = alike(side ? out.r : out.l, pl.heard!, f, [5000, 7500], side); delays.push(d); assert.ok(v > 0.95, `at ${(f / R).toFixed(2)} s: ${v.toFixed(3)}`) } assert.ok(Math.max(...delays) - Math.min(...delays) < 12, delays.join())
  // The comparison would notice a voice that is missing.
  const less = structuredClone(p); delete less.characters[0]!.textSound; const other = (await play(less, 400)).out; assert.ok(alike(other.l, pl.heard!, 3000, [5000, 7500])[0] < 0.95, 'without the letters')
})

test('background sounds come back with a saved game; older saves are silent', async () => {
  const p = game([cmd('checkSave', { slot: 1, variable: 'a' }), cmd('if', { condition: { var: 'a' }, then: [cmd('loadGame', { slot: 1 })], else: [] }), bg('hum', { volume: 50 }), bg('high', { layer: '2', side: 'left' }), wait(5), cmd('saveGame', { slot: 1 }), wait(999)])
  const first = await play(p, 60), sram = first.pl.sim.sram(), again = await play(p, 160, undefined, sram), a = again.out; near(power(a.l, 110, 130), power(first.out.l, 110, 40), 1.5, 'hum'); near(power(a.l, 440, 130), power(first.out.l, 440, 40), 1.5, 'left'); near(power(a.r, 440, 130), power(first.out.r, 440, 40), 1.5, 'right'); again.pl.shot('end'); const got = (await replay(again.pl))[0]!; assert.equal(got.error, 0); same(a, again.pl.heard)
  // A sound that is no longer in the game is left out.
  const q = structuredClone(p); q.scenes[0]!.commands = q.scenes[0]!.commands.filter((c) => c.sound !== 'hum'); const less = (await play(q, 160, undefined, sram)).out.l; assert.ok(power(less, 110, 130) < 1 && power(less, 440, 130) > 10)
})

test('the same recording is stored once, problems are explained, and sounds are found and taken along', async () => {
  const size = async (c: Command[], edit?: (p: Project) => void) => (await build(game(c, edit))).pack!.length, one = await size([bg('rain')]), both = await size([bg('rain'), cmd('playSound', { sound: 'rain' })]); assert.ok(both - one < 200, `${both - one} bytes more`)
  const said = async (c: Command[], edit?: (p: Project) => void) => (await build(game(c, edit))).diagnostics.map((d) => `${d.severity} ${d.at.kind} ${d.at.id}: ${d.message}`), mira = (v: TextSound) => (p: Project) => { p.characters[0]!.textSound = v }
  assert.match((await said([bg('')]))[0]!, /^error scene .*No sound selected/); assert.match((await said([bg('song')]))[0]!, /is a piece of music, but a sound is needed/); assert.match((await said([], mira(voice({ sound: 'gone' }))))[0]!, /^error character mira: .*"gone" is missing/); assert.match((await said([], mira(voice({ pitch: 9 }))))[0]!, /^error character mira: .*pitch of 25 to 400/); assert.match((await said([], mira(voice({ sound: 'long' }))))[0]!, /^warning character mira: .*takes 2.0 seconds/); assert.match((await said([bg('rain')], (p) => { (p.assets.find((a) => a.id === 'rain') as { blend?: number }).blend = 9000 }))[0]!, /^error asset rain: .*0 to 5000 milliseconds/)
  const p = game([cmd('say', { speaker: 'mira', text: 'Hi' }), bg('rain')], (q) => { q.characters[0]!.textSound = voice() }), piece = takePiece(p, { kind: 'scene', id: p.scenes[0]!.id }, 'Piece'); assert.deepEqual(piece.project.assets.map((a) => a.id).sort(), ['blip', 'rain'])
  const q = emptyProject('Other'); q.assets = [{ id: 'blip', name: 'Another', file: 'beep', kind: 'sound', volume: 50 }]; const read = async (f: string) => files[f]!, put = await preparePiece(piece, q, linksOf(piece, q, []), [], read, read, []); put.apply(q); const who = q.characters.find((c) => c.name === 'mira')!; assert.notEqual(who.textSound!.sound, 'blip'); assert.ok(q.assets.some((a) => a.id === who.textSound!.sound))
  assert.equal(usesOf(findUses(p), 'asset', 'blip').length, 1); assert.equal(usesOf(findUses(p), 'asset', 'rain').length, 1)
})
