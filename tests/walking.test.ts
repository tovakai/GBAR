/** Ways of walking: with diagonals and freely by pixels. Seen on the screen of the preview, and the same in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, emptyMap, emptyPage, emptyProject, encodePng, migrations, type Command, type MapObject, type Project, type Rgba, type Walking } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `k${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const add = (variable: string) => cmd('setVariable', { variable, value: 1, operation: 'add' })
const flat = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgba => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([...f(i % w, Math.floor(i / w)), 255], i * 4); return { width: w, height: h, data } }
const TOP: [number, number, number][] = [[248, 248, 248], [248, 0, 0], [0, 248, 0], [0, 0, 248]] // the player's first lines show where they look
const FILES: Record<string, Rgba> = { tiles: flat(32, 16, (x) => (x < 16 ? [40, 120, 48] : [64, 64, 64])), player: flat(16, 64, (_, y) => (y % 16 < 4 ? TOP[y >> 4]! : [248, 0, 248])), other: flat(16, 16, () => [240, 200, 40]) }
const { UP, DOWN, LEFT, RIGHT, A } = KEY
/** The picture is the map, all of it on the screen: # wall, P player. */
function game(walking: Walking, rows: string[], objects: Partial<MapObject>[] = [], edit?: (p: Project) => void): Project {
  const p = emptyProject('Walking'), m = emptyMap('field', 'Field', 'tiles'), grid = (f: (c: string) => number) => rows.map((r) => [...r].map(f)); assert.ok(rows.length === 10 && rows.every((r) => r.length === 15))
  p.variables = ['x', 'y', 'z'].map((id) => ({ id, name: id, kind: 'number', initial: 0 })); p.meta.player = { sheet: 'player', speed: 2, walking }
  p.assets = [{ id: 'tiles', name: 'tiles', file: 'tiles', kind: 'tileset' }, ...['player', 'other'].map((id) => ({ id, name: id, file: id, kind: 'sheet' as const, frameWidth: 16, frameHeight: 16, stride: 8 }))]
  m.layers = { ground: grid((c) => (c === '#' ? 1 : 0)), detail: grid(() => -1), foreground: grid(() => -1) }; m.collision = grid((c) => (c === '#' ? 1 : 0)); m.objects = objects.map((o, i) => ({ id: `o${i}`, name: `O${i}`, x: 0, y: 0, width: 1, height: 1, pages: [emptyPage()], ...o })); p.maps = [m]
  const y = rows.findIndex((r) => r.includes('P')); p.scenes[0]!.commands = [cmd('changeMap', { map: 'field', x: rows[y]!.indexOf('P'), y, direction: 'down', transition: 'cut' })]; edit?.(p); return p
}
async function play(p: Project, sram?: Uint8Array) { const r = await compile(p, { readAsset: async (f) => encodePng(FILES[f]!) }); assert.deepEqual(r.diagnostics.filter((d) => !/never be reached/.test(d.message)), []); const pl = await Player.start(p, r, sram); pl.free(); return pl }
/** Top left pixel of the player's square, and where they look. */
function see(p: Player): [number, number, number] {
  const d = p.sim.render(); for (let i = 0; i < 240 * 160; i++) { const k = TOP.findIndex((c) => c.every((v, j) => Math.abs(v - d[i * 4 + j]!) < 12)); if (k >= 0) return [i % 240, Math.floor(i / 240), k] }
  throw new Error('the player is not on the screen')
}
const go = (p: Player, keys: number, frames: number) => { p.frame(keys, frames); p.frame(0); return see(p) }
async function same(p: Player) { const got = await replay(p); p.shots.forEach((s, i) => { assert.equal(got[i]!.error, 0); assert.deepEqual([got[i]!.x, got[i]!.y, got[i]!.vars.slice(0, 3)], [s.x, s.y, s.vars.slice(0, 3)], s.name); assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name} looks different`) }); assert.equal(got.at(-1)!.lag, 0) }
const open = ['...............', '...............', '..P............', '...............', '...............', '...............', '...............', '...............', '...............', '...............']
const put = (rows: string[], y: number, row: string) => rows.map((r, i) => (i === y ? row : r))

test('diagonal steps: a straight line at the same speed, not around corners, and straight on along walls', async () => {
  const a = await play(game('diagonal', open)); a.frame(0); const line: number[][] = []; for (let i = 0; i < 48; i++) { a.frame(RIGHT | DOWN); line.push(see(a)) } a.shot('on the way'); assert.ok(line.every(([x, y]) => x! === y!), 'a straight line'); const cells = line.findIndex(([x]) => x! >= 80); assert.ok(cells >= 32 && cells <= 37, `three cells take ${cells} frames`)
  a.frame(0, 12); const s = see(a); assert.equal(s[0] % 16, 0); assert.equal(s[0], s[1]); const d = a.sim.debug(); assert.deepEqual([d.x * 16, d.y * 16], [s[0], s[1]]); a.shot('there')
  // A wall below: along it. Walls on both sides of the corner: nowhere. Only the corner itself: straight, by the key pressed last.
  const b = await play(game('diagonal', put(open, 3, '#######........'))); assert.deepEqual(go(b, RIGHT | DOWN, 8).slice(0, 2), [48, 32]); b.shot('along'); b.frame(RIGHT | DOWN, 200); b.frame(0, 20); assert.ok(b.sim.debug().y > 3, 'down where the wall ends')
  const c = await play(game('diagonal', put(put(open, 2, '..P#...........'), 3, '..#............'))); assert.deepEqual(go(c, RIGHT | DOWN, 30).slice(0, 2), [32, 32]); const e = await play(game('diagonal', put(open, 3, '...#...........'))); e.frame(RIGHT); e.frame(0, 12); e.frame(LEFT); e.frame(0, 12); const f = go(e, RIGHT | DOWN, 6); assert.ok((f[0] === 32) !== (f[1] === 32), `${f}`)
  await Promise.all([same(a), same(b)])
})

test('free walking: any pixel, the same speed everywhere, flush with walls, through narrow gaps and around corners', async () => {
  const a = await play(game('free', open)); assert.deepEqual(go(a, RIGHT, 5), [42, 32, 2]); assert.deepEqual(go(a, DOWN, 3), [42, 38, 0]); const s = go(a, RIGHT | DOWN, 40); assert.ok(Math.abs(s[0] - 42 - 56.6) <= 1.1, `${s}`); assert.equal(s[0] - 42, s[1] - 38); a.shot('between cells')
  a.frame(LEFT | UP, 200); a.frame(0); assert.deepEqual(see(a).slice(0, 2), [0, 0]); a.shot('in the corner'); a.frame(RIGHT | DOWN, 300); a.shot('other corner'); assert.deepEqual([a.sim.debug().x, a.sim.debug().y], [14, 9])
  const walls = ['...............', '...............', '..P...#........', '......#........', '###.###........', '......#........', '......#........', '...............', '...............', '...............'], b = await play(game('free', walls))
  assert.deepEqual(go(b, RIGHT, 60), [96 - 13, 32, 2], 'flush'); assert.deepEqual(go(b, RIGHT | DOWN, 30).slice(0, 2), [83, 48], 'slides down, and the floor of the gap is a wall'); b.shot('flush')
  go(b, LEFT, 15); assert.equal(see(b)[0], 53); const gap = go(b, DOWN, 30); assert.ok(gap[1] > 64, `around the corner into the gap: ${gap}`); assert.ok(gap[0] >= 45 && gap[0] <= 51); b.shot('in the gap'); const back = go(b, LEFT, 20); b.shot('behind'); assert.ok(back[0] < gap[0])
  await Promise.all([same(a), same(b)])
})

test('free walking: objects, doors and regions, dialogue, scripts, and figures that wait for the player', async () => {
  const solid = { ...emptyPage(), sheet: 'other', solid: true }, sign = { x: 4, y: 2, pages: [{ ...solid, commands: [add('x')] }] }
  const a = await play(game('free', put(open, 3, '....#..........'), [sign])); go(a, UP, 2); assert.deepEqual(go(a, RIGHT, 30), [64 - 13, 28, 2], 'stopped by the object'); a.tap(A); a.free(); assert.equal(a.get('x'), 1); go(a, LEFT, 1); go(a, DOWN, 5); assert.deepEqual(go(a, RIGHT, 30), [51, 38, 2], 'no room beside it'); a.tap(A); a.free(); assert.equal(a.get('x'), 2, 'used with the edge of the feet'); a.shot('used'); go(a, LEFT, 10); a.frame(RIGHT); a.tap(A); a.free(); assert.equal(a.get('x'), 2, 'too far away')
  // Whatever is in the next cell can be used from anywhere in this one.
  for (const [k, x, y] of [[RIGHT, 7, 5], [LEFT, 3, 5], [DOWN, 5, 7], [UP, 5, 3]] as const) { const t = await play(game('free', put(open, 2, '...............').map((r, i) => (i === 5 ? '.....P.........' : r)), [{ x, y, pages: [{ ...solid, commands: [add('x')] }] }])); while (Math.abs(t.sim.debug().x - x) + Math.abs(t.sim.debug().y - y) > 1) t.frame(k); t.frame(0); t.tap(A); t.free(); assert.equal(t.get('x'), 1, `from ${see(t)}`) }
  // Regions count once per cell: entered with the middle of the feet, and left again.
  const b = await play(game('free', open, [{ x: 5, y: 0, height: 10, pages: [{ ...emptyPage(), trigger: 'enter', solid: false, commands: [add('x')] }] }, { x: 7, y: 0, width: 2, height: 10, pages: [{ ...emptyPage(), trigger: 'leave', solid: false, commands: [add('y')] }] }])); go(b, RIGHT, 18); assert.equal(b.get('x'), 0); go(b, RIGHT, 6); b.free(); assert.equal(b.get('x'), 1); go(b, DOWN, 2); b.free(); assert.equal(b.get('x'), 1, 'same cell'); go(b, RIGHT, 20); b.free(); assert.equal(b.get('y'), 0); go(b, RIGHT, 20); b.free(); assert.equal(b.get('y'), 1); b.shot('regions')
  // A script starts anywhere, and ends exactly in a cell.
  const c = await play(game('free', open, [{ x: 4, y: 2, pages: [{ ...emptyPage(), trigger: 'enter', solid: false, commands: [cmd('walk', { object: 'player', direction: 'down', cells: 2 }), cmd('walk', { object: 'player', direction: 'right', cells: 1 })] }] }])); go(c, DOWN, 2); c.frame(RIGHT, 20); c.shot('script'); c.free(); assert.deepEqual(see(c), [80, 64, 2]); c.shot('in a cell')
  // A patrol does not walk into feet that are only partly in its way.
  const d = await play(game('free', open, [{ x: 8, y: 3, pages: [{ ...solid, movement: 'path', speed: 2, path: { mode: 'back', points: [{ x: 0, y: 0 }, { x: -8, y: 0 }] } }] }])), yellow = () => { const r = d.sim.render(); for (let x = 0; x < 240; x++) if (r[(60 * 240 + x) * 4]! > 230 && r[(60 * 240 + x) * 4 + 2]! < 60) return x; return -1 }
  go(d, DOWN, 2); d.frame(0, 120); assert.equal(yellow(), 48, 'stands beside the player'); d.shot('waits'); go(d, UP, 12); d.frame(0, 8); assert.ok(yellow() < 40); d.shot('goes on')
  await Promise.all([same(a), same(b), same(c), same(d)])
})

test('free walking: a saved game continues in the same cell, and old projects walk as before', async () => {
  const p = game('free', open, [{ x: 9, y: 9, pages: [{ ...emptyPage(), trigger: 'none' }] }], (q) => { q.scenes.push({ id: 'menu', name: 'Menu', commands: [cmd('saveGame', { slot: 1 })] }); q.meta.menuScene = 'menu'; q.scenes[0]!.commands = [cmd('checkSave', { slot: 1, variable: 'x' }), cmd('if', { condition: { var: 'x' }, then: [cmd('loadGame', { slot: 1 })], else: [] }), ...q.scenes[0]!.commands] })
  const a = await play(p); go(a, RIGHT, 21); go(a, DOWN, 9); const s = see(a), c = a.sim.debug(); a.tap(KEY.START); a.free(); const b = await play(p, a.sim.sram()), t = see(b); assert.deepEqual([t[0], t[1]], [c.x * 16, c.y * 16]); assert.ok(Math.abs(t[0] - s[0]) <= 8 && Math.abs(t[1] - s[1]) <= 11); go(b, RIGHT, 7); b.shot('loaded'); await same(b)
  const old = new Map<string, any>([['project.json', { player: { sheet: 'hero', speed: 4 } }]]); migrations[21]!(old); assert.deepEqual(old.get('project.json').player, { sheet: 'hero', speed: 4, walking: 'grid' })
})

test('1500 frames of random keys among walls and figures: never inside anything, never stuck, and the same in mGBA', async () => {
  const maze = ['...#.......#...', '.#.#.###.#.#.#.', '.#P..#...#...#.', '.####..#.###...', '......##.....#.', '.##.#.....##.#.', '..#.#.###..#...', '#.......#.##.#.', '..##.##......#.', '.....#...#.....']
  await Promise.all((['diagonal', 'free'] as const).flatMap((walking) => [1, 2, 4].map(async (speed) => {
    const walker = (x: number, y: number) => ({ x, y, pages: [{ ...emptyPage(), sheet: 'other', solid: true, movement: 'wander' as const, speed: 1, trigger: 'none' as const }] })
    const p = await play(game(walking, maze, [walker(8, 4), walker(0, 9), ...maze.flatMap((r, y) => [...r].flatMap((c, x) => (c === '#' ? [{ x, y, pages: [{ ...emptyPage(), trigger: 'none' as const }] }] : []))).slice(0, 60)], (q) => { q.meta.player.speed = speed })); let seed = speed * 77 + walking.length, keys = 0; const seen = new Set<string>(), rnd = (k: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32 * k | 0
    for (let i = 0; i < 1500; i++) {
      if (!rnd(14)) keys = [0, UP, DOWN, LEFT, RIGHT, UP | LEFT, UP | RIGHT, DOWN | LEFT, DOWN | RIGHT, LEFT | RIGHT][rnd(10)]!; p.frame(keys); const d = p.sim.debug(); seen.add(`${d.x},${d.y}`); assert.equal(maze[d.y]![d.x] === '#', false, `in a wall at ${d.x}, ${d.y}`)
      if (walking === 'free' && i % 3 === 0) { const [x, y] = see(p); for (const [a, b] of [[3, 6], [12, 6], [3, 15], [12, 15]]) assert.notEqual(maze[(y + b!) >> 4]?.[(x + a!) >> 4] ?? '#', '#', `feet in a wall at ${x}, ${y} in frame ${i}`) }
      if (i % 300 === 299) p.shot(`${walking} ${speed} ${i}`)
    }
    assert.ok(seen.size > 8 * speed, `${walking} at ${speed}: only ${seen.size} cells`); await same(p)
  })))
})
