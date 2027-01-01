/** The composer's picture of a command is what the player sees there. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, Simulator, commandAt, compile, loadProject, stageAt, stagePicture, stageProject, walkCommands, type Command, type Project, type Stage } from '../packages/core/src/index.ts'
import { nodeFS, runtimeWasm } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

const fs = nodeFS(demoDir), cache = new Map<string, unknown>(), demo = await loadProject(fs), wasm = await runtimeWasm(), times: number[] = []
// The stage shows a moment, not what moves by itself: leave out waves and cycling colours.
for (const s of demo.scenes) s.commands = s.commands.filter((c) => c.type !== 'waves')
for (const a of demo.assets) if (a.kind === 'picture') delete a.cycles
const draw = async (p: Project, s: Stage) => { const t = performance.now(), r = await stagePicture(wasm, await compile(stageProject(p, s), { readAsset: (f) => fs.read(f), cache })); times.push(performance.now() - t); return r }
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true }
let n = 0
const cmd = (type: string, f: object = {}): Command => ({ id: `t${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })

/** Plays a scene with the first option everywhere; compares at every text and choice. */
async function play(p: Project, scene: string, skipUnsure: boolean): Promise<number> {
  const r = await compile(p, { readAsset: (f) => fs.read(f), cache, startScene: scene }); assert.ok(r.pack, r.diagnostics.map((d) => d.message).join())
  const loose = new Set(r.diagnostics.filter((d) => d.message.startsWith('Continued text starts on a new page')).map((d) => d.at.command)) // the game starts a new page there, and the compiler says so
  const own = new Map<string, Command>(); walkCommands(p.scenes.find((s) => s.id === scene)!.commands, (c) => { own.set(c.id, c) })
  const sim = await Simulator.create(wasm, r.pack), seen = new Set<string>(); let compared = 0
  for (let steps = 0, quiet = 0; steps < 6000; steps++) {
    sim.step(quiet > 90 ? KEY.A : 0); if (quiet > 90) { sim.step(); quiet = 0 }
    const d = sim.debug(); assert.equal(d.error, 0); if (!d.scriptActive && steps > 5) break
    const id = commandAt(r.sourceMap, d.pc), c = id ? own.get(id) : undefined
    if (!c || !['say', 'narration', 'choice'].includes(c.type)) { quiet = id && !c ? quiet + 1 : 0; continue }
    if (seen.has(id!)) { quiet++; continue }
    seen.add(id!); quiet = 0
    const stage = stageAt(p, scene, id)
    // Where ways meet, the game leaves room for the longer text; the stage shows one of them.
    const box = stage.box; if (box.some((x) => loose.has(x.id)) || (box.some((x) => x.append) && stage.unsure.length)) continue
    if ((skipUnsure && stage.unsure.length) || stage.dark || (c.options as { condition: unknown }[] | undefined)?.some((o) => o.condition) || stage.map || !stage.known) continue
    const want = await draw(p, stage); let hit = false
    for (let k = 0; k < 260 && !hit; k++) { hit = same(sim.render(), want); if (!hit) sim.step() } // typing, moving, the blinking arrow
    assert.ok(hit, `${scene}: ${JSON.stringify(c)}\n${JSON.stringify(stage)}`); compared++
  }
  return compared
}

test('stage: matches the game at every line of every demo scene', async () => {
  let compared = 0; for (const s of demo.scenes) compared += await play(demo, s.id, true)
  assert.ok(compared >= 12, `${compared}`); console.log(`demo: ${compared} lines compared`)
})

test('stage: matches the game in random scenes', async () => {
  let seed = 11; const r = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % k }, pick = <T,>(l: readonly T[]) => l[r(l.length)]!
  const p = structuredClone(demo), pictures = p.assets.filter((a) => a.kind === 'picture').map((a) => a.id)
  for (const k of [1, 2, 3]) p.characters.push({ ...structuredClone(p.characters[0]!), id: `copy${k}`, name: `Copy ${k}` })
  const pos = () => ({ position: pick(['far left', 'left', 'center', 'right', 'far right', 'custom']), x: r(300) - 30, y: 120 + r(60) })
  const make = (d: number): Command => {
    const who = pick(p.characters), character = who.id, expression = pick(who.expressions).id, text = pick(['Short.', 'A longer line that certainly needs more than one row on the screen.', 'Two\nrows {pause 5}here.'])
    switch (r(d > 1 ? 11 : 14)) {
      case 0: return cmd('background', { picture: pick([...pictures, '']), transition: pick(['cut', 'fade']), keepCharacters: !r(2) })
      case 1: case 2: case 3: return cmd('showCharacter', { character, expression, ...pos(), layer: r(4), entrance: pick(['none', 'none', 'from left']), frames: 6 })
      case 4: return cmd('hideCharacter', { character: pick(['', character, character]) })
      case 5: return cmd('moveCharacter', { character, ...pos(), frames: r(20), wait: !r(2) })
      case 6: return cmd('expression', { character, expression })
      case 7: return cmd('say', { speaker: character, expression: r(2) ? expression : '', text })
      case 8: return cmd('narration', { text, append: !r(3) })
      case 9: return cmd('hideBox')
      case 10: return cmd('wait', { frames: 2 })
      case 11: return cmd('if', { condition: 1, then: list(d + 1), else: list(d + 1) })
      case 12: return cmd('choice', { options: [{ text: 'One', condition: null, commands: list(d + 1) }, { text: 'Two', condition: null, commands: list(d + 1) }] })
      default: return cmd('repeat', { mode: 'times', times: 1, commands: [...list(d + 1), ...(r(3) ? [] : [cmd('break')])] })
    }
  }
  const list = (d: number): Command[] => Array.from({ length: d ? 1 + r(3) : 12 }, () => make(d))
  let compared = 0, scenes = 0
  for (; scenes < 60; scenes++) {
    p.scenes = [{ id: 'a', name: 'a', commands: [cmd('background', { picture: pictures[0], transition: 'cut' }), ...list(0), cmd('narration', { text: 'End.' })] }]; p.meta.startScene = 'a'; p.meta.menuScene = null; p.maps = []
    let over = !!stageAt(p, 'a').tooMany.length; walkCommands(p.scenes[0]!.commands, (c) => { over ||= !!stageAt(p, 'a', c.id).tooMany.length }) // in branches too: that is a build error
    if (!over) compared += await play(p, 'a', false)
  }
  times.sort((a, b) => a - b); console.log(`random: ${compared} lines compared; drawing one takes ${times[times.length >> 1]!.toFixed(0)} ms, 95%: ${times[Math.floor(times.length * 0.95)]!.toFixed(0)} ms`)
  assert.ok(compared > 100)
})

test('stage: called scenes, branches that disagree, and who is responsible', () => {
  const p = structuredClone(demo), [a, b] = demo.characters.map((c) => c.id) as [string, string]
  const show = cmd('showCharacter', { character: a, expression: 'neutral', position: 'left' }), other = cmd('showCharacter', { character: b, expression: 'neutral' }), move = cmd('moveCharacter', { character: b, position: 'custom', x: 99, y: 150 })
  const jump = cmd('if', { condition: { var: 'x' }, then: [cmd('hideCharacter'), cmd('return')], else: [] }), split = cmd('if', { condition: { var: 'x' }, then: [move], else: [] }), line = cmd('say', { speaker: b, expression: 'neutral', text: 'x' }), call = cmd('callScene', { scene: 'sub' })
  p.scenes = [{ id: 'main', name: '', commands: [show, call, jump, split, line] }, { id: 'sub', name: '', commands: [other, cmd('callScene', { scene: 'main' })] }]
  const s = stageAt(p, 'main', line.id)
  assert.equal(s.known, false); assert.deepEqual(s.slots.map((x) => x?.character), [a, b, undefined, undefined])
  assert.deepEqual([s.slots[1]!.x, s.slots[1]!.y, s.slots[1]!.place, s.slots[1]!.look, s.slots[1]!.enter], [99, 150, { scene: 'main', command: move.id }, { scene: 'main', command: line.id }, { scene: 'sub', command: other.id }])
  assert.deepEqual(s.unsure.map((u) => u.command), [split.id], 'the branch that returns does not count')
  assert.deepEqual(stageAt(p, 'main', move.id).slots[1]!.x, 99); assert.deepEqual(stageAt(p, 'nowhere').slots, [null, null, null, null])
})
