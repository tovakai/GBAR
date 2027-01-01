/** Animated tiles: the right picture at the right time, in the preview and in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ANIMATION, COMMANDS, KEY, blockAnimations, compile, convertTileset, emptyMap, emptyProject, encodePng, migrations, toPixels, type Command, type GameMap, type Project, type Rgba, type TileAnimation } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `t${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const wait = (frames: number) => cmd('wait', { frames }), go = (x = 1, y = 1) => cmd('changeMap', { map: 'm', x, y, transition: 'cut' })
const COLS = 8, ROWS = 8
/** Every block looks different in each quarter; four colours to a block. */
const art: Rgba = { width: COLS * 16, height: ROWS * 16, data: new Uint8Array(COLS * ROWS * 1024) }
for (let y = 0; y < ROWS * 16; y++) for (let x = 0; x < COLS * 16; x++) {
  const b = (y >> 4) * COLS + (x >> 4), v = ((x & 15) * 7 + (y & 15) * 13 * (b % 5 + 1) + ((x & 15) * (y & 15) >> 2) + b) & 3
  art.data.set([(b * 24 + 8) % 256 & 248, v * 64, (b * 56 + v * 8) % 256 & 248, 255], (y * art.width + x) * 4)
}
/** Four greys at random, for maps with many blocks: no tile is like another. */
let grey = 1; const plain: Rgba = { ...art, data: new Uint8Array(art.data.length).fill(255) }
for (let i = 0; i < plain.data.length; i += 4) { grey = (Math.imul(grey, 1103515245) + 12345) & 0x7fffffff; plain.data.fill((grey >> 16 & 3) * 64, i, i + 3) }
const files: Record<string, Uint8Array> = { tiles: encodePng(art), plain: encodePng(plain) }
const run = (blocks: number[], frames = 6, width = 1, height = 1): TileAnimation => ({ blocks, frames, width, height })
function game(commands: Command[], animations: TileAnimation[], ground: (x: number, y: number) => number, edit?: (p: Project, m: GameMap) => void, w = 15, h = 10): Project {
  const p = emptyProject('Tiles'), m = emptyMap('m', 'Map', 'tiles'); m.width = w; m.height = h; const grid = (f: (x: number, y: number) => number) => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(x, y)))
  m.layers = { ground: grid(ground), detail: grid(() => -1), foreground: grid(() => -1) }; m.collision = grid(() => 0); p.maps = [m]; p.variables = [{ id: 'v', name: 'V', kind: 'flag', initial: 0 }]
  p.assets = [{ id: 'tiles', name: 'Tiles', file: 'tiles', kind: 'tileset', animations }]; p.scenes = [{ id: 'opening', name: 'Opening', commands: [cmd('textSpeed', { speed: 0 }), ...commands] }]; edit?.(p, m); return p
}
const build = async (p: Project) => { const r = await compile(p, { readAsset: async (f) => files[f]! }); return { ...r, diagnostics: r.diagnostics.filter((d) => !d.message.startsWith('No walking sheet')) } }
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const source = toPixels(art, true)
/** The block that is drawn in a cell of the screen, or -1. */
function block(rgba: ArrayLike<number>, cx: number, cy: number): number {
  for (let b = 0; b < COLS * ROWS; b++) {
    let ok = true
    for (let y = 0; y < 16 && ok; y++) for (let x = 0; x < 16 && ok; x++) { const o = ((cy * 16 + y) * 240 + cx * 16 + x) * 4, c = source[((Math.floor(b / COLS) * 16 + y) * art.width) + (b % COLS) * 16 + x]!; ok = (rgba[o]! >> 3) === (c & 31) && (rgba[o + 1]! >> 3) === (c >> 5 & 31) && (rgba[o + 2]! >> 3) === (c >> 10 & 31) }
    if (ok) return b
  }
  return -1
}
const film = (pl: Player, frames: number, name: string, every = 1, k = 0) => { const from = pl.shots.length; for (let i = 0; i < frames; i++) { pl.frame(k); if (i % every === 0) pl.shot(`${name} ${i}`) } return pl.shots.slice(from).map((s) => s.rgba) }
const turns = (l: ArrayLike<number>[], x: number, y: number) => l.map((b) => block(b, x, y)), changes = (l: number[]) => l.filter((v, i) => i && v !== l[i - 1]).length
async function same(pl: Player, lag = 0) { const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); const end = got.at(-1)!; assert.ok(end.vblank < 68, `${end.vblank} lines`); assert.ok(end.lag <= lag, `${end.lag} dropped`); return end }

test('pictures follow each other in order and time; several blocks, several timings, everything else stands still', async () => {
  // 0 → 1 → 2 → 1; two blocks wide and high from 8 on; 4 → 5 slower; the rest is still, also picture 1 where it is painted itself.
  const list = [run([0, 1, 2, 1]), run([16, 18, 20], 6, 2, 2), run([4, 5], 15)], cells: Record<string, number> = { '2,2': 0, '9,7': 0, '4,2': 16, '5,2': 17, '4,3': 24, '5,3': 25, '7,7': 4, '3,5': 1 }
  const pl = await begin(game([go(), wait(200)], list, (x, y) => cells[`${x},${y}`] ?? 40)); pl.frame(0, 12); const l = film(pl, 72, 'film')
  const a = turns(l, 2, 2), from = a.findIndex((v, i) => i && v === 0 && a[i - 1] === 1); assert.ok(from > 0); for (let i = 0; i < 48; i++) assert.equal(a[(from + i)]!, [0, 1, 2, 1][Math.floor(i / 6) % 4], `frame ${i}`)
  assert.deepEqual(turns(l, 9, 7), a, 'the same everywhere'); const big = turns(l, 4, 2); assert.equal(changes(big), changes(a)); assert.deepEqual([...new Set(big)].sort(), [16, 18, 20]); for (const [x, y, d] of [[5, 2, 1], [4, 3, 8], [5, 3, 9]] as const) assert.deepEqual(turns(l, x, y), big.map((b) => b + d))
  assert.ok([4, 5].includes(changes(turns(l, 7, 7)))); assert.ok(turns(l, 3, 5).every((b) => b === 1)); assert.ok(turns(l, 0, 0).every((b) => b === 40)); await same(pl)
})

test('Moving colours and tiles: slower, faster, backwards and stopped', async () => {
  const speed = (speed: string, backwards = false) => cmd('colorCycle', { speed, backwards }), pl = await begin(game([go(), wait(40), speed('slow'), wait(60), speed('fast', true), wait(60), speed('stopped'), wait(60), speed('normal'), wait(60)], [run([0, 1, 2], 4)], (x) => (x === 2 ? 0 : 40)))
  pl.frame(0, 4); const count = (name: string) => { const l = turns(film(pl, 48, name), 2, 2); pl.frame(0, 12); return [changes(l), l.filter((v, i) => i && v !== l[i - 1]).every((v, i, c) => !i || v === (c[i - 1]! + 1) % 3)] as const }
  pl.frame(0, 30); pl.frame(0, 8); const [slow, on] = count('slow'); assert.ok(slow >= 5 && slow <= 7 && on, `${slow}`); const [fast, forward] = count('fast'); assert.ok(fast >= 22 && !forward, `${fast}`); const [none] = count('stopped'); assert.ok(none <= 1); const [normal, again] = count('normal'); assert.ok(normal >= 11 && normal <= 13 && again, `${normal}`); await same(pl)
})

test('blocks put there later, pictures in between, a saved game and walking', async () => {
  const list = [run([0, 1, 2], 5), run([3, 6], 9)], p = game([go(), wait(10), cmd('changeTile', { map: 'm', layer: 'ground', x: 4, y: 4, tile: 0 }), wait(30), cmd('setVariable', { variable: 'v', value: 1 }), wait(30), cmd('background', { picture: '', transition: 'cut' }), wait(30), cmd('enterExploration', { transition: 'cut' }), cmd('saveGame', { slot: 1 }), wait(60)], list, () => 40, (q, m) => { m.patches = [{ id: 'q', name: 'Q', condition: { var: 'v' }, cells: [{ layer: 'ground', x: 6, y: 4, tile: 3 }] }] })
  const pl = await begin(p); pl.frame(0, 14); assert.ok(new Set(turns(film(pl, 20, 'changed'), 4, 4)).size === 3, 'Change tile'); pl.frame(0, 12); assert.ok(new Set(turns(film(pl, 20, 'variation'), 6, 4)).size === 2, 'variation'); const dark = film(pl, 20, 'picture'); assert.ok(dark.at(-1)!.every((v, i) => i % 4 === 3 || !v), 'nothing of it on a picture'); pl.frame(0, 14); assert.ok(new Set(turns(film(pl, 20, 'back'), 4, 4)).size === 3); await same(pl)
  const q = structuredClone(p); q.scenes.push({ id: 'again', name: 'Again', commands: [cmd('loadGame', { slot: 1 })] }); q.meta.startScene = 'again'; const lo = await begin(q, pl.sim.sram()); lo.frame(0, 40); const l = film(lo, 20, 'loaded'); assert.ok(new Set(turns(l, 4, 4)).size === 3 && new Set(turns(l, 6, 4)).size === 2); await same(lo)
  const w = await begin(game([go(3, 3), cmd('enterExploration')], list, (x, y) => [0, 3, 40, 41][(x * 3 + y) % 4]!, undefined, 40, 30)); w.frame(0, 20); for (const k of [KEY.RIGHT, KEY.DOWN, KEY.LEFT]) film(w, 120, `walk ${k}`, 4, k); await same(w)
})

test('a conversion shows exactly the pictures of the image, whatever is animated', () => {
  let seed = 3; const rnd = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % k }
  for (let t = 0; t < 60; t++) {
    // Few colours and small shapes, so that tiles repeat, also mirrored.
    const w = 6, h = 4, img: Rgba = { width: w * 16, height: h * 16, data: new Uint8Array(w * h * 1024) }, shapes = Array.from({ length: 5 }, () => Array.from({ length: 64 }, () => rnd(4))), put = Array.from({ length: w * h * 4 }, () => [rnd(5), rnd(4), rnd(3)] as const)
    for (let y = 0; y < h * 16; y++) for (let x = 0; x < w * 16; x++) { const [s, f, c] = put[(y >> 3) * w * 2 + (x >> 3)]!, v = shapes[s]![((f & 2 ? 7 - (y & 7) : y & 7) * 8) + (f & 1 ? 7 - (x & 7) : x & 7)]!; img.data.set([v * 64, c * 80, 40, v || c ? 255 : 0], (y * w * 16 + x) * 4) }
    const used = Array.from({ length: w * h }, (_, i) => i).filter(() => rnd(3)), runs = used.filter(() => !rnd(3)).map((b) => ({ blocks: [b, ...Array.from({ length: 1 + rnd(3) }, () => rnd(w * h))], frames: 1 + rnd(2) })), c = convertTileset(img, used, runs), px = toPixels(img, true)
    assert.equal(c.reducedTo, null); assert.equal(c.tiles.length, c.nTiles * 32); for (const g of c.moving) { assert.equal(g.data.length, g.count * g.steps * 32); assert.deepEqual(g.data.subarray(0, g.count * 32), c.tiles.subarray(g.first * 32, (g.first + g.count) * 32), 'the first picture is there from the beginning') }
    for (const [i, b] of used.entries()) { const r = runs.find((x) => x.blocks[0] === b); for (let s = 0; s < (r?.blocks.length ?? 1); s++) for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const e = c.meta[i + 1]![(y >> 3) * 2 + (x >> 3)]!, tile = e & 1023, g = c.moving.find((k) => tile >= k.first && tile < k.first + k.count), fx = e & 1024 ? 7 - (x & 7) : x & 7, fy = e & 2048 ? 7 - (y & 7) : y & 7
      const at = g ? ((s % g.steps) * g.count + tile - g.first) * 32 : tile * 32, v = (g ? g.data : c.tiles)[at + fy * 4 + (fx >> 1)]! >> (fx & 1) * 4 & 15, k = (r?.blocks ?? [b])[s]!, want = px[(Math.floor(k / w) * 16 + y) * w * 16 + (k % w) * 16 + x]!
      assert.equal(v ? c.palettes[e >> 12]![v] : -1, want, `image ${t}, block ${b}, picture ${s}`)
    } }
  }
})

test('the most that is allowed keeps the pace, also with rain, waves and walking', async () => {
  const blocks = Array.from({ length: 32 }, (_, i) => i), list = Array.from({ length: 8 }, (_, t) => run([t * 4, 32 + t * 4], t + 1, 4, 1)), look = (x: number, y: number) => blocks[(x + y * 5) % 32]!
  const p = game([go(3, 3), cmd('weather', { kind: 'rain', amount: 'heavy' }), cmd('waves', { strength: 4, frames: 0 }), cmd('filter', { look: 'night', frames: 20 }), cmd('enterExploration')], list, look, undefined, 60, 40), r = await build(p); assert.equal(r.diagnostics.filter((d) => d.severity === 'error').length, 0)
  const pl = await Player.start(p, r); pl.frame(0, 30); for (const k of [KEY.RIGHT, KEY.DOWN, KEY.LEFT, KEY.UP]) film(pl, 120, `all ${k}`, 7, k); const end = await same(pl); console.log(`tiles: 128 animated, longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
})

test('mistakes are said, and older projects open', async () => {
  const said = async (list: TileAnimation[], ground = (x: number, y: number) => (x + y * 15) % 64) => (await build(game([go()], list, ground, (p) => { p.assets[0]!.file = 'plain' }))).diagnostics.map((d) => `${d.severity} ${d.message}`).join('|')
  assert.equal(await said([run([0, 1])]), ''); assert.match(await said([run([0])]), /error Tiles: animation 1 needs 2 to 16 pictures/); assert.match(await said([run([0, 1], 0)]), /1 to 240 frames/); assert.match(await said([run([0, 7], 6, 2)]), /animation 1 has a picture that reaches beyond the edge/); assert.match(await said([run([0, 99])]), /beyond the edge/); assert.match(await said([run([0, 56], 6, 1, 2)]), /beyond the edge/)
  assert.match(await said([run([0, 2], 6, 2), run([1, 5])]), /animations 1 and 2 begin with the same block/); assert.match(await said(Array.from({ length: 33 }, (_, i) => run([i, i + 31])), (x, y) => (x + y * 15) % 33), /132 animated 8x8 tiles; the limit is 128/); assert.match(await said(Array.from({ length: 9 }, (_, i) => run([i, 20], i + 1))), /9 different timings; the limit is 8/)
  assert.equal(await said([run([0, 1], 300)], () => 40).then((s) => /1 to 240/.test(s)), true, 'also if the block is not on a map'); assert.match((await build(game([go(), cmd('colorCycle')], [], () => 40))).diagnostics.map((d) => d.message).join(), /animated tiles, so this does nothing/); assert.equal((await build(game([go(), cmd('colorCycle')], [run([0, 1])], () => 0))).diagnostics.length, 0)
  assert.equal(blockAnimations([run([0, 8], 6, 8, 1)], 8, 64).length, ANIMATION.size); assert.equal(typeof migrations[15], 'function')
})
