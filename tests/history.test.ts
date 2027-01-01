import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, History, KEY, Simulator, commandPlaces, compile, emptyProject, loadProject, migrations, saveProject, type Command, type Project } from '../packages/core/src/index.ts'
import { nodeFS, runtimeWasm } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cmd = (id: string, type: string, f: Record<string, unknown> = {}): Command => ({ id, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
async function record(p: Project, frames: number, keys: (i: number) => number = () => 0) {
  const r = await compile(p, { readAsset: (f) => nodeFS(demoDir).read(f) }); assert.ok(r.pack, r.diagnostics.map((d) => d.message).join())
  const sim = await Simulator.create(await runtimeWasm(), r.pack), h = new History(commandPlaces(p), r.sourceMap)
  for (let i = 0; i < frames; i++) { sim.step(keys(i)); h.add(sim.trace(), i) }
  return h
}

test('history: order, results, loops and choices, including many commands in one frame', async () => {
  const p = emptyProject('H'); p.variables = ['x', 'y'].map((id) => ({ id, name: id, kind: 'number', initial: 0 }))
  const x = { var: 'x' }, add = (id: string, n: number) => cmd(id, 'setVariable', { variable: 'x', operation: 'add', value: n })
  p.scenes = [{ id: 'opening', name: 'O', commands: [
    add('a', 3), cmd('if1', 'if', { condition: { op: 'gt', args: [x, 2] }, then: [add('b', 4)], else: [add('never', 1)] }), cmd('if2', 'if', { condition: { op: 'gt', args: [x, 9] }, then: [add('never2', 1)], else: [] }),
    cmd('sw', 'switch', { variable: 'x', cases: [{ value: 7, commands: [cmd('c', 'callScene', { scene: 'sub' })] }], default: [] }), cmd('rep', 'repeat', { mode: 'times', times: 2, commands: [add('d', 1)] }),
    cmd('w1', 'wait', { frames: 2 }), cmd('rnd', 'random', { branches: [{ weight: 0, commands: [] }, { weight: 5, commands: [] }] }),
    cmd('ch', 'choice', { options: [{ text: 'One', condition: null, commands: [] }, { text: 'Two', condition: null, commands: [add('e', 1)] }] }), cmd('end', 'label', { name: 'end' }), cmd('last', 'hideBox') ] },
  { id: 'sub', name: 'S', commands: [cmd('s', 'setVariable', { variable: 'y', value: 1 })] }]
  const h = await record(p, 60, (i) => (i === 20 ? KEY.DOWN : i === 30 ? KEY.A : 0))
  assert.deepEqual(h.entries.map((e) => `${e.id}${e.result && ` ${e.result}`}`), ['a = 3', 'if1 yes', 'b = 7', 'if2 no', 'sw x is 7', 'c', 's = 1', 'rep', 'd = 8', 'rep', 'd = 9', 'rep', 'w1', 'rnd branch 2 of 2', 'ch Two', 'e = 10', 'last'])
  assert.ok(!h.ran.has('never') && h.ran.has('e')); assert.ok(h.entries.at(-1)!.frame >= 30 && h.entries[0]!.frame < 3)
})

test('history: endless scripts stay bounded', async () => {
  const p = emptyProject('H'); p.scenes[0]!.commands = [cmd('r', 'repeat', { mode: 'forever', commands: [cmd('w', 'wait', { frames: 1 }), cmd('f', 'hideBox')] })]
  const h = await record(p, 3000); assert.equal(h.entries.length, 500)
  p.scenes[0]!.commands = [cmd('r', 'repeat', { mode: 'forever', commands: [cmd('w', 'wait', { frames: 1 })] })]; assert.ok((await record(p, 50)).entries.length < 500)
})

test('test setups: stored with the project, upgraded from format 4, and not part of the game', async () => {
  const p = await loadProject(nodeFS(demoDir)), files = new Map<string, any>(); migrations[4]!(files); assert.deepEqual(files.get('tests.json'), [])
  const build = async (q: Project) => (await compile(q, { readAsset: (f) => nodeFS(demoDir).read(f) })).pack!
  const before = await build(p); p.tests.push({ id: 't', name: 'T', place: { kind: 'map', id: p.maps[0]!.id, x: 1, y: 2 }, values: { trust: 3 }, emptySaves: true })
  assert.ok(Buffer.from(before).equals(Buffer.from(await build(p))))
  const dir = await mkdtemp(join(tmpdir(), 'reverie-setup-')); try { await saveProject(nodeFS(dir), p); assert.deepEqual((await loadProject(nodeFS(dir))).tests, p.tests) } finally { await rm(dir, { recursive: true, force: true }) }
})
