/** The projects a new game can start from: no problems, playable to the end, and the same in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { KEY, STARTERS, compile, loadProject, renameProject, serializeProject, starter, viewOf, type StarterId } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, pixelDiff, replay, repo } from './harness.ts'

async function begin(id: StarterId) {
  const { project, files } = starter(id, 'My Game'), r = await compile(project, { readAsset: async (f) => files.get(f)! }); assert.deepEqual(r.diagnostics, [], id)
  const text = serializeProject(project), again = await loadProject(viewOf(text.keys(), async (f) => new TextEncoder().encode(text.get(f)))), by = (l: { id: string }[]) => l.map((x) => x.id).sort(); assert.deepEqual(by(again.scenes), by(project.scenes)); assert.deepEqual([...files.keys()], project.assets.map((a) => a.file))
  return Player.start(project, r)
}
async function same(pl: Player, id: string) {
  const got = await replay(pl, join(repo, 'build/starters', id)); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => { assert.equal(pixelDiff(s, got[i]!, 1), 0, `${id}: ${s.name}`); assert.deepEqual(got[i]!.vars.slice(0, s.vars.length), s.vars) }); assert.ok(got.at(-1)!.vblank < 68, `${id}: ${got.at(-1)!.vblank}`)
}
const start = (pl: Player) => { pl.toChoice(); pl.frame(0, 40); pl.shot('title'); pl.pick(0) }

test('empty: one line', async () => { const pl = await begin('empty'); pl.frame(0, 120); pl.shot('line'); await same(pl, 'empty') })

for (const [answer, ending] of [[0, 'ending_light'], [1, 'ending_home']] as const) test(`visual novel: answer ${answer + 1} leads to ${ending}`, async () => {
  const pl = await begin('novel'); start(pl); pl.toChoice(); pl.shot('choice'); pl.pick(answer); pl.until(() => pl.saw(ending)); pl.frame(0, 130); pl.shot(ending)
  assert.ok(!pl.saw(answer ? 'ending_light' : 'ending_home')); pl.until(() => pl.sim.debug().choosing); pl.frame(0, 30); pl.shot('over'); await same(pl, `novel${answer}`)
})

test('map: out of the house, the chest opens once, Sam counts the coins, START opens the menu', async () => {
  const pl = await begin('map'); start(pl); pl.free(); pl.shot('house'); pl.walk('D3'); pl.free(); pl.frame(0, 10); pl.shot('garden'); assert.deepEqual([pl.sim.debug().x, pl.sim.debug().y], [5, 5])
  pl.walk('D2 R5 D3 R5'); pl.face('R'); pl.walk('A'); pl.free(); assert.equal(pl.get('coins'), 5); pl.frame(0, 10); pl.shot('chest'); pl.walk('A'); pl.free(); assert.equal(pl.get('coins'), 5, 'only once')
  pl.tap(KEY.START); pl.toChoice(); pl.shot('menu'); pl.pick(1); pl.free(); pl.frame(0, 10); pl.shot('saved'); await same(pl, 'map')
})

test('story and map: the conversation leads to the garden, Sam asks, the lantern ends the game', async () => {
  const pl = await begin('both'); start(pl); pl.free(); assert.ok(pl.saw('opening')); pl.walk('D3'); pl.free(); pl.walk('D2 R5 D3 R5'); pl.face('R'); pl.walk('A'); pl.free(); assert.equal(pl.get('has_lantern'), 0, 'locked')
  pl.walk('L5 U2'); pl.face('R'); pl.walk('A'); pl.until(() => pl.saw('sam_asks')); pl.frame(0, 130); pl.shot('sam'); pl.free(); assert.equal(pl.get('asked'), 1); pl.walk('D2 R5'); pl.face('R'); pl.walk('A'); pl.free(); assert.equal(pl.get('has_lantern'), 1); pl.shot('open')
  pl.walk('L5 U2'); pl.face('R'); pl.walk('A'); pl.until(() => pl.saw('ending')); pl.until(() => pl.sim.debug().choosing); pl.frame(0, 30); pl.shot('over'); await same(pl, 'both')
})

test('a copy gets a name of its own', () => { const { project: p } = starter('novel', 'My Game'); renameProject(p, 'Café Nord'); assert.deepEqual([p.meta.name, p.meta.id, p.meta.romTitle, p.meta.title!.heading], ['Café Nord', 'cafe_nord', 'CAF NORD', 'Café Nord']); assert.equal(STARTERS.length, 4) })

test('on the command line: from a starter, and from any project folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-new-')), run = (...a: string[]) => promisify(execFile)(process.execPath, [join(repo, 'packages/core/src/cli.ts'), ...a])
  try {
    await run('new', join(dir, 'one'), '--name', 'One', '--template', 'map'); await run('check', join(dir, 'one')); await run('new', join(dir, 'two'), '--template', join(dir, 'one')); const p = await loadProject(nodeFS(join(dir, 'two'))); assert.deepEqual([p.meta.name, p.maps.length, (await nodeFS(join(dir, 'two')).list('assets')).length], ['two', 2, 3]); await run('check', join(dir, 'two'))
    await assert.rejects(run('new', join(dir, 'two')), /is not empty/); await assert.rejects(run('new', join(dir, 'three'), '--template', 'nothing')); assert.deepEqual(await nodeFS(join(dir, 'three')).list('.'), [], 'nothing is left behind')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
