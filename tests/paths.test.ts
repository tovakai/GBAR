/** Figures that follow a path: seen on the screen of the preview, and the same in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, LIMITS, cellsOf, compile, cornersOf, emptyMap, emptyPage, emptyProject, encodePng, linksOf, preparePiece, takePiece, wayBetween, type Command, type MapObject, type ObjectPage, type ObjectPath, type Project, type Rgba } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `p${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const flat = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgba => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([...f(i % w, Math.floor(i / w)), 255], i * 4); return { width: w, height: h, data } }
// The figure's first line is white, red, green or blue, by the direction it looks in.
const TOP: [number, number, number][] = [[248, 248, 248], [248, 0, 0], [0, 248, 0], [0, 0, 248]], BODY = [248, 0, 248]
const FILES: Record<string, Rgba> = { tiles: flat(32, 16, (x, y) => (x < 16 ? [40, 120, 48] : (x ^ y) & 4 ? [64, 64, 64] : [16, 16, 16])), walk: flat(16, 32, () => [240, 200, 40]), figure: flat(16, 64, (_, y) => (y % 16 < 4 ? TOP[y >> 4]! : [248, 0, 248])) }
const readAsset = async (f: string) => encodePng(FILES[f]!)
const page = (path: ObjectPath, f: Partial<ObjectPage> = {}): ObjectPage => ({ ...emptyPage(), sheet: 'figure', speed: 2, movement: 'path', path, ...f })
/** A 15x10 map, all of it on the screen. The player stands at (1, 8), the figure at (4, 3). */
function game(pages: ObjectPage[], edit?: (p: Project) => void): Project {
  const p = emptyProject('Paths'); p.variables = ['x', 'y'].map((id) => ({ id, name: id, kind: 'number', initial: 0 })); p.meta.player.sheet = 'walk'
  p.assets = [{ id: 'tiles', name: 'tiles', file: 'tiles', kind: 'tileset' }, { id: 'walk', name: 'walk', file: 'walk', kind: 'sheet', frameWidth: 16, frameHeight: 32, stride: 8 }, { id: 'figure', name: 'figure', file: 'figure', kind: 'sheet', frameWidth: 16, frameHeight: 16, stride: 8 }]
  const m = emptyMap('field', 'Field', 'tiles'), grid = (v: number) => Array.from({ length: 10 }, () => Array<number>(15).fill(v)); m.layers = { ground: grid(0), detail: grid(-1), foreground: grid(-1) }; m.collision = grid(0)
  m.objects = [{ id: 'guard', name: 'Guard', x: 4, y: 3, width: 1, height: 1, pages }]; p.maps = [m]
  p.scenes[0]!.commands = [cmd('changeMap', { map: 'field', x: 1, y: 8, direction: 'down', transition: 'cut' })]; edit?.(p); return p
}
const build = (p: Project) => compile(p, { readAsset })
async function play(p: Project, sram?: Uint8Array) { const r = await build(p); assert.deepEqual(r.diagnostics.filter((d) => !/never be reached/.test(d.message)), []); const pl = await Player.start(p, r, sram); pl.free(); return pl }
/** Pixel position of the figure, and where it looks: 0 down, 1 left, 2 right, 3 up. */
function see(p: Player): [number, number, number] | null {
  const d = p.sim.render(); let x0 = 999, y1 = -1
  for (let i = 0; i < 240 * 160; i++) if (BODY.every((v, k) => Math.abs(v - d[i * 4 + k]!) < 12)) { x0 = Math.min(x0, i % 240); y1 = Math.max(y1, Math.floor(i / 240)) }
  if (y1 < 0) return null
  const t = ((y1 - 14) * 240 + x0 + 8) * 4; return [x0, y1 - 15, TOP.findIndex((c) => c.every((v, k) => Math.abs(v - d[t + k]!) < 12))]
}
/** Frames in which the figure stands exactly in a cell: [x, y, direction, how long]. */
function trace(p: Player, frames: number, keys = 0): number[][] {
  const out: number[][] = []
  for (let i = 0; i < frames; i++) { p.frame(keys); const s = see(p); if (!s || s[0] % 16 || s[1] % 16) continue; const now = [s[0] / 16, s[1] / 16, s[2]], l = out.at(-1); if (l && now.every((v, k) => v === l[k])) l[3]!++; else out.push([...now, 1]) }
  return out
}
const cells = (l: number[][]) => l.map((v) => `${v[0]},${v[1]}`).filter((v, i, a) => v !== a[i - 1]).join(' ')
async function same(p: Player, lag = 0) { const got = await replay(p); p.shots.forEach((s, i) => { assert.equal(got[i]!.error, 0); assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name} looks different`) }); assert.ok(got.at(-1)!.lag <= lag, `${got.at(-1)!.lag} dropped frames`) }
const square: ObjectPath = { mode: 'circle', points: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 0, y: 2 }] }

test('in a circle, there and back, and once: cell by cell, without stopping at corners, and the same in mGBA', async () => {
  const round = '5,3 6,3 7,3 7,4 7,5 6,5 5,5 4,5 4,4 4,3'
  const a = await play(game([page(square)])), t = trace(a, 200); a.shot('circle'); assert.ok(`${cells(t)} `.includes(`${round} ${round.slice(0, 11)}`), cells(t)); assert.ok(t.slice(1, -1).every((v) => v[3]! === 1), 'no stop: ' + JSON.stringify(t))
  const line: ObjectPath = { mode: 'back', points: [{ x: 0, y: 0 }, { x: 2, y: 0, wait: 30, face: 'up' }, { x: 2, y: 1 }] }, b = await play(game([page(line)])), u = trace(b, 200); b.shot('back'); assert.match(cells(u), /5,3 6,3 6,4 6,3 5,3 4,3 5,3 6,3 6,4/); const stop = u.filter((v) => v[0] === 6 && v[1] === 3 && v[3]! > 9); assert.ok(stop.length >= 2); stop.forEach((v) => { assert.equal(v[2], 3, 'looks up'); assert.ok(Math.abs(v[3]! - 30) <= 1, `${v[3]}`) })
  const c = await play(game([page({ mode: 'once', points: [{ x: 1, y: 0 }, { x: 1, y: 4, face: 'left' }] })])), v = trace(c, 200); c.shot('once'); assert.match(cells(v), /5,3 5,4 5,5 5,6 5,7$/); assert.equal(v.at(-1)![2], 1); assert.ok(v.at(-1)![3]! > 80)
  await Promise.all([same(a), same(b), same(c)])
})

test('who blocks the way is waited for; a figure that does not block passes through; walls stop it until they open', async () => {
  const row: ObjectPath = { mode: 'back', points: [{ x: 0, y: 5 }, { x: 0, y: 5 }, { x: -4, y: 5 }] } // two points in one place do no harm
  const a = await play(game([page(row)])), t = trace(a, 260); a.shot('waits'); assert.deepEqual(t.at(-1)!.slice(0, 3), [2, 8, 1], 'stands before the player'); const u = trace(a, 20, KEY.UP); assert.match(cells(u), /1,8 0,8/); a.shot('goes on')
  const b = await play(game([page(row, { solid: false })])); assert.match(cells(trace(b, 200)), /2,8 (1,8 )?0,8/)
  const gate = game([page({ mode: 'back', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }] })], (p) => { const m = p.maps[0]!; m.patches = [{ id: 'q', name: 'q', condition: { op: 'not', args: [{ var: 'x' }] }, cells: [{ layer: 'collision', x: 6, y: 3, tile: 1 }, { layer: 'ground', x: 6, y: 3, tile: 1 }] }]; m.objects.push({ id: 'lever', name: 'Lever', x: 1, y: 9, width: 1, height: 1, pages: [{ ...emptyPage(), commands: [cmd('setVariable', { variable: 'x', value: 1 })] }] }) })
  const c = await play(gate), v = trace(c, 120); assert.deepEqual(v.at(-1)!.slice(0, 3), [5, 3, 2]); c.shot('closed'); c.tap(KEY.A); assert.match(cells(trace(c, 60)), /6,3 7,3 8,3/); c.shot('open')
  await Promise.all([same(a), same(c)])
})

test('dialogue and scripts: it stands while somebody talks, returns to its path, and states with the same path go on', async () => {
  const talk = [cmd('say', { speaker: '', text: 'Hm?' }), cmd('setVariable', { variable: 'x', value: 1 })], path: ObjectPath = { mode: 'back', points: [{ x: -4, y: -2 }, { x: -4, y: 0, wait: 20 }, { x: -4, y: 1 }] } // (0, 3) is left of the player
  const a = await play(game([page(path, { commands: [cmd('narration', { text: 'Hm?' }), ...talk.slice(1)] }), page(path, { condition: { var: 'x' } })], (p) => { p.scenes[0]!.commands[0]!.y = 3 }))
  a.frame(KEY.RIGHT, 1); a.frame(0, 12); a.frame(KEY.LEFT, 1); a.frame(0, 12); let i = 0; for (let low = 0; i < 400; i++) { a.frame(0); const s = see(a); if (!s) continue; if (s[1] === 64) low = 1; if (low && s[0] === 0 && s[1] === 48) break } assert.ok(i < 400, 'never came by'); a.tap(KEY.A)
  const where = see(a)!, t = trace(a, 60); a.shot('talking'); assert.equal(t.length, 1, JSON.stringify(t)); assert.deepEqual([where[0], t[0]![1]], [0, 3]); assert.equal(t[0]![2], 2, 'turns to the player')
  for (let k = 0; k < 5 && !a.get('x'); k++) a.tap(KEY.A); a.free(); assert.equal(a.get('x'), 1); assert.match(cells(trace(a, 90)), /^(0,3 )?0,2 0,1/, 'on the way back, as before'); a.shot('later')
  // A script moves it away: it walks back to the first point and begins again. Another path is taken from where it stands.
  const script = [cmd('wait', { frames: 20 }), cmd('walk', { object: 'guard', direction: 'down', cells: 3 }), cmd('setVariable', { variable: 'y', value: 1 }), cmd('wait', { frames: 1 })], b = await play(game([page(square)], (p) => { p.maps[0]!.onEnter = script })); assert.match(cells(trace(b, 200)), /^(4,6 )?4,5 4,4 4,3 5,3/); b.shot('back again')
  const c = await play(game([page(square), page({ mode: 'once', points: [{ x: 0, y: 5 }] }, { condition: { var: 'y' } })], (p) => { p.maps[0]!.onEnter = script })), v = trace(c, 200); assert.equal(cells(v).split(' ').at(-1), '4,8'); c.shot('sent away')
  await Promise.all([same(a), same(b), same(c)])
})

test('a saved game continues on the path, in the same direction and with the rest of the wait', async () => {
  const path: ObjectPath = { mode: 'back', points: [{ x: 0, y: 0 }, { x: 4, y: 0, wait: 200 }, { x: 4, y: 1 }] }, save = (p: Project) => { p.maps[0]!.objects.push({ id: 'book', name: 'Book', x: 1, y: 9, width: 1, height: 1, pages: [{ ...emptyPage(), commands: [cmd('saveGame', { slot: 1 }), cmd('setVariable', { variable: 'y', value: 1 })] }] }); p.scenes[0]!.commands = [cmd('checkSave', { slot: 1, variable: 'x' }), cmd('if', { condition: { var: 'x' }, then: [cmd('loadGame', { slot: 1 })], else: [] }), ...p.scenes[0]!.commands] }
  const p = game([page(path, { speed: 1 })], save)
  const rest = async (wait: number) => { const a = await play(p); let k = 0; while (see(a)![0] !== 128 && k++ < 600) a.frame(0); a.frame(0, wait); a.tap(KEY.A); a.free(); const sram = a.sim.sram(), b = await play(p, sram); let i = 0; while (see(b)![0] === 128 && see(b)![1] === 48 && i++ < 400) b.frame(0); return [i, b] as const }
  const [long] = await rest(20), [short, b] = await rest(120); assert.ok(Math.abs(long - short - 100) < 12, `${long} and ${short} frames left`)
  // On the way back it is at the same place as on the way there, but goes the other way.
  trace(b, 30); const a = await play(p); let k = 0; for (let seen = 0; k < 900; k++) { a.frame(0); const s = see(a)!; if (s[1] === 64) seen = 1; if (seen && s[0] < 126) break } a.tap(KEY.A); a.free(); const again = await play(p, a.sim.sram()); assert.match(cells(trace(again, 60)), /^(7|6|5),3 (6|5|4),3 (5|4),3/, 'on the way back'); again.shot('loaded'); await same(again)
})

test('what the compiler says, how ways are found, and paths in pieces', async () => {
  const said = async (path: ObjectPath | undefined, edit?: (p: Project) => void) => (await build(game([{ ...page(square), path }], edit))).diagnostics.map((d) => `${d.severity} ${(d.at as { object?: string }).object}: ${d.message}`)
  assert.deepEqual(await said(square), []); assert.match((await said(undefined))[0]!, /^warning guard: .*no points yet/); assert.match((await said({ mode: 'once', points: [{ x: 11, y: 0 }] }))[0]!, /^error guard: .*leaves the map/); assert.match((await said({ mode: 'once', points: [{ x: 1, y: 0, wait: -1 }] }))[0]!, /^error guard: .*whole cells/)
  assert.match((await said(square, (p) => { p.maps[0]!.collision[5]![6] = 1 }))[0]!, /^warning guard: .*through a wall at 6, 5/); assert.match((await said({ mode: 'circle', points: Array.from({ length: LIMITS.pathPoints + 1 }, (_, i) => ({ x: i % 2, y: 0 })) }))[0]!, /^error guard: .*limit is 64/)
  const o = { x: 4, y: 3 } as MapObject, bent: ObjectPath = { mode: 'circle', points: [{ x: 0, y: 0 }, { x: 2, y: 1 }] }; assert.deepEqual(cornersOf(bent), [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 }]); assert.deepEqual(cellsOf(o, bent), [[4, 3], [5, 3], [6, 3], [6, 4], [5, 4], [4, 4], [4, 3]])
  const walls = ['.....', '.###.', '.....'], wall = (x: number, y: number) => walls[y]![x] === '#'; assert.deepEqual(wayBetween([0, 0], [3, 0], 5, 3, wall), [[3, 0]]); assert.deepEqual(wayBetween([0, 1], [4, 1], 5, 3, wall).length, 3); assert.deepEqual(wayBetween([0, 0], [4, 2], 5, 3, wall).length, 2); assert.deepEqual(wayBetween([1, 1], [1, 1], 5, 3, wall), [])
  const closed = (x: number) => x === 2; assert.deepEqual(wayBetween([0, 0], [4, 2], 5, 3, closed), [[4, 0], [4, 2]], 'straight on without a way around')
  const p = game([page(square)]), piece = takePiece(p, { kind: 'object', map: 'field', id: 'guard' }, 'Piece'); const q = emptyProject('Other'), read = async (f: string) => encodePng(FILES[f]!), put = await preparePiece(piece, q, linksOf(piece, q, []), [], read, read, []); assert.deepEqual(put.object!.pages[0]!.path, square)
})

test('many figures on paths at once do not cost frames', async () => {
  const p = await play(game([page(square)], (q) => { const m = q.maps[0]!; m.objects = Array.from({ length: 15 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, x: i % 11, y: 1 + (i % 5), width: 1, height: 1, pages: [page(square, { solid: i % 2 === 0, speed: 1 + (i % 4) })] })) })); for (let i = 0; i < 6; i++) { p.frame(0, 50); p.shot(`all ${i}`) } await same(p)
})
