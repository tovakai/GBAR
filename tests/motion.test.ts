/** Waves, colour cycling, moving text and walking: the preview and mGBA agree in every frame. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, convertPicture, decodePng, encodePng, hex15, loadProject, migrations, type ColorCycle, type Command, type Project, type Rgba } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `m${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames })
/** Stripes of one colour each on a field that is scaled into many shades. */
const STRIPES = ['#f80000', '#00f800', '#0000f8', '#f8f800'], RIVER: ColorCycle = { colors: STRIPES, frames: 4 }
function art(width: number, height: number, color: (x: number, y: number) => [number, number, number]): Rgba {
  const data = new Uint8Array(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...color(x, y), 255], (y * width + x) * 4); return { width, height, data } }
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
const river = art(240, 160, (x, y) => y > 60 && y < 100 ? rgb(STRIPES[(x >> 3) % 4]!) : [x, y, (x * 3 + y * 5) & 255])
const files = new Map([['river', encodePng(river)]])
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; p.scenes[0]!.commands = [cmd('textSpeed', { speed: 0 }), ...commands]; p.meta.startScene = p.scenes[0]!.id
  p.assets.push({ id: 'river', name: 'River', file: 'river', kind: 'picture', dither: true, colors: 239, cycles: [structuredClone(RIVER)] }); edit?.(p); return p }
const build = (p: Project) => compile(p, { readAsset: async (f) => files.get(f) ?? nodeFS(demoDir).read(f) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const who = base.characters[0]!, pic = 'empty_street'
const cut = (picture = pic) => cmd('background', { picture, transition: 'cut', keepCharacters: true }), show = () => cmd('showCharacter', { character: who.id, expression: who.expressions[0]!.id })
const shot = (pl: Player, name: string) => { pl.shot(name); return Buffer.from(pl.shots.at(-1)!.rgba) }
const film = (pl: Player, frames: number, name: string, every = 1, k = 0) => { const from = pl.shots.length; for (let i = 0; i < frames; i++) { pl.frame(k); if (i % every === 0) pl.shot(`${name} ${i}`) } return pl.shots.slice(from).map((s) => Buffer.from(s.rgba)) }
async function same(pl: Player, lag = 1) {
  const got = await replay(pl); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); const end = got.at(-1)!; assert.ok(end.vblank < 68, `${end.vblank} lines`); assert.ok(end.lag <= lag, `${end.lag} dropped`); return end }
const row = (b: Buffer, y: number) => b.subarray(y * 960, y * 960 + 960), px = (b: Buffer, x: number, y: number) => b.readUInt32LE((y * 240 + x) * 4)
/** By how much line y of `b` is moved against `a`; null if it is not moved as a whole. */
function moved(a: Buffer, b: Buffer, y: number): number | null {
  let found: number | null = null
  for (const d of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8]) { let ok = true; for (let x = 8; x < 232 && ok; x++) ok = px(b, x, y) === px(a, x + d, y); if (ok) { found = d; break } }
  return found }

test('waves: lines move, by no more than asked, edges stay filled, text and characters stay straight', async () => {
  for (const kind of ['waves', 'torn']) for (const [size, speed, strength] of [['small', 'fast', 8], ['medium', 'medium', 3], ['large', 'slow', 5]] as const) {
    const pl = await begin(game([cut('river'), cmd('colorCycle', { speed: 'stopped' }), show(), cmd('narration', { text: 'The room breathes.', noWait: true }), wait(10), cmd('waves', { kind, strength, size, speed, frames: 20 }), wait(80), cmd('waves', { kind: 'none', frames: 20 }), wait(90)]))
    pl.frame(0, 10); const still = shot(pl, 'still'); film(pl, 30, `${kind} starts`, 3); const on = film(pl, 30, kind, 2)
    const all = on.flatMap((b) => Array.from({ length: 20 }, (_, y) => moved(still, b, y))), seen = all.map((v) => { assert.notEqual(v, null, `${kind}: a line is not only moved`); return Math.abs(v!) })
    assert.ok(Math.max(...seen) <= strength && Math.max(...seen) >= strength - 2, `${kind} ${strength}: ${Math.max(...seen)}`); assert.ok(new Set(all).size > 2)
    for (const b of on) assert.ok(b.subarray(125 * 960, 150 * 960).equals(still.subarray(125 * 960, 150 * 960)), 'text stays')
    film(pl, 70, `${kind} ends`, 5); assert.ok(shot(pl, 'over').equals(still), 'nothing stays behind'); await same(pl)
  }
})

test('waves together with everything: a transition of every kind, shaking, filters, weather, flash and typing', async () => {
  const pl = await begin(game([cut(), show(), cmd('waves', { strength: 6, frames: 0 }), cmd('weather', { kind: 'snow' }), cmd('filter', { look: 'sepia', frames: 60 }), cmd('textSpeed', { speed: 1 }), cmd('narration', { text: 'All of it at once, {shake on}shaking{shake off} and {garble 50}unreadable{garble off}, line after line of it.', noWait: true }),
    cmd('shake', { strength: 4, frames: 50, target: 'everything' }), wait(60), cmd('flash', { frames: 12 }), wait(20), ...['fade', 'pixels', 'wipe', 'curtain', 'box'].map((transition) => cmd('background', { picture: 'river', transition, keepCharacters: true })), wait(20)]))
  film(pl, 420, 'together', 3); const end = await same(pl); console.log(`motion: everything together, longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
})

test('waves on a map: at most 4 pixels, both edges filled while walking, kept in a saved game', async () => {
  const m = base.maps.find((x) => x.id === 'street')!, p = game([cmd('changeMap', { map: m.id, x: 12, y: 4, transition: 'cut' }), cmd('waves', { strength: 4, speed: 'fast', frames: 0 }), cmd('saveGame', { slot: 1 }), cmd('enterExploration')], (q) => { const s = q.maps.find((x) => x.id === m.id)!; s.onEnter = []; s.objects = [] })
  const calm = structuredClone(p); calm.scenes[0]!.commands = calm.scenes[0]!.commands.filter((c) => c.type !== 'waves')
  const a = await begin(p), b = await begin(calm); let most = 0
  for (const k of [0, KEY.LEFT, KEY.RIGHT]) for (let i = 0; i < 90; i++) {
    a.frame(k); b.frame(k); if (i % 5) continue
    const [x, y] = [shot(a, `wavy ${k} ${i}`), shot(b, `calm ${k} ${i}`)]
    if (i > 20) for (let l = 0; l < 30; l++) { const d = moved(y, x, l); if (row(y, l).every((v, j) => v === row(y, l)[j % 4])) continue; assert.notEqual(d, null, `line ${l}`); most = Math.max(most, Math.abs(d!)) } // rows of bricks at the top
    for (const l of [3, 40, 90, 150]) { assert.notEqual(px(x, 0, l), 0xff000000); assert.notEqual(px(x, 239, l), 0xff000000) }
  }
  assert.ok(most >= 3 && most <= 4, `${most}`); await same(a)
  const q = structuredClone(p); q.scenes.push({ id: 'again', name: 'Again', commands: [cmd('loadGame', { slot: 1 })] }); q.meta.startScene = 'again'; const lo = await begin(q, a.sim.sram()); lo.frame(0, 40); const two = film(lo, 20, 'loaded', 10); assert.ok(!row(two[0]!, 8).equals(row(two[1]!, 8)), 'still waving after loading'); await same(lo)
})

test('colour cycling: the chosen colours take turns in order, everything else keeps its colours', async () => {
  const c = convertPicture(river, 239, true, STRIPES.map(hex15)); assert.ok(c.palette.length <= 240); assert.deepEqual(c.palette.slice(-4), STRIPES.map(hex15)); for (let x = 0; x < 240; x++) assert.equal(c.preview[80 * 240 + x], hex15(STRIPES[(x >> 3) % 4]!))
  const pl = await begin(game([cut('river'), cmd('narration', { text: 'The river.', noWait: true }), wait(44), cmd('colorCycle', { speed: 'slow' }), wait(40), cmd('colorCycle', { speed: 'fast', backwards: true }), wait(40), cmd('filter', { look: 'inverted', frames: 0 }), wait(20), cmd('filter', { look: 'none', frames: 0 }), cmd('colorCycle', { speed: 'stopped' }), wait(40), cut(), wait(20)]))
  const which = (b: Buffer, x = 4) => STRIPES.findIndex((s) => hex15(s) === (b[(80 * 240 + x) * 4]! >> 3 | b[(80 * 240 + x) * 4 + 1]! >> 3 << 5 | b[(80 * 240 + x) * 4 + 2]! >> 3 << 10)), turns = (l: Buffer[]) => l.map((b) => which(b)).filter((v, i, a) => v !== a[i - 1])
  while (pl.sim.debug().picture === 0xffff) pl.frame(0); // the picture is unpacked first
  pl.frame(0, 4); const normal = film(pl, 36, 'normal'), order = turns(normal); assert.ok(order.length >= 9 && order.length <= 10, `${order}`); order.forEach((v, i) => { if (i) assert.equal(v, (order[i - 1]! + 3) % 4, 'each colour moves on to the next place') })
  for (const b of normal) { for (let x = 4; x < 240; x += 8) assert.equal(which(b, x), (which(b) + (x >> 3)) % 4); assert.ok(b.subarray(0, 60 * 960).equals(normal[0]!.subarray(0, 60 * 960))) }
  film(pl, 8, 'change'); assert.ok([4, 5].includes(turns(film(pl, 32, 'slow')).length)); film(pl, 8, 'change'); const back = turns(film(pl, 28, 'backwards')); assert.ok(back.length >= 13); back.forEach((v, i) => { if (i) assert.equal(v, (back[i - 1]! + 1) % 4) })
  film(pl, 30, 'inverted'); const stop = film(pl, 20, 'stopped'); assert.ok(stop.at(-1)!.equals(stop.at(-5)!)); film(pl, 30, 'another picture', 3); await same(pl)
})

test('colour cycling on a map reaches every palette of the tileset', async () => {
  const ground = base.maps.find((m) => m.id === 'street')!, image = art(64, 16, (x, y) => x < 16 ? rgb(STRIPES[(y >> 2)]!) : x < 32 ? (y < 8 ? rgb(STRIPES[x >> 2 & 1]!) : [x * 7 % 256, y * 12, 90]) : [x * 3, y * 15, 200 - x]); files.set('water', encodePng(image))
  const pl = await begin(game([cmd('changeMap', { map: ground.id, x: 12, y: 4, transition: 'cut' }), cmd('weather', { kind: 'none' }), cmd('filter', { look: 'night', frames: 30 }), wait(80)], (p) => {
    p.assets.push({ id: 'water', name: 'Water', file: 'water', kind: 'tileset', cycles: [{ colors: STRIPES, frames: 6 }] }); const m = p.maps.find((x) => x.id === ground.id)!; m.tileset = 'water'; m.patches = []; m.objects = []; m.onEnter = []; m.layers.detail = m.layers.detail.map((r) => r.map(() => -1)); m.layers.foreground = m.layers.detail; m.layers.ground = m.layers.ground.map((r, y) => r.map((_, x) => (x + y) % 3)) }))
  const l = film(pl, 90, 'water', 2); assert.ok(new Set(l.slice(-24).map((b) => b.toString('latin1'))).size === 4, 'four different views, over and over'); await same(pl)
})

test('text: shaking and wrong letters go on while the story does, and plain letters never move', async () => {
  const plain = 'Nothing here moves. ', pl = await begin(game([cut(), cmd('narration', { text: `${plain}{shake on}But this does{shake off},\n{garble 100}and nobody can read this{garble off} again.`, noWait: true }), wait(60), cmd('narration', { text: ' More {shake on}{garble 40}{color accent}of it', append: true }), cmd('choice', { options: [{ text: 'One', condition: null, commands: [] }, { text: 'Two', condition: null, commands: [] }] }), wait(20), cmd('narration', { text: 'Calm.' })]))
  const l = film(pl, 50, 'text'), box = base.meta.ui.box, top = box.y * 8 + box.padY, left = box.x * 8 + box.padX, lh = 14
  const part = (b: Buffer, x0: number, x1: number, y0: number, y1: number) => Buffer.concat(Array.from({ length: y1 - y0 }, (_, y) => b.subarray(((y0 + y) * 240 + x0) * 4, ((y0 + y) * 240 + x1) * 4)))
  const still = l.slice(12).map((b) => part(b, left, left + 80, top, top + lh)); assert.ok(still.every((b) => b.equals(still[0]!)), 'plain letters stay')
  const views = (f: (b: Buffer) => Buffer) => new Set(l.slice(12).map((b) => f(b).toString('latin1'))).size; assert.ok(views((b) => part(b, left + 110, left + 190, top, top + lh)) > 5); assert.ok(views((b) => part(b, left, left + 120, top + lh, top + 2 * lh)) > 5)
  film(pl, 40, 'more', 3); pl.tap(KEY.A); film(pl, 30, 'menu', 2); pl.tap(KEY.A); film(pl, 40, 'calm', 2); await same(pl)
})

test('shaking only the text, and text and picture as one', async () => {
  const pl = await begin(game([cut(), cmd('narration', { text: 'Hold on to something.', noWait: true }), wait(10), cmd('shake', { target: 'text', strength: 3, frames: 30 }), wait(40), cmd('shake', { target: 'everything', strength: 5, frames: 30 }), wait(50)]))
  pl.frame(0, 10); const still = shot(pl, 'still'), top = (b: Buffer) => b.subarray(0, 100 * 960), a = film(pl, 28, 'text'); assert.ok(a.slice(2).every((b) => top(b).equals(top(still)))); assert.ok(a.filter((b) => !b.equals(still)).length > 20)
  film(pl, 16, 'between'); const b = film(pl, 20, 'everything'); assert.ok(b.filter((x) => !top(x).equals(top(still))).length > 14); pl.frame(0, 20); assert.ok(shot(pl, 'over').equals(still)); await same(pl)
})

const sheet = decodePng(await nodeFS(demoDir).read('assets/walk_player.png'))
test('walking: one step for each cell at every speed, at once, with the other foot next time', async () => {
  for (const speed of [1, 2, 4]) {
    const m = base.maps.find((x) => x.id === 'street')!, pl = await begin(game([cmd('changeMap', { map: m.id, x: 4, y: 4, direction: 'down', transition: 'cut' }), cmd('enterExploration')], (p) => { p.meta.player.speed = speed; const s = p.maps.find((x) => x.id === m.id)!; s.onEnter = []; s.objects = [] }))
    // The camera is at the left edge up to x = 7, so the player moves over a map that stands still.
    pl.free(); const frames: string[] = []
    // Which of the three pictures is drawn is read from the walking sheet itself.
    const poses = [0, 1, 2].map((f) => Array.from({ length: 32 * 16 }, (_, i) => { const o = ((64 + (i >> 4)) * 48 + f * 16 + (i & 15)) * 4; return sheet.data[o + 3]! ? [0, 1, 2].map((k) => sheet.data[o + k]! >> 3).join() : '' }))
    const pose = (b: Buffer, x: number) => poses.findIndex((p) => p.every((v, i) => { if (!v) return true; const o = ((4 * 16 - 16 + (i >> 4)) * 240 + x + (i & 15)) * 4; return [0, 1, 2].every((k) => Math.abs((b[o + k]! >> 3) - Number(v.split(',')[k])) <= 1) }))
    pl.frame(KEY.RIGHT, 1); pl.frame(0, 20); let x = 5 * 16; assert.equal(pose(shot(pl, 'standing'), x), 0); const per = 16 / speed
    for (let cell = 0; cell < 2; cell++) { pl.frame(KEY.RIGHT); for (let i = 0; i < per; i++) { pl.frame(0); x += speed; frames.push(String(pose(shot(pl, `${speed} ${cell} ${i}`), x))) } pl.frame(0, 6); assert.equal(pose(shot(pl, 'stands again'), x), 0) }
    const half = per / 2; assert.equal(frames.join(''), '2'.repeat(half) + '0'.repeat(half) + '1'.repeat(half) + '0'.repeat(half), `${speed} pixels`); await same(pl)
  }
})

test('controls: the newest direction wins, also when pressed between two cells; A is not lost there', async () => {
  const m = base.maps.find((x) => x.id === 'street')!, setup = (p: Project) => { const s = p.maps.find((x) => x.id === m.id)!; s.onEnter = []; s.objects = [{ id: 'post', name: 'Post', x: 9, y: 3, width: 1, height: 1, pages: [{ id: 'q', condition: null, sheet: null, direction: 'down', trigger: 'action', solid: true, facePlayer: false, movement: 'still', speed: 1, commands: [cmd('setVariable', { variable: p.variables[0]!.id, value: 7 })] }] }] }
  const go = async () => { const pl = await begin(game([cmd('changeMap', { map: m.id, x: 6, y: 3, direction: 'down', transition: 'cut' }), cmd('enterExploration')], setup)); pl.free(); return pl }, at = (pl: Player) => { const d = pl.sim.debug(); return [d.x, d.y] }
  const a = await go(); a.frame(KEY.LEFT, 3); a.frame(KEY.LEFT | KEY.DOWN, 10); a.frame(0, 12); assert.deepEqual(at(a), [5, 4], 'turned down at the next cell'); a.shot('turned'); await same(a)
  const b = await go(); b.frame(KEY.LEFT, 2); b.frame(KEY.LEFT | KEY.DOWN, 2); b.frame(KEY.LEFT, 8); b.frame(0, 12); assert.deepEqual(at(b), [4, 3], 'a direction let go of again is forgotten')
  const c = await go(); c.frame(KEY.RIGHT, 10); c.frame(0, 1); c.frame(KEY.A, 2); assert.notEqual(c.get(c.project.variables[0]!.id), 7); c.frame(0, 12); assert.deepEqual(at(c), [8, 3]); assert.equal(c.get(c.project.variables[0]!.id), 7, 'used on arrival'); c.shot('used'); await same(c)
})

test('what cannot be combined or does nothing is said; older projects open', async () => {
  const said = async (list: Command[], edit?: (p: Project) => void) => (await build(game(list, edit))).diagnostics.filter((d) => d.at.command?.startsWith('m') || d.at.kind === 'asset').map((d) => d.message).join('|')
  const waves = (strength: number) => cmd('waves', { strength, frames: 0 })
  assert.match(await said([cut(), waves(6), cmd('shake', { strength: 4, frames: 20 })]), /Waves of 6 and shaking of 4 pixels together .* 8 pixels/); assert.equal(await said([cut(), waves(4), cmd('shake', { strength: 4, frames: 20 }), wait(30), waves(8)]), ''); assert.match(await said([cmd('shake', { strength: 4, frames: 20 }), wait(10), waves(8)]), /Waves of 8/); assert.equal(await said([waves(8), cmd('shake', { strength: 4, frames: 20, target: 'text' })]), '')
  assert.match(await said([cmd('flash', { frames: 20 }), wait(5), cmd('fade')]), /still has 15 frames to go/); assert.equal(await said([cmd('flash', { frames: 20 }), wait(20), cmd('fade')]), ''); assert.match(await said([cmd('fade', { direction: 'out' }), cmd('flash')]), /cannot be seen/)
  assert.match(await said([cmd('colorCycle')], (p) => { for (const a of p.assets) { if ('cycles' in a) delete a.cycles; if ('animations' in a) delete a.animations } }), /No picture or tileset has cycling colours/)
  assert.match(await said([cut('river')], (p) => { const a = p.assets.at(-1)!; if (a.kind === 'picture') a.cycles![0]!.colors.push('#123456') }), /#123456, which is nowhere in the picture/)
  assert.match(await said([cut('river')], (p) => { const a = p.assets.at(-1)!; if (a.kind === 'picture') a.cycles![0]!.colors.length = 1 }), /needs 2 to 16 colours/)
  assert.match(await said([cmd('narration', { text: '{shake}' })]), /must be \{shake on\}/); assert.match(await said([cmd('narration', { text: '{garble 200}' })]), /1 to 100 percent/); assert.match(await said([cmd('caption', { text: '{shake on}Big' })]), /only shake or change in dialogue/)
  const onMap = await build(game([cmd('changeMap', { map: 'street', x: 4, y: 4 })], (p) => { p.maps.find((m) => m.id === 'street')!.onEnter.push(waves(8)) })); assert.ok(onMap.diagnostics.some((d) => /On a map only 4 pixels/.test(d.message)))
  const old = new Map<string, any>([['project.json', { player: { sheet: 'hero', speed: 2 } }], ['assets.json', [{ kind: 'sheet', id: 'hero', frameTime: 5 }, { kind: 'sheet', id: 'x', frameTime: 7 }]], ['scenes/a.json', { commands: [{ id: 'i', type: 'if', then: [{ id: 's', type: 'shake', strength: 2 }] }] }]])
  migrations[12]!(old); assert.deepEqual(old.get('assets.json'), [{ kind: 'sheet', id: 'hero', stride: 10 }, { kind: 'sheet', id: 'x', stride: 8 }]); assert.equal(old.get('scenes/a.json').commands[0].then[0].target, 'picture')
})
