/** Compressed pictures: nothing is lost, the old one stays until the new one is complete, and the pace is kept. In mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, compile, convertPicture, emptyPage, encodePng, loadProject, squeeze, unsqueeze, type Command, type Project, type Rgba } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0, seed = 7
const r = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % k }
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `p${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames }), cut = (picture: string, f = {}) => cmd('background', { picture, transition: 'cut', keepCharacters: true, ...f })
/** Like a photograph: soft colours with grain, and no two tiles the same. `grain` decides how well it can be compressed. */
function photo(shift: number, grain: number): Rgba {
  const data = new Uint8Array(240 * 160 * 4)
  for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) { const g = r(grain + 1) * 8; data.set([(x + shift) & 0xF8, Math.min(255, (y * 1.5 + g) & 0xF8), (((x * 3 + y * 5 + shift) >> 3) & 0xF8) + g & 0xF8, 255], (y * 240 + x) * 4) }
  return { width: 240, height: 160, data }
}
const art: Record<string, Rgba> = { 'assets/soft.png': photo(0, 0), 'assets/soft2.png': photo(90, 0), 'assets/grain.png': photo(30, 1), 'assets/noise.png': { width: 240, height: 160, data: Uint8Array.from({ length: 153600 }, (_, i) => (i % 4 === 3 ? 255 : r(256))) } }
const names = Object.keys(art).map((f) => f.slice(7, -4))
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; for (const a of p.assets) if ('cycles' in a) delete a.cycles
  p.assets.push(...names.map((id) => ({ id, name: id, file: `assets/${id}.png`, kind: 'picture' as const, dither: false, colors: 200 })))
  p.scenes[0]!.commands = commands; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
const build = (p: Project) => compile(p, { readAsset: async (f) => (art[f] ? encodePng(art[f]) : nodeFS(demoDir).read(f)) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const film = (pl: Player, frames: number, name: string) => Array.from({ length: frames }, (_, i) => { pl.frame(0); pl.shot(`${name} ${i}`); return Buffer.from(pl.shots.at(-1)!.rgba) })
async function same(pl: Player, lag = 1) {
  const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); const end = got.at(-1)!; assert.equal(end.error, 0); assert.ok(end.vblank < 68, `${end.vblank} lines`); assert.ok(end.lag <= lag, `${end.lag} dropped`); return end
}

test('squeezing and back gives the same bytes', () => {
  for (let k = 0; k < 400; k++) {
    const size = r(k < 30 ? 12 : 3000), kinds = 1 + r(k % 3 ? 4 : 256), b = new Uint8Array(size)
    for (let i = 0; i < size;) { const l = Math.min(size - i, 1 + r(r(6) ? 12 : 900)), back = r(Math.min(i, 400) + 1); if (back && r(3)) for (let e = i + l; i < e; i++) b[i] = b[i - back]!; else for (let e = i + l; i < e; i++) b[i] = r(kinds) }
    assert.deepEqual(unsqueeze(squeeze(b), size), b, `case ${k}`)
  }
  for (const size of [14, 15, 16, 270, 271, 5000]) { const noise = Uint8Array.from({ length: size }, () => r(256)); assert.deepEqual(unsqueeze(squeeze(noise), size), noise); assert.deepEqual(unsqueeze(squeeze(new Uint8Array(size)), size), new Uint8Array(size)) }
  const flat = squeeze(new Uint8Array(38400)); assert.ok(flat.length < 400, `${flat.length} bytes`)
})

test('tiles are numbered from the top down, which the copy after VBlank relies on', () => {
  for (const i of Object.values(art)) { let next = 0; for (const e of convertPicture(i, 200, true).map) { assert.ok((e & 1023) <= next); if ((e & 1023) === next) next++ } }
})

test('the old picture stays until the new one is complete, which then is exactly itself', async () => {
  const order = ['soft', 'noise', 'soft2', 'grain', 'empty_street', 'soft'], p = game([...order.flatMap((x) => [cut(x), wait(20)]), wait(60)]), c = await build(p)
  const size = (id: string) => c.report!.assets.find((a) => a.id === id)!.bytes; assert.ok(size('soft') < 20000 && size('noise') > 38400, `${size('soft')} ${size('noise')}`)
  const pl = await begin(p), shots = film(pl, 150, 'pictures'), views = shots.filter((b, i) => !i || !b.equals(shots[i - 1]!))
  assert.equal(views.length, order.length + 1, 'black, and each picture once'); assert.ok(views[1]!.equals(views.at(-1)!)); await same(pl)
})

test('characters leave with the old picture, two changes at once are both right, and a fade hides the loading', async () => {
  const pl = await begin(game([cut('soft'), wait(5), cmd('showCharacter', { character: 'mira', expression: 'neutral' }), wait(20), cut('grain', { keepCharacters: false }), wait(30), cut('soft2'), cut('soft'), wait(30), cmd('background', { picture: 'grain', transition: 'fade' }), wait(20)]))
  const shots = film(pl, 170, 'change'), views = shots.filter((b, i) => !i || !b.equals(shots[i - 1]!)), at = (b: Buffer) => views.findIndex((v) => v.equals(b)), grain = shots.at(-1)!, soft = views[1]!
  const seen = views.slice(0, 8).map((v) => (v.equals(grain) ? 'grain' : v.equals(soft) ? 'soft' : v.subarray(0, 960 * 30).equals(soft.subarray(0, 960 * 30)) ? 'soft and somebody' : 'other')).filter((v, i, l) => v !== l[i - 1])
  assert.deepEqual(seen.slice(0, 6), ['other', 'soft', 'soft and somebody', 'grain', 'other', 'soft'], `${at(grain)}`); await same(pl)
  // The fade takes 16 + 2 + 16 frames, as it did without compression.
  const last = shots.findLastIndex((b) => b.equals(soft)), first = shots.findIndex((b, i) => i > last && b.equals(grain)); assert.ok(first - last <= 37, `${first - last} frames`)
})

test('big pictures keep the pace with music, rain, waves, faces and typing', async () => {
  const p = game([cmd('textSpeed', { speed: 1 }), cmd('playMusic', { music: base.assets.find((a) => a.kind === 'music')!.id }), cut('soft'), cmd('weather', { kind: 'rain', amount: 'heavy' }), cmd('waves', { strength: 4 }),
    ...[0, 1, 2, 3, 4, 5].flatMap((i) => [cmd('say', { speaker: 'mira', text: 'Quite a few words, for as long as it lasts.', noWait: true }), cmd('showCharacter', { character: 'mira', expression: i % 2 ? 'smile' : 'neutral', position: 'left' }), cmd('showCharacter', { character: 'ake', expression: 'neutral', position: 'right' }), cut(['grain', 'soft2', 'noise'][i % 3]!, i % 2 ? { transition: 'cut', keepCharacters: false } : {}), cmd('filter', { look: i % 2 ? 'sepia' : 'none', frames: 10 })]), wait(60)])
  const pl = await begin(p); film(pl, 420, 'busy'); const end = await same(pl, 2); /* as many as without compression */ console.log(`pictures: everything together, longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
})

test('a saved game comes back with its picture', async () => {
  const first = [cut('soft'), cmd('showCharacter', { character: 'ake', expression: 'neutral' }), wait(30), cmd('saveGame')], p = game([cmd('loadGame', { failed: first }), wait(500)])
  const a = await begin(p); a.frame(0, 60); a.shot('saved'); await same(a)
  const b = await begin(p, a.sim.sram()), shots = film(b, 60, 'loaded'); assert.ok(shots.at(-1)!.equals(Buffer.from(a.shots[0]!.rgba))); await same(b)
})

test('data that is there already is not stored twice', async () => {
  const twice = async (m: number) => { const p = game([wait(5)], (q) => { q.maps = Array.from({ length: m }, (_, i) => ({ ...structuredClone(base.maps[0]!), id: `m${i}`, name: `M${i}`, objects: [{ id: 'o', name: 'o', x: 1, y: 1, width: 1, height: 1, pages: [emptyPage()] }], onEnter: [] })) }); const c = await build(p); assert.ok(c.report, c.diagnostics[0]?.message); return c.report.sections.Maps! }
  const one = await twice(1), two = await twice(2); assert.ok(two - one < one * 0.8, `${one}, then ${two}`)
})
