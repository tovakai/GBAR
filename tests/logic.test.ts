/** Commands as boxes and arrows: the game must take exactly the ways that are drawn. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, History, KEY, Simulator, canLead, commandPlaces, compile, connect, connectProblem, disconnect, emptyProject, loadProject, logicOf, walkCommands, type Command, type Logic, type LogicBox, type Project } from '../packages/core/src/index.ts'
import { nodeFS, runtimeWasm } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `c${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const add = (v = 1) => cmd('setVariable', { variable: 'x', operation: 'add', value: v }), wait = () => cmd('wait', { frames: 1 }), when = (value: number, then: Command[], other: Command[] = []) => cmd('if', { condition: { op: 'gt', args: [{ var: 'x' }, value] }, then, else: other })
const boxOf = (l: Logic, id: string) => l.boxes.find((b) => b.commands.some((c) => c.id === id) || b.id === id)!
function project(commands: Command[]): Project { const p = emptyProject('L'); p.variables = [{ id: 'x', name: 'x', kind: 'number', initial: 0 }]; p.scenes = [{ id: 'opening', name: 'O', commands }]; return p }
async function play(p: Project, frames = 300): Promise<string[]> {
  const r = await compile(p, { readAsset: (f) => nodeFS(demoDir).read(f) }); assert.ok(r.pack, r.diagnostics.map((d) => d.message).join())
  const sim = await Simulator.create(await runtimeWasm(), r.pack), h = new History(commandPlaces(p), r.sourceMap)
  for (let i = 0; i < frames; i++) { sim.step(i % 12 === 5 ? KEY.A : i % 31 === 7 ? KEY.DOWN : 0); h.add(sim.trace(), i) }
  assert.ok(h.entries.length < 500, 'nothing forgotten'); return h.entries.flatMap((e) => Array<string>(e.count).fill(e.id))
}
/** Commands that run without leaving a trace are passed on the way. */
function leads(l: Logic, a: string, b: string): boolean {
  const seen = new Set<string>(), visit = (x: LogicBox, i: number): boolean => {
    for (; i < x.commands.length; i++) { if (x.commands[i]!.id === b) return true; if (x.commands[i]!.type !== 'label') return false }
    return x.outs.some((o) => { if (!o.to || seen.has(o.to)) return false; seen.add(o.to); return visit(boxOf(l, o.to), 0) })
  }, from = boxOf(l, a)
  return visit(from, from.commands.findIndex((c) => c.id === a) + 1)
}
const tidy = (l: Logic) => { for (const [i, a] of l.boxes.entries()) for (const b of l.boxes.slice(i + 1)) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.id} overlaps ${b.id}`) }

test('the game only takes ways that are drawn, in random scripts with loops, branches and jumps', async () => {
  let seed = 7, steps = 0; const r = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % k }
  for (let round = 0; round < 40; round++) {
    const list = (depth: number, loop: boolean): Command[] => Array.from({ length: r(4) + (depth ? 0 : 3) }, () => {
      const k = r(depth > 2 ? 3 : 9), sub = (l = loop) => list(depth + 1, l)
      return k < 2 ? add(r(3)) : k === 2 ? (loop && !r(3) ? cmd('break') : wait()) : k === 3 || k === 4 ? when(r(6), sub(), sub()) : k === 5 ? cmd('repeat', { mode: 'times', times: 1 + r(3), commands: [wait(), ...sub(true)] })
        : k === 6 ? cmd('switch', { variable: 'x', cases: [{ value: r(4), commands: sub() }, { value: 4 + r(4), commands: sub() }], default: sub() }) : k === 7 ? cmd('random', { branches: [{ weight: 1, commands: sub() }, { weight: 2, commands: sub() }] })
          : cmd('choice', { options: [{ text: 'A', condition: null, commands: sub() }, { text: 'B', condition: null, commands: sub() }] })
    })
    const script = list(0, false)
    for (let k = 0; k < 2; k++) { // forward arrows only, so that every script ends
      const l = logicOf(script), from = l.boxes.filter(canLead), a = from[r(from.length)]; if (!a) break
      const later = l.boxes.slice(l.boxes.indexOf(a) + 1).filter((b) => !connectProblem(script, a, b)), b = later[r(later.length || 1)]; if (b) connect(script, a, b)
    }
    const l = logicOf(script), ran = await play(project(script)); tidy(l)
    ran.forEach((id, i) => { if (i) assert.ok(leads(l, ran[i - 1]!, id), `round ${round}: ${ran[i - 1]} -> ${id}`); assert.ok(boxOf(l, id).reachable, 'what ran is not called unreachable') }); steps += ran.length
  }
  assert.ok(steps > 300, `${steps} steps`)
})

test('arrows become jumps; changing and removing them cleans up', async () => {
  const a = add(), skip = add(100), b = add(5), c = add(7), yes = when(0, [], [add(50)]), script = [a, yes, skip, b, wait(), c], before = structuredClone(script)
  let l = logicOf(script); const empty = l.boxes.find((x) => x.kind === 'empty')!; assert.deepEqual(empty.slot, { parent: yes.id, path: ['then'], index: 0 })
  assert.match(connectProblem(script, boxOf(l, yes.id), boxOf(l, skip.id))!, /below the branch/); assert.match(connectProblem(script, empty, boxOf(l, skip.id))!, /already/)
  // In the middle of a run nothing can be aimed at, so the run is split by a label first.
  script.splice(3, 0, cmd('label', { name: 'mine' })); l = logicOf(script); const jump = connect(script, l.boxes.find((x) => x.kind === 'empty')!, boxOf(l, b.id)); assert.deepEqual(yes.then, [{ id: jump, type: 'jump', name: 'mine' }], 'uses the label that is there')
  assert.deepEqual(await play(project(script)), [a.id, yes.id, jump, b.id, script[5]!.id, c.id])
  l = logicOf(script); const again = connect(script, boxOf(l, jump), boxOf(l, a.id)); assert.equal(script[0]!.name, 'place_1'); assert.equal((yes.then as Command[]).length, 1); assert.equal(script[4]!.name, 'mine', 'labels of the author stay')
  l = logicOf(script); const end = connect(script, boxOf(l, again), boxOf(l, 'end')); assert.equal(script[0]!.id, a.id, 'the label made for the arrow is gone'); assert.deepEqual(yes.then, [{ id: end, type: 'return' }]); assert.deepEqual(await play(project(script)), [a.id, yes.id, end])
  ;(yes.then as Command[]).pop(); script.splice(3, 1); assert.deepEqual(script, before)
  l = logicOf(script); const two = connect(script, l.boxes.find((x) => x.kind === 'empty')!, boxOf(l, a.id)); disconnect(script, two); assert.deepEqual(script, before)
})

test('Repeat: an arrow from inside means the next round, none leads in from outside', async () => {
  const first = when(1, []), rest = add(), loop = cmd('repeat', { mode: 'times', times: 3, commands: [wait(), add(), first, rest] }), script = [add(0), loop, add(0)]
  let l = logicOf(script); assert.match(connectProblem(script, boxOf(l, script[0]!.id), boxOf(l, rest.id))!, /into a Repeat/)
  connect(script, l.boxes.find((x) => x.kind === 'empty')!, boxOf(l, loop.id)); const ran = await play(project(script)); assert.equal(ran.filter((x) => x === first.id).length, 3, 'three rounds, not endless'); assert.equal(ran.filter((x) => x === rest.id).length, 1); assert.equal(ran.at(-1), script[2]!.id)
  const forever = [cmd('repeat', { mode: 'forever', commands: [wait()] }), add()]; l = logicOf(forever); assert.equal(boxOf(l, forever[1]!.id).reachable, false); (forever[0]!.commands as Command[]).push(cmd('break')); assert.equal(boxOf(logicOf(forever), forever[1]!.id).reachable, true)
  assert.equal(logicOf([cmd('jump', { name: 'nowhere' })]).boxes[0]!.outs[0]!.to, null); assert.equal(logicOf([]).boxes.length, 1)
})

test('long runs fold, every command of the demo is in one box, and a large script is quick', async () => {
  const long = Array.from({ length: 30 }, () => add()); let l = logicOf(long); assert.deepEqual(l.boxes[0]!.rows.map((x) => typeof x === 'number' ? x : 0).filter(Boolean), [22]); assert.equal(l.boxes[0]!.rows.length, 9); assert.equal(logicOf(long, () => true).boxes[0]!.rows.length, 30)
  const p = await loadProject(nodeFS(demoDir)), lists = [...p.scenes.map((s) => s.commands), ...p.maps.flatMap((m) => [m.onEnter, ...m.objects.flatMap((o) => o.pages.map((g) => g.commands))])]
  for (const x of lists) { const all: string[] = []; walkCommands(x, (c) => { all.push(c.id) }); l = logicOf(x); assert.deepEqual(l.boxes.flatMap((b) => b.commands.map((c) => c.id)), all); tidy(l) }
  const big = Array.from({ length: 1000 }, () => when(1, [add(), when(2, [add()])], [add()])), t = performance.now(); assert.ok(logicOf(big).boxes.length > 5000); assert.ok(performance.now() - t < 1000)
})
