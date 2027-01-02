import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Project } from '../packages/core/src/index.ts'
import { Player, compileDir, demoDir, pixelDiff, repo, replay } from './harness.ts'
import { KEY, TITLE_ID } from '../packages/core/src/index.ts'

const APARTMENT = 0, HALLWAY = 1, STREET = 2
const mapId = (p: Player, n: number) => p.project.maps.findIndex((m) => m.id === ['apartment', 'hallway', 'street'][n])
const onMap = (p: Player, n: number) => assert.equal(p.sim.debug().map, mapId(p, n))

/** Samples the picture regularly, so parity covers transitions and movement too. */
function sampled(p: Player, every: number) {
  const step = p.frame.bind(p)
  p.frame = (k = 0, n = 1) => { for (let i = 0; i < n; i++) { step(k, 1); if (p.keys.length % every === 0) p.shot(`auto_${p.keys.length}`) } }
}
async function verify(p: Player, save?: string) {
  const got = await replay(p, save)
  assert.equal(got.length, p.shots.length)
  for (const s of p.shots) {
    const c = got.find((x) => x.frame === s.frame)!
    assert.equal(c.error, 0, `${s.name}: runtime error`)
    assert.deepEqual({ map: c.map, x: c.x, y: c.y, vars: c.vars.slice(0, s.vars.length) }, { map: s.map, x: s.x, y: s.y, vars: s.vars }, `${s.name}: state`)
    // mGBA rounds brightness fades differently by at most one of 31 steps.
    const d = pixelDiff(s, c, 1)
    assert.equal(d, 0, `${s.name}: ${d} pixels differ at frame ${s.frame}`)
  }
  return got
}
async function start(edit?: (p: Project) => void) {
  const { project, result } = await compileDir(demoDir, edit)
  assert.deepEqual(result.diagnostics, [])
  const p = await Player.start(project, result); p.toChoice(); p.shot('title'); p.pick(0); p.until(() => p.command() !== TITLE_ID); return p
}
const solveFuses = (p: Player) => { p.face('U'); p.tap(KEY.A); p.free(); p.walk('R2'); p.face('U'); p.tap(KEY.A); p.free() }

test('demo: hidden ending, compared with mGBA throughout', async () => {
  const p = await start(); sampled(p, 11)
  p.frame(0, 100); p.shot('opening'); p.free(); p.frame(0, 20); p.shot('apartment'); onMap(p, APARTMENT)
  p.walk('U3 L2'); p.face('U'); p.tap(KEY.A); p.toChoice(); p.shot('photo_choice'); p.pick(0); p.free()
  assert.equal(p.get('kept_photo'), 1)
  p.walk('R7 U1'); p.free(); p.frame(0, 40); onMap(p, HALLWAY); p.shot('hallway_dark')
  const before = p.sim.debug()
  p.walk('D1 R9'); p.tap(KEY.A); p.toChoice(); p.shot('mira_choice')
  assert.equal(p.sim.debug().mode, 'narrative')
  p.pick(2); p.free(); p.frame(0, 10)
  const after = p.sim.debug()
  assert.equal(after.mode, 'explore'); assert.deepEqual([after.x, after.y], [before.x + 9, before.y + 1], 'position survives narrative mode')
  assert.equal(p.get('trust'), 3); assert.equal(p.get('mira_knows'), 1)
  // Back home: the photograph has changed.
  p.walk('L9 U2'); p.free(); p.frame(0, 40); onMap(p, APARTMENT); p.walk('L7'); p.face('U'); p.tap(KEY.A); p.frame(0, 50); p.shot('photo_changed'); p.free()
  p.walk('R7 U1'); p.free(); p.frame(0, 40)
  p.walk('R5'); solveFuses(p); assert.equal(p.get('power_on'), 1); p.frame(0, 10); p.shot('hallway_lit')
  // And again: the room is distorted now.
  p.walk('L7 U1'); p.free(); p.frame(0, 40); p.shot('apartment_distorted'); p.walk('U1'); p.free(); p.frame(0, 40)
  p.walk('R14 U1'); p.free(); p.frame(0, 40); onMap(p, STREET); p.shot('street')
  p.walk('R3 U1 R6 D1'); p.tap(KEY.A); p.toChoice(); p.shot('tram_choice')
  p.pick(1); p.until(() => p.saw('ending_morning')); p.frame(0, 330); p.shot('ending')
  // The game restarts from the beginning with fresh variables.
  p.until(() => p.get('kept_photo') === 0); p.frame(0, 60)
  assert.equal(p.get('power_on'), 0)
  assert.ok(p.saw('ending_morning') && !p.saw('ending_tram'))
  const got = await verify(p, join(repo, 'build/shots'))
  assert.ok(got.at(-1)!.vblank < 68, `commit took ${got.at(-1)!.vblank} of 68 VBlank lines`)
  console.log(`dropped frames: ${got.at(-1)!.lag}, longest commit: ${got.at(-1)!.vblank}/68 lines`)
  assert.ok(got.at(-1)!.lag <= 2, `${got.at(-1)!.lag} dropped frames`)
})

for (const walking of ['grid', 'diagonal', 'free'] as const) test(`demo: plain ending is reachable without the hidden flag, walking: ${walking}`, async () => {
  const p = await start((q) => { q.meta.player.walking = walking })
  p.free(); p.walk('U3 R5 U1'); p.free(); p.frame(0, 40)
  p.walk('D1 R9'); p.tap(KEY.A); p.toChoice(); p.pick(0); p.free()
  assert.equal(p.get('trust'), 2)
  p.walk('U1 L4'); solveFuses(p); p.walk('R7 U1'); p.free(); p.frame(0, 40); onMap(p, STREET)
  p.walk('R3 U1 R6 D1'); p.tap(KEY.A); p.toChoice(); p.shot('two_options'); p.pick(1); p.free()
  assert.equal(p.sim.debug().mode, 'explore', 'second option is "Not yet"; the photograph option is hidden')
  p.tap(KEY.A); p.toChoice(); p.pick(0)
  p.until(() => p.get('power_on') === 0); p.shot('restarted')
  assert.ok(p.saw('ending_tram') && !p.saw('ending_morning'))
  await verify(p)
})

test('demo: wrong switches do not solve the puzzle', async () => {
  const p = await start()
  p.free(); p.walk('U3 R5 U1'); p.free(); p.frame(0, 40); p.walk('R6'); p.face('U'); p.tap(KEY.A); p.free()
  p.walk('L1'); solveFuses(p)
  assert.deepEqual([p.get('switch_left'), p.get('switch_middle'), p.get('switch_right'), p.get('power_on')], [1, 1, 1, 0])
})

test('demo: saving on the street, power off, continuing to an ending', async () => {
  const p = await start(); p.free(); p.walk('U3 R5 U1'); p.free(); p.frame(0, 40); p.walk('R5'); solveFuses(p)
  p.walk('R7 U1'); p.free(); p.frame(0, 40); onMap(p, STREET); p.walk('R3 U1')
  p.tap(KEY.START); p.toChoice(); p.shot('start_menu'); p.pick(1); p.free(); p.frame(0, 10); const saved = p.sim.debug(); p.shot('saved_here')
  await verify(p, join(repo, 'build/shots'))
  const { project, result } = await compileDir(demoDir), q = await Player.start(project, result, p.sim.sram())
  q.toChoice(); q.shot('title_continue'); q.pick(0); q.free(); q.frame(0, 10); q.shot('continued'); onMap(q, STREET)
  assert.deepEqual([q.sim.debug().x, q.sim.debug().y, q.get('power_on')], [saved.x, saved.y, 1])
  q.walk('R6 D1'); q.tap(KEY.A); q.toChoice(); q.pick(0); q.until(() => q.get('been_here') === 1)
  q.until(() => q.waitKind() === 'choice' && q.get('power_on') === 0); assert.equal(q.get('been_here'), 1, 'kept after the restart')
  await verify(q, join(repo, 'build/shots'))
})

test('the ROM starts after the menu of a flash cartridge, which leaves interrupts, DMA and sound running', async () => {
  const { project, result } = await compileDir(demoDir), p = await Player.start(project, result)
  p.toChoice(); p.frame(0, 4); p.shot('title'); const [clean, dirty] = [(await replay(p))[0]!, (await replay(p, undefined, true))[0]!]
  assert.equal(dirty.error, 0); assert.equal(pixelDiff(p.shots[0]!, dirty, 1), 0); assert.deepEqual(dirty.rgb, clean.rgb); assert.deepEqual(dirty.vars, clean.vars)
})
