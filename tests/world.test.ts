/** Map commands: objects, tiles, camera, labels, and saving all of it. Every game is replayed in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, emptyMap, emptyPage, emptyProject, encodePng, migrations, type Command, type CompileOptions, type Project, type Rgba } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `w${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const set = (variable: string, value: unknown = 1, operation = 'set') => cmd('setVariable', { variable, value, operation })
const flat = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgba => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([...f(i % w, Math.floor(i / w)), 255], i * 4); return { width: w, height: h, data } }
const COLORS: [number, number, number][] = [[40, 120, 48], [64, 64, 160], [200, 40, 40], [240, 216, 64]]
const FILES: Record<string, Rgba> = { tiles: flat(64, 16, (x, y) => ((x ^ y) & 7 ? COLORS[x >> 4]! : [16, 16, 16])), walk: flat(16, 32, (x, y) => [240, 240 - y * 2, x * 8]), a: flat(64, 64, () => [200, 80, 80]), b: flat(64, 64, () => [80, 80, 200]) }
const readAsset = async (f: string) => encodePng(FILES[f]!)
const V = ['x', 'y', 'z']
/** One 40x30 map; `start` runs on arrival at (5, 5). An object stands at (5, 7) and a wide one at (30, 20). */
function game(start: Command[], object: Command[] = [], scenes: Project['scenes'] = []): Project {
  const p = emptyProject('World'); p.variables = V.map((id) => ({ id, name: id, kind: 'number', initial: 0 })); p.meta.player.sheet = 'walk'
  p.assets = [{ id: 'tiles', name: 'tiles', file: 'tiles', kind: 'tileset' }, { id: 'walk', name: 'walk', file: 'walk', kind: 'sheet', frameWidth: 16, frameHeight: 32, frameTime: 7 }, ...['a', 'b'].map((id) => ({ id, name: id, file: id, kind: 'sprite' as const, dither: false }))]
  p.characters = ['a', 'b'].map((id) => ({ id, name: id, displayName: id, color: '#ffffff', expressions: [{ id: 'e', name: 'e', asset: id }] }))
  const m = emptyMap('field', 'Field', 'tiles'), grid = (v: (x: number, y: number) => number) => Array.from({ length: 30 }, (_, y) => Array.from({ length: 40 }, (_, x) => v(x, y)))
  m.width = 40; m.height = 30; m.layers = { ground: grid((x, y) => (x * 7 + y * 3) % 5 ? 0 : 1), detail: grid(() => -1), foreground: grid(() => -1) }; m.collision = grid(() => 0)
  m.objects = [{ id: 'guard', name: 'Guard', x: 5, y: 7, width: 1, height: 1, pages: [{ ...emptyPage(), sheet: 'walk', solid: true, commands: object }] }, { id: 'far', name: 'Far', x: 30, y: 20, width: 1, height: 1, pages: [{ ...emptyPage(), sheet: 'walk', commands: [] }] }]
  m.patches = [{ id: 'q', name: 'q', condition: { var: 'z' }, cells: [{ layer: 'ground', x: 7, y: 5, tile: 2 }, { layer: 'ground', x: 8, y: 5, tile: 2 }] }]
  m.onEnter = start; p.maps = [m]
  p.scenes = [{ id: 'opening', name: 'Opening', commands: [cmd('changeMap', { map: 'field', x: 5, y: 5, direction: 'down', transition: 'cut' })] }, ...scenes]
  return p
}
async function play(p: Project, opt: Partial<CompileOptions> = {}, sram?: Uint8Array) { const r = await compile(p, { readAsset, ...opt }); assert.deepEqual(r.diagnostics.filter((d) => !/never be reached/.test(d.message)), []); return Player.start(p, r, sram) }
async function verify(p: Player, lag = 1) {
  const got = await replay(p)
  p.shots.forEach((s, i) => { const c = got[i]!; assert.equal(c.error, 0); assert.deepEqual([c.map, c.x, c.y, c.vars.slice(0, V.length)], [s.map, s.x, s.y, s.vars], s.name); assert.equal(pixelDiff(s, c, 1), 0, `${s.name} looks different`) })
  assert.ok(got.at(-1)!.lag <= lag, `${got.at(-1)!.lag} dropped frames`); assert.ok(Buffer.from(p.emulated!).equals(Buffer.from(p.sim.sram()))); return got
}
const looks = (p: Player, name: string) => { p.shot(name); return p.shots.at(-1)!.rgba }
const differ = (a: Uint8Array, b: Uint8Array) => a.some((v, i) => v !== b[i])
const walk = (p: Player, k: number, cells: number) => { p.frame(k, cells * 8); p.frame(0, 12) }
const at = (p: Player) => { const d = p.sim.debug(); return [d.x, d.y] }
/** Which block is drawn in a cell, -1 if none; `py` is the player's row, which decides how far the camera has moved down. */
const cell = (rgba: Uint8Array, x: number, y: number, py = 5) => { const i = ((y * 16 + 9 - Math.max(0, py * 16 + 8 - 80)) * 240 + x * 16 + 8) * 4; const c = [...rgba.slice(i, i + 3)]; return COLORS.findIndex((k) => k.every((v, j) => Math.abs(v - c[j]!) <= 12)) }

test('objects: hidden ones are not drawn, do not block and cannot be used; the player can vanish', async () => {
  const p = await play(game([], [set('x', 1, 'add'), cmd('showObject', { object: 'self', visible: false }), cmd('wait', { frames: 10 }), cmd('showObject', { object: 'player', visible: false }), cmd('wait', { frames: 10 }), cmd('showObject', { object: 'player', visible: true })]))
  p.free(); const before = looks(p, 'both'); walk(p, KEY.DOWN, 3); assert.deepEqual(at(p), [5, 6], 'blocked'); p.shot('blocked')
  p.tap(KEY.A); p.frame(0, 4); const gone = looks(p, 'guard hidden'); p.frame(0, 9); assert.ok(differ(gone, looks(p, 'player hidden'))); p.free()
  walk(p, KEY.DOWN, 2); assert.deepEqual(at(p), [5, 8], 'walks through'); walk(p, KEY.UP, 1); p.tap(KEY.A); p.frame(0, 30); assert.equal(p.get('x'), 1, 'no more events'); assert.ok(differ(before, looks(p, 'end')))
  await verify(p)
})

test('tiles: changed by command, kept over variations and redraws, undone by leaving the map', async () => {
  const tile = (x: number, y: number, t: number, f = {}) => cmd('changeTile', { x, y, tile: t, ...f })
  const p = await play(game([tile(7, 5, 3), tile(9, 5, 2, { layer: 'foreground' }), tile(4, 5, 0, { layer: 'none', wall: 'solid' }), tile(7, 5, 3)], [set('z', 1), cmd('wait', { frames: 20 }), cmd('changeTile', { x: 9, y: 5, layer: 'foreground', tile: -1, wall: 'solid' }), cmd('wait', { frames: 20 }), cmd('changeMap', { map: 'field', x: 2, y: 2, transition: 'cut' })]))
  p.free(); const a = looks(p, 'changed'); assert.deepEqual([cell(a, 7, 5), cell(a, 9, 5)], [3, 2])
  walk(p, KEY.LEFT, 1); assert.deepEqual(at(p), [5, 5], 'new wall'); walk(p, KEY.DOWN, 1)
  p.tap(KEY.A); p.frame(0, 12); const b = looks(p, 'variation below'); assert.deepEqual([cell(b, 7, 5, 6), cell(b, 8, 5, 6)], [3, 2])
  p.frame(0, 20); assert.notEqual(cell(looks(p, 'emptied'), 9, 5, 6), 2); p.frame(0, 60); p.shot('loaded again'); await verify(p, 2)
})

test('camera: glides, follows others, stays in bounds, and returns; no frames are lost', async () => {
  const p = await play(game([cmd('panCamera', { x: 30, y: 20, frames: 40 }), cmd('wait', { frames: 5 }), set('x'), cmd('panCamera', { x: 39, y: 29, frames: 0 }), cmd('wait', { frames: 5 }), set('x', 2), cmd('followCamera', { object: 'far', frames: 12 }), cmd('walk', { object: 'far', direction: 'left', cells: 4 }), set('x', 3), cmd('followCamera', { object: 'player', frames: 50 }), set('x', 4)]))
  const until = (v: number) => p.until(() => p.get('x') === v); p.frame(0, 30); p.shot('on the way'); until(1); p.shot('there'); until(2); p.shot('corner'); until(3); p.shot('following'); until(4); p.free()
  p.shot('back'); const back = p.shots.at(-1)!.rgba; const q = await play(game([])); q.free(); assert.ok(!differ(back, looks(q, 'plain')), 'exactly where it started'); walk(p, KEY.RIGHT, 12); p.shot('scrolling again'); await verify(p)
})

test('run object events: like a call, and a save made in there resumes; hidden, tiles and camera come back', async () => {
  const p = game([cmd('checkSave', { slot: 1, variable: 'y' }), cmd('if', { condition: { var: 'y' }, then: [cmd('loadGame', { slot: 1 })], else: [] }), cmd('changeTile', { x: 7, y: 5, tile: 3, wall: 'solid' }), cmd('showObject', { object: 'far', visible: false }), cmd('panCamera', { x: 24, y: 15, frames: 20 }), cmd('runObject', { object: 'guard' }), set('x', 10, 'add')],
    [set('x', 1, 'add'), cmd('saveGame', { slot: 1, saved: [set('y', 5)] }), cmd('wait', { frames: 20 })])
  const first = await play(p); first.free(); first.frame(0, 20); const end = looks(first, 'end'); assert.deepEqual([first.get('x'), first.get('y')], [11, 5]); await verify(first)
  const again = await play(p, {}, first.sim.sram()); again.until(() => again.get('x') === 11); again.free(); again.frame(0, 20); assert.ok(!differ(end, looks(again, 'resumed')), 'looks the same after loading'); await verify(again, 2)
  // The map has grown and the block is gone: the cell is still the right one.
  const wider = structuredClone(p); for (const l of ['ground', 'detail', 'foreground'] as const) wider.maps[0]!.layers[l] = wider.maps[0]!.layers[l].map((r) => [...r, 0, 0]); wider.maps[0]!.collision = wider.maps[0]!.collision.map((r) => [...r, 0, 0]); wider.maps[0]!.width = 42
  const w = await play(wider, {}, first.sim.sram()); w.until(() => w.get('x') === 11); w.free(); w.frame(0, 20); assert.ok(!differ(end, looks(w, 'wider')))
})

test('maps without the player, character layers, and nothing hangs when the map is away', async () => {
  const p = game([], [], [{ id: 'other', name: 'Other', commands: [] }])
  p.scenes[0]!.commands = [cmd('changeMap', { map: 'field', x: 5, y: 5, transition: 'cut', hidePlayer: true }), cmd('wait', { frames: 5 }), set('x'), cmd('wait', { frames: 5 }), cmd('enterNarrative'), cmd('showCharacter', { character: 'a', expression: 'e', layer: 1 }), cmd('showCharacter', { character: 'b', expression: 'e', x: 130, position: 'custom', layer: 2 }), cmd('wait', { frames: 5 }), set('x', 2), cmd('wait', { frames: 5 }), cmd('characterLayer', { character: 'b', layer: 0 }), cmd('wait', { frames: 5 }), set('x', 3),
    cmd('walk', { object: 'field/far', cells: 3 }), cmd('panCamera', { x: 3, y: 3 }), cmd('showObject', { object: 'player', visible: true }), set('x', 4)]
  const g = await play(p), until = (v: number) => g.until(() => g.get('x') === v, 400)
  until(1); const empty = looks(g, 'no player'); until(2); const back = looks(g, 'a in front'); until(3); assert.ok(differ(back, looks(g, 'b in front'))); until(4); g.free(); g.frame(0, 60); assert.ok(differ(empty, looks(g, 'map again'))); await verify(g, 2)
})

test('labels: jumps forwards, backwards, out of blocks; mistakes are found', async () => {
  const jump = (name: string) => cmd('jump', { name }), label = (name: string) => cmd('label', { name })
  const p = game([label('again'), set('x', 1, 'add'), cmd('wait', { frames: 1 }), cmd('repeat', { mode: 'forever', commands: [cmd('wait', { frames: 1 }), cmd('if', { condition: { op: 'lt', args: [{ var: 'x' }, 4] }, then: [jump('again')], else: [jump('out')] })] }), set('y', 99), label('out'), set('y', 1, 'add')])
  const g = await play(p); g.free(); assert.deepEqual([g.get('x'), g.get('y')], [4, 1]); g.shot('end'); await verify(g)
  const says = async (c: Command[]) => (await compile(game(c), { readAsset })).diagnostics.map((d) => `${d.severity} ${d.at.command ? '' : 'nowhere '}${d.message}`).join('\n')
  assert.match(await says([jump('gone')]), /^error There is no label called "gone"/); assert.match(await says([label('a'), label('a')]), /^error There are two labels/); assert.match(await says([label('a'), jump('a')]), /^warning This jump goes back/)
  assert.match(await says([cmd('changeTile', { x: 40, y: 0 })]), /outside map/); assert.match(await says(Array.from({ length: 70 }, (_, i) => cmd('changeTile', { x: i % 40, y: i > 39 ? 1 : 0, tile: 1 }))), /^error Commands change more than 64/)
  assert.match(await says([cmd('runObject', { object: 'player' })]), /no events/); assert.match(await says([cmd('changeTile', { tile: 77 })]), /uses block 77/)
})

test('a scene played alone starts on the map that runs it, without its arrival events', async () => {
  const p = game([set('z', 7)], [cmd('callScene', { scene: 'talk' })], [{ id: 'talk', name: 'Talk', commands: [cmd('background', { transition: 'cut' }), cmd('wait', { frames: 5 }), set('x'), cmd('enterExploration', { transition: 'cut' })] }])
  const g = await play(p, { startScene: 'talk' }); g.free(); assert.deepEqual([g.get('x'), g.get('z'), at(g)], [1, 0, [5, 8]]); g.shot('back on the map'); walk(g, KEY.RIGHT, 1); g.shot('walking'); await verify(g)
  migrations[3]!(new Map())
})
