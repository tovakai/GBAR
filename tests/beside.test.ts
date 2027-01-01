/** Events that run beside the story: what they do, what stops them, and what they may not touch. Checked in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, emptyPage, loadProject, type Command, type MapObject, type ObjectPage, type Project } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `s${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames }), add = (variable: string, value = 1) => cmd('setVariable', { variable, operation: 'add', value }), put = (variable: string, value: number) => cmd('setVariable', { variable, value })
const forever = (...commands: Command[]) => cmd('repeat', { mode: 'forever', commands }), walk = (direction: string, cells: number, object = 'self', w = true) => cmd('walk', { object, direction, cells, wait: w })
const thing = (id: string, x: number, y: number, page: Partial<ObjectPage>, ...more: Partial<ObjectPage>[]): MapObject => ({ id, name: id, x, y, width: 1, height: 1, pages: [page, ...more].map((g) => ({ ...emptyPage(), solid: false, trigger: 'beside', ...g })) })
/** The tram stop without its own events; the player arrives at (6, 3). */
function game(objects: MapObject[], start: Command[] = [], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null
  p.variables = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, kind: 'number', initial: 0 })); p.maps = p.maps.filter((m) => m.id === 'street')
  const m = p.maps[0]!; m.onEnter = []; m.patches = []; m.objects = objects; p.tests = []
  p.scenes = [{ id: 'opening', name: 'Opening', commands: [cmd('textSpeed', { speed: 0 }), cmd('changeMap', { map: 'street', x: 6, y: 3, direction: 'down', transition: 'cut' }), ...start] }]; p.meta.startScene = 'opening'; edit?.(p); return p }
const build = (p: Project) => compile(p, { readAsset: (f) => nodeFS(demoDir).read(f) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
async function same(pl: Player, lag = 1) {
  const got = await replay(pl); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => { const c = got[i]!; assert.equal(pixelDiff(s, c, 1), 0, `${s.name}, frame ${s.frame}`); assert.deepEqual(c.vars.slice(0, 4), s.vars.slice(0, 4), s.name); assert.deepEqual([c.x, c.y], [s.x, s.y]) })
  const end = got.at(-1)!; assert.ok(end.vblank < 68); assert.ok(end.lag <= lag, `${end.lag} dropped`); return end }
const vars = (pl: Player) => ['a', 'b', 'c', 'd'].map((v) => pl.get(v)), at = (pl: Player) => { const d = pl.sim.debug(); return [d.x, d.y] }

test('several events count at their own pace while the player walks, reads and chooses', async () => {
  const pl = await begin(game([thing('one', 0, 9, { commands: [add('a'), wait(9)] }), thing('two', 1, 9, { commands: [forever(add('b'), wait(20))] }), thing('sign', 6, 2, { trigger: 'action', commands: [cmd('narration', { text: 'They go on.' }), cmd('choice', { options: [{ text: 'Yes', condition: null, commands: [] }, { text: 'No', condition: null, commands: [] }] })] })]))
  pl.free(); const [a0, b0] = vars(pl); pl.frame(KEY.RIGHT, 40); pl.frame(0, 60); const [a1, b1] = vars(pl); assert.equal(a1! - a0!, 10, 'every 10 frames: 9 of waiting and one to start over'); assert.equal(b1! - b0!, 5); assert.notDeepEqual(at(pl), [6, 3]); pl.shot('walked')
  for (let i = 0; i < 60; i++) pl.frame(at(pl)[0]! > 6 ? KEY.LEFT : 0); pl.face('U'); pl.frame(0, 20); pl.tap(KEY.A); pl.frame(0, 20); assert.ok(pl.sim.debug().scriptActive); const [a2] = vars(pl); pl.frame(0, 100); pl.shot('reading'); assert.equal(vars(pl)[0]! - a2!, 10); pl.tap(KEY.A); pl.frame(0, 50); assert.ok(pl.sim.debug().choosing); pl.shot('choosing'); assert.ok(vars(pl)[0]! - a2! >= 15); pl.tap(KEY.A); pl.frame(0, 10); pl.shot('end'); await same(pl)
})

test('a state switches its event on and off; leaving and coming back starts over; pictures pause', async () => {
  const pl = await begin(game([thing('blink', 0, 9, { commands: [] , trigger: 'none' }, { condition: { var: 'd' }, commands: [add('a'), wait(1000)] }), thing('steady', 1, 9, { commands: [add('b'), wait(4)] })],
    [wait(20), put('d', 1), wait(20), put('d', 0), wait(20), put('d', 1), wait(20), cmd('background', { picture: 'tram_night', transition: 'cut' }), put('c', 1), wait(40), cmd('enterExploration', { transition: 'cut' }), wait(20), cmd('changeMap', { map: 'street', x: 6, y: 3, transition: 'cut' }), wait(20)]))
  pl.until(() => pl.get('d') === 1); assert.equal(pl.get('a'), 0); pl.frame(0, 10); assert.equal(pl.get('a'), 1); pl.shot('on'); pl.until(() => pl.get('d') === 0); pl.until(() => pl.get('d') === 1); pl.frame(0, 10); assert.equal(pl.get('a'), 2, 'from the top again')
  pl.until(() => pl.get('c') === 1); pl.frame(0, 2); const b = pl.get('b'); pl.frame(0, 30); assert.equal(pl.get('b'), b, 'nothing happens behind a picture'); pl.shot('picture'); pl.until(() => pl.sim.debug().mode === 'explore'); pl.frame(0, 15); assert.equal(pl.get('a'), 2, 'goes on where it was'); assert.ok(pl.get('b') > b); pl.until(() => pl.get('a') === 3); pl.frame(0, 5); pl.shot('again'); await same(pl)
})

test('a patrol waits for the player, holds still while it is talked to, and keeps to its way', async () => {
  const guard = thing('guard', 12, 3, { sheet: 'walk_ake', solid: true, trigger: 'action', facePlayer: true, commands: [cmd('narration', { text: 'Good evening.' }), walk('down', 1), walk('up', 1)] }), lead = thing('lead', 0, 9, { commands: [walk('left', 4, 'guard'), add('a'), walk('right', 4, 'guard'), add('b')] })
  const q = await begin(game([guard, lead])); q.free(); q.frame(0, 150); q.shot('patrol'); const rounds = vars(q); assert.ok(rounds[0]! >= 1, `${rounds}`); q.frame(0, 400); assert.ok(q.get('b') >= 3); await same(q)
  // In the way: the player stands at (9, 3). The guard comes from the right and has to stop at (10, 3).
  const pl = await begin(game([guard, lead])); pl.free(); pl.walk('R3'); pl.frame(0, 200); const stuck = vars(pl); pl.shot('blocked'); pl.frame(0, 100); assert.deepEqual(vars(pl), stuck, 'waits instead of walking through'); assert.deepEqual(at(pl), [9, 3])
  pl.face('R'); pl.frame(0, 10); pl.tap(KEY.A); pl.frame(0, 30); assert.ok(pl.sim.debug().scriptActive, 'talking'); pl.shot('talking'); pl.frame(0, 60); assert.deepEqual(vars(pl), stuck); pl.tap(KEY.A); pl.frame(0, 20); pl.free(); pl.frame(KEY.DOWN, 20); pl.frame(0, 400); assert.ok(pl.get('b') > stuck[1]!, 'goes on'); pl.shot('goes on')
  await same(pl)
})

test('story and events do not disturb each other: same scene, loops, choices of both, walking, waiting', async () => {
  const shared = (p: Project) => p.scenes.push({ id: 'shared', name: 'Shared', commands: [cmd('repeat', { mode: 'times', times: 5, commands: [add('a'), wait(3)] }), cmd('switch', { variable: 'c', cases: [{ value: 7, commands: [wait(2), add('b', 100)] }], default: [wait(2), add('b', 1)] })] })
  const call = () => cmd('callScene', { scene: 'shared' })
  // The event alone, then story and event at the same time.
  const alone = await begin(game([thing('x', 0, 9, { commands: [call(), wait(1000)] })], [wait(60)], shared)); alone.frame(0, 80); assert.deepEqual([alone.get('a'), alone.get('b')], [5, 1])
  const pl = await begin(game([thing('x', 0, 9, { commands: [call(), wait(1000)] }), thing('y', 1, 9, { commands: [wait(1), call(), wait(1000)] }), thing('far', 20, 3, { sheet: 'walk_ake', commands: [walk('left', 1), walk('right', 1)] }), thing('near', 9, 3, { sheet: 'walk_mira', trigger: 'none' })], [call(), call(), walk('down', 1, 'street/near'), put('d', 9), wait(30)], shared))
  pl.frame(0, 120); assert.deepEqual(vars(pl), [20, 4, 0, 9], 'four times five, and the story did not wait for the one who never stops'); pl.shot('all'); await same(pl)
})

test('effects, sound and tiles beside the dialogue, with the most events a map can have, keep the pace', async () => {
  const lamp = (x: number, t: number) => thing(`lamp${x}`, x, 9, { commands: [cmd('changeTile', { x, y: 3, layer: 'foreground', tile: 3 }), wait(t), cmd('changeTile', { x, y: 3, layer: 'foreground', tile: 5 }), wait(t)] })
  const busy = (i: number) => thing(`busy${i}`, i, 9, { commands: [cmd('repeat', { mode: 'while', condition: 1, commands: [add('a')] })] })
  const music = base.assets.find((a) => a.kind === 'music')!.id, sound = base.assets.find((a) => a.kind === 'sound')!.id
  const pl = await begin(game([lamp(5, 3), lamp(7, 4), lamp(9, 5), busy(0), busy(1), busy(2), thing('fx', 3, 9, { commands: [cmd('shake', { strength: 1, frames: 10 }), cmd('playSound', { sound }), wait(60)] }), thing('walker', 12, 3, { sheet: 'walk_mira', commands: [walk('left', 2), walk('right', 2)] })], [cmd('playMusic', { music }), cmd('weather', { kind: 'rain', amount: 'heavy' }), cmd('waves', { strength: 2 }), cmd('narration', { text: 'All the {shake on}lamps{shake off} at once.', noWait: true }), wait(200)]))
  for (let i = 0; i < 300; i++) { pl.frame(i > 220 ? KEY.RIGHT : 0); if (i % 7 === 0) pl.shot(`busy ${i}`) } const end = await same(pl, 3); console.log(`beside: 8 events, rain, waves: longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
})

test('saving in the middle of a patrol: after loading it starts over from its place', async () => {
  const p = game([thing('guard', 12, 3, { sheet: 'walk_ake', solid: true, commands: [walk('left', 3), add('a'), walk('right', 3), add('b'), wait(20)] }), thing('save', 6, 2, { trigger: 'action', commands: [cmd('saveGame', { slot: 1 })] })])
  const pl = await begin(p); pl.free(); pl.until(() => pl.get('a') === 1); pl.face('U'); pl.frame(0, 4); pl.tap(KEY.A); pl.frame(0, 20); const sram = pl.sim.sram(), fresh = await begin(p); fresh.free(); fresh.frame(0, 200); fresh.shot('x')
  const q = structuredClone(p); q.scenes.push({ id: 'again', name: 'Again', commands: [cmd('loadGame', { slot: 1 })] }); q.meta.startScene = 'again'; const lo = await begin(q, sram); lo.frame(0, 60); const a = lo.get('a'); assert.ok(a >= 1); lo.shot('loaded'); lo.until(() => lo.get('b') >= 2); lo.frame(0, 1)
  // At the end of a round it stands where the map puts it; otherwise it would wander off a little more with every load.
  const look = (x: Player) => { x.shot('place'); return Buffer.from(x.shots.at(-1)!.rgba) }, still = structuredClone(p); still.maps[0]!.objects = [thing('guard', 12, 3, { sheet: 'walk_ake', solid: true, direction: 'right', trigger: 'none' }), p.maps[0]!.objects[1]!]; const ref = await begin(still); ref.free(); ref.face('U'); ref.frame(0, 20)
  const part = (b: Buffer) => Buffer.concat(Array.from({ length: 32 }, (_, y) => b.subarray(((32 + y) * 240 + 11 * 16) * 4, ((32 + y) * 240 + 14 * 16) * 4))); let found = false; for (let i = 0; i < 12 && !found; i++) { found = part(look(lo)).equals(part(look(ref))); lo.frame() } assert.ok(found); await same(lo)
})

test('what cannot run beside the story is an error with a place; limits are explained', async () => {
  const said = async (commands: Command[], edit?: (p: Project) => void) => (await build(game([thing('x', 0, 9, { commands })], [], edit))).diagnostics
  const all = [...COMMANDS.values()]; assert.ok(all.length > 40)
  const talk = await said([cmd('narration', { text: 'Hello' })]); assert.match(talk[0]!.message, /“Narration” belongs to the story/); assert.deepEqual([talk[0]!.severity, talk[0]!.at.object], ['error', 'x'])
  assert.match((await said([walk('left', 1, 'player')]))[0]!.message, /cannot move, turn or hide the player/)
  const nested = await said([cmd('callScene', { scene: 'talk' })], (p) => p.scenes.push({ id: 'talk', name: 'Talk', commands: [cmd('if', { condition: 1, then: [cmd('fade')], else: [] })] })); const e = nested.filter((d) => d.severity === 'error'); assert.equal(e.length, 1); assert.match(e[0]!.message, /“Fade screen”.*called by such an event \(Tram stop: x\)/); assert.deepEqual([e[0]!.at.kind, e[0]!.at.id], ['scene', 'talk'])
  assert.ok(!(await said([cmd('callScene', { scene: 'loop' }), wait(1)], (p) => p.scenes.push({ id: 'loop', name: 'Loop', commands: [wait(1), cmd('callScene', { scene: 'loop' })] }))).some((d) => d.severity === 'error'), 'a scene that calls itself compiles')
  const many = await build(game(Array.from({ length: 9 }, (_, i) => thing(`t${i}`, i, 9, { commands: [wait(1)] })))); assert.match(many.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(), /9 objects with events beside the story; the limit is 8/)
  const run = await build(game([thing('x', 0, 9, { commands: [wait(1)] }), thing('y', 6, 2, { trigger: 'action', commands: [cmd('runObject', { object: 'street/x' })] })])); assert.match(run.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(), /^x has events beside the story, which the story cannot run as well/)
  assert.ok((await said([])).some((d) => /has no commands/.test(d.message)))
})
