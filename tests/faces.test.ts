/** Expressions drawn in layers: eyes that blink, mouths that talk. Checked in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, FACE, compile, convertFace, drawFace, encodePng, findUses, loadProject, takePiece, toPixels, usesOf, type Command, type DrawnLayer, type ExpressionLayer, type Project, type Rgba } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `f${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames })
const show = (character: string, f = {}) => cmd('showCharacter', { character, expression: 'neutral', ...f }), say = (speaker: string, text: string, f = {}) => cmd('say', { speaker, text, ...f })
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; for (const a of p.assets) if ('cycles' in a) delete a.cycles
  p.scenes[0]!.commands = commands; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
const build = (p: Project, art: Record<string, Rgba> = {}) => compile(p, { readAsset: async (f) => (art[f] ? encodePng(art[f]) : nodeFS(demoDir).read(f)) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const film = (pl: Player, frames: number, name: string, k = 0) => Array.from({ length: frames }, (_, i) => { pl.frame(k); pl.shot(`${name} ${i}`); return Buffer.from(pl.shots.at(-1)!.rgba) })
/** The film in looks of a rectangle: 0 is the first look, every new one gets the next number. */
function looksOf(shots: Buffer[], [x, y, w, h]: number[]) {
  const all: string[] = []
  return shots.map((b) => { const k = Array.from({ length: h! }, (_, r) => b.subarray(((y! + r) * 240 + x!) * 4, ((y! + r) * 240 + x! + w!) * 4).toString('latin1')).join(''); if (!all.includes(k)) all.push(k); return all.indexOf(k) })
}
async function same(pl: Player) {
  const got = await replay(pl); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); const end = got.at(-1)!; assert.equal(end.error, 0); assert.ok(end.vblank < 68, `${end.vblank} lines`); assert.ok(end.lag <= 1, `${end.lag} dropped`); return end
}
// A figure of 80x120 stands at the centre with its feet at the lower edge: eyes and mouth within the screen.
const at = (x: number, y = 160) => ({ eyes: [x - 40 + 26, y - 120 + 41, 29, 11], mouth: [x - 40 + 34, y - 120 + 57, 14, 8] })
const box = (c: string, w: number, h: number): Rgba => { const v = parseInt(c, 16), data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([v >> 16, (v >> 8) & 255, v & 255, 255], i * 4); return { width: w, height: h, data } }

test('layers are drawn in order, and tiles are stored once for each look', () => {
  const body = box('406080', 32, 32), layers: DrawnLayer[] = [
    { x: 0, y: 0, moves: 'blinks', pictures: [null, box('ff0000', 8, 8), box('00ff00', 8, 8)] },
    { x: 24, y: 24, moves: 'talks', pictures: [null, box('0000ff', 8, 8)] }, { x: -4, y: 28, moves: 'no', pictures: [box('ffffff', 8, 8)] }]
  const c = convertFace(body, layers, false); assert.deepEqual([c.eyes, c.mouth, c.parts.map((p) => [p.by, p.tiles, p.data.length])], [3, 2, [[0, 1, 96], [1, 1, 64]]])
  const px = (i: Rgba, x: number, y: number) => [...i.data.subarray((y * i.width + x) * 4, (y * i.width + x) * 4 + 3)]
  const f = drawFace(body, layers, 2, 1); assert.deepEqual([px(f, 3, 3), px(f, 30, 30), px(f, 2, 29), px(f, 5, 29)], [[0, 255, 0], [0, 0, 255], [255, 255, 255], [64, 96, 128]])
  // Eyes and mouth in the same tile depend on both.
  const both = convertFace(body, [{ ...layers[0]!, pictures: [null, box('ff0000', 4, 4)] }, { ...layers[1]!, x: 4, y: 4, pictures: [null, box('0000ff', 4, 4)] }], false)
  assert.deepEqual(both.parts.map((p) => [p.by, p.tiles, p.data.length / 32]), [[2, 1, 4]])
  // Dithered pictures keep still around what moves.
  const noisy = box('406080', 32, 32); for (let i = 0; i < 1024; i++) noisy.data[i * 4] = (i * 73) % 256
  assert.deepEqual(convertFace(noisy, [layers[0]!], true).parts.map((p) => p.tiles), [1])
})

test('random layers: every look is exactly the picture drawn', () => {
  let s = 5; const r = (k: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 16) % k }, colors = ['ff0000', '00ff00', '0000ff', 'ffff00', '00ffff', 'ff00ff', 'ffffff', '000000']
  const scrap = (w: number, h: number) => { const b = box(colors[r(8)]!, w, h); for (let i = 0; i < w * h; i++) if (!r(3)) b.data[i * 4 + 3] = 0; else if (!r(3)) b.data.set(box(colors[r(8)]!, 1, 1).data, i * 4); return b }
  let split = 0, joined = 0
  for (let k = 0; k < 400; k++) {
    const body = scrap(16 + r(80), 16 + r(100)), layers = Array.from({ length: 1 + r(6) }, (): DrawnLayer => ({ x: r(body.width) - 4, y: r(body.height) - 4, moves: (['blinks', 'talks', 'no'] as const)[r(3)]!, pictures: Array.from({ length: 1 + r(4) }, (_, i) => (!i && r(2) ? null : scrap(1 + r(40), 1 + r(30)))) }))
    const c = convertFace(body, layers, false); if (c.parts.length > 1) split++; else if (c.parts[0]?.by === 2) joined++
    assert.ok(c.parts.every((p) => p.runs.length <= FACE.runs))
    for (let e = 0; e < c.eyes; e++) for (let m = 0; m < c.mouth; m++) {
      const tiles = Uint8Array.from(c.tiles)
      for (const p of c.parts) { let from = (p.by === 0 ? e : p.by === 1 ? m : e * c.mouth + m) * p.tiles * 32; for (const [a, l] of p.runs) { tiles.set(p.data.subarray(from, from + l * 32), a * 32); from += l * 32 } }
      const want = toPixels(drawFace(body, layers, e, m), true), got = new Int32Array(c.width * c.height).fill(-1)
      for (const q of c.pieces) { const d = 8 << q.size; for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) { const v = (tiles[(q.tile + (y >> 3) * (d >> 3) + (x >> 3)) * 32 + (y & 7) * 4 + ((x & 7) >> 1)]! >> ((x & 1) * 4)) & 15; if (v) got[(q.y + y) * c.width + q.x + x] = c.palette[v]! } }
      for (let y = 0; y < body.height; y++) for (let x = 0; x < body.width; x++) if (got[y * c.width + x] !== want[y * body.width + x]) assert.fail(`picture ${k}, look ${e}/${m}, at ${x},${y}`)
    }
  }
  assert.ok(split > 20 && joined > 0, `${split} apart, ${joined} together`)
})

test('four big faces at once, with rain, waves and a song', async () => {
  const big = (i: number) => { const c = box('406080', 96, 128); for (let k = 0; k < 96 * 128; k++) c.data[k * 4] = (k * (i + 3)) % 128; return c }, part = (v: string) => box(v, 72, 40)
  const art: Record<string, Rgba> = { 'assets/e.png': part('ffe0c0'), 'assets/m.png': part('a02020'), ...Object.fromEntries([0, 1, 2, 3].map((i) => [`assets/b${i}.png`, big(i)])) }
  const p = game([cmd('textSpeed', { speed: 3 }), cmd('playMusic', { music: base.assets.find((a) => a.kind === 'music')!.id }), cmd('background', { picture: 'empty_street', transition: 'cut' }), ...[0, 1, 2, 3].map((i) => show(`c${i}`, { position: 'custom', x: 40 + i * 53, y: 160 })),
    cmd('weather', { kind: 'rain', amount: 'heavy' }), cmd('waves', { strength: 3 }), ...[0, 1, 2, 3].map((i) => say(`c${i}`, 'Somebody says a whole lot of words here.', { noWait: true })), wait(600)], (q) => {
    q.assets.push(...['e', 'm', 'b0', 'b1', 'b2', 'b3'].map((id) => ({ id, name: id, file: `assets/${id}.png`, kind: 'sprite' as const, dither: false })))
    q.characters.push(...[0, 1, 2, 3].map((i) => ({ id: `c${i}`, name: `C${i}`, displayName: `C${i}`, color: '#ffffff', expressions: [{ id: 'neutral', name: 'neutral', asset: `b${i}`, layers: [{ asset: '', x: 12, y: 10, moves: 'blinks' as const, others: ['e', 'm', 'e'] }, { asset: '', x: 12, y: 60, moves: 'talks' as const, others: ['m', 'e'] }] }] })))
  })
  const pl = await Player.start(p, await build(p, art)); for (let i = 0; i < 60; i++) { pl.frame(0, 11); pl.shot(`four ${i}`) }
  const end = await same(pl); console.log(`faces: four at once, longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
})

test('eyes blink now and then, and nothing else moves', async () => {
  const pl = await begin(game([show('mira'), wait(1000)])); pl.frame(0, 40)
  const shots = film(pl, 620, 'eyes'), eyes = looksOf(shots, at(120).eyes), starts = eyes.flatMap((v, i) => (v && !eyes[i - 1] ? [i] : []))
  assert.ok(starts.length >= 2 && starts.length <= 7, `${starts.length} blinks`); assert.equal(Math.max(...eyes), 2)
  for (const s of starts.slice(0, -1)) { const end = eyes.indexOf(0, s); assert.ok(end - s >= 9 && end - s <= 18, `${end - s} frames`); assert.deepEqual([...new Set(eyes.slice(s, end))], [1, 2]) }
  assert.equal(Math.max(...looksOf(shots, at(120).mouth)), 0); await same(pl)
})

test('only the speaker talks, only while letters appear', async () => {
  const pl = await begin(game([cmd('textSpeed', { speed: 3 }), show('mira', { position: 'left' }), show('ake', { position: 'right' }), say('mira', 'These are quite a few words.{pause 40} And more.'), say('ake', 'Yes.'), cmd('narration', { text: 'Nobody says this line aloud.' }), wait(60)]))
  pl.frame(0, 4); const shots = film(pl, 280, 'mira'), xs = [60, 180], [a, b] = xs.map((x) => looksOf(shots, at(x).mouth)) as [number[], number[]]
  assert.equal(Math.max(...a), 2); assert.equal(Math.max(...b), 0); const shut = a.at(-1)!; assert.ok(a.slice(-40).every((v) => v === shut), 'closed when the line is out')
  const quiet = a.join('').match(new RegExp(`${shut}{30,}`, 'g')) ?? []; assert.ok(quiet.length >= 2, 'closed in the pause as well')
  pl.frame(1); const next = film(pl, 30, 'ake'); assert.equal(Math.max(...looksOf(next, at(60).mouth)), 0); assert.ok(Math.max(...looksOf(next, at(180).mouth)) > 0)
  pl.frame(0, 20); pl.frame(1); pl.frame(0, 2); const last = film(pl, 60, 'narration'); for (const x of xs) assert.equal(Math.max(...looksOf(last, at(x).mouth)), 0)
  await same(pl)
})

test('faces keep to their tiles through changes, flickering, effects and animated tiles', async () => {
  const map = base.maps[0]!
  const pl = await begin(game([cmd('textSpeed', { speed: 2 }), cmd('changeMap', { map: map.id, x: 5, y: 5, transition: 'cut' }), show('mira', { position: 'left' }), show('ake', { position: 'right' }), cmd('weather', { kind: 'rain', amount: 'heavy' }),
    cmd('characterFlicker', { character: 'mira', how: 'between expressions', expression: 'smile', frames: 0 }), say('mira', 'One two three four five six.', { noWait: true }), cmd('expression', { character: 'mira', expression: 'worried' }), cmd('expression', { character: 'ake', expression: 'smile' }), say('ake', 'Seven eight nine ten.', { noWait: true }), cmd('filter', { look: 'sepia', frames: 20 }), wait(400)]))
  for (let i = 0; i < 60; i++) { pl.frame(0, 7); pl.shot(`busy ${i}`) }
  await same(pl)
})

test('a saved game comes back with its faces', async () => {
  const first = [show('ake', { position: 'right' }), wait(20), cmd('saveGame')], p = game([cmd('loadGame', { failed: first }), wait(700)]), names = (await build(p)).report!.assets.flatMap((a) => a.name ?? [])
  assert.ok(names.includes('Åke: neutral'), names.join())
  const a = await begin(p); a.frame(0, 60); a.shot('saved'); await same(a)
  const b = await begin(p, a.sim.sram()); b.frame(0, 40); const shots = film(b, 320, 'loaded'), eyes = looksOf(shots, at(180).eyes); assert.equal(Math.max(...eyes), 2); assert.ok(shots[0]!.equals(Buffer.from(a.shots[0]!.rgba))); await same(b)
})

test('mistakes in layers are named, and everything they use is known', async () => {
  const layer = (f: Partial<ExpressionLayer>): ExpressionLayer => ({ asset: 'ake_mouth_small', x: 10, y: 10, moves: 'no', others: [], ...f })
  const say1 = async (l: ExpressionLayer[]) => (await build(game([show('ake')], (p) => { p.characters.find((c) => c.id === 'ake')!.expressions[0]!.layers = l }))).diagnostics.filter((d) => /layer/.test(d.message)).map((d) => `${d.severity}: ${d.message} @${d.at.kind}`)
  assert.deepEqual(await say1([layer({})]), [])
  for (const [l, want] of [[layer({ asset: '' }), /^warning: Åke: neutral, layer 1 shows nothing/], [layer({ moves: 'blinks' }), /^warning: .*does not blink/], [layer({ moves: 'talks', others: [''] }), /^error: .*not chosen/], [layer({ asset: 'gone' }), /^error: .*missing character sprite "gone"/],
    [layer({ asset: 'tiles' }), /^error: .*is not a character sprite/], [layer({ x: 75 }), /^warning: .*cut off/], [layer({ x: 1.5 }), /^error: .*needs a place/], [layer({ moves: 'blinks', others: Array(5).fill('ake_mouth_wide') }), /^error: .*the limit is 4/]] as const) {
    const got = await say1([l]); assert.equal(got.length, 1, got.join('; ')); assert.match(got[0]!, want); assert.match(got[0]!, /@character$/)
  }
  const piece = takePiece(game([show('ake')]), { kind: 'scene', id: base.scenes[0]!.id }, 'Åke'); for (const a of ['ake_neutral', 'ake_eyes_closed', 'ake_mouth_wide']) assert.ok(piece.project.assets.some((x) => x.id === a), a)
  const found = findUses(game([])); assert.match(usesOf(found, 'asset', 'ake_eyes_closed')[0]!.what, /^Åke: neutral, layer$/)
})
