/** Text that continues the last one stays inside the box, whatever came before it. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, Simulator, compile, emptyProject, type Command, type Project } from '../packages/core/src/index.ts'
import { runtimeWasm } from '../packages/core/src/node.ts'
import { Player, pixelDiff, replay } from './harness.ts'

const wasm = await runtimeWasm(), loadWasm = async () => wasm

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `c${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const tell = (text: string, f: Record<string, unknown> = {}) => cmd('narration', { text, ...f }), on = (text: string, f: Record<string, unknown> = {}) => tell(text, { append: true, ...f })
const flag = { var: 'v' }, when = (then: Command[], other: Command[] = []) => cmd('if', { condition: flag, then, else: other }), choose = (...l: Command[][]) => cmd('choice', { options: l.map((commands, i) => ({ text: `Option ${i}`, condition: null, commands })) })
const LONG = 'A longer line that certainly needs more than one row on the screen.', MORE = ' And this goes on for a while, until it needs yet another row.'
function game(scenes: Command[][], edit?: (p: Project) => void): Project { const p = emptyProject('Text'); p.variables = [{ id: 'v', name: 'V', kind: 'flag', initial: 0 }]; p.scenes = scenes.map((commands, i) => ({ id: i ? `s${i}` : 'opening', name: `S${i}`, commands: [...(i ? [] : [cmd('textSpeed', { speed: 0 })]), ...commands] })); edit?.(p); return p }
const build = async (p: Project) => { const r = await compile(p, { readAsset: async () => { throw new Error('none') } }); assert.ok(r.pack, r.diagnostics.map((d) => d.message).join()); return r }
const fresh = (r: Awaited<ReturnType<typeof build>>) => r.diagnostics.filter((d) => d.message.startsWith('Continued text starts on a new page')).length
/** The frame of the box: its outer two pixels. Without a box, or under a menu, the same picture as before counts. */
const BOX = emptyProject('x').meta.ui.box, x0 = BOX.x * 8, y0 = BOX.y * 8, x1 = x0 + BOX.width * 8 - 1, y1 = y0 + BOX.height * 8 - 1
const edge = (rgba: ArrayLike<number>) => { let h = ''; const px = (x: number, y: number) => { const i = (y * 240 + x) * 4; h += `${rgba[i]},${rgba[i + 1]},${rgba[i + 2]};` }; for (const d of [0, 1, 2]) { for (let y = y0 + 4; y <= y1 - 4; y++) { px(x0 + d, y); px(x1 - d, y) } } return h }

test('what stands between two texts does not make the second run over the edge, and needs no new page', async () => {
  const mid: [string, Command[]][] = [['nothing', []], ['a wait', [cmd('wait', { frames: 2 })]], ['a variable', [cmd('setVariable', { variable: 'v', value: 1 })]], ['a choice', [choose([], [cmd('wait', { frames: 2 })])]], ['a branch', [when([on(' Yes.')], [cmd('wait', { frames: 2 })])]], ['a comment', [cmd('comment', { text: 'x' })]]]
  const want = await play(game([[tell(LONG), on(MORE)]]))
  for (const [name, l] of mid) { const r = await build(game([[tell(LONG), ...l, on(MORE)]])); assert.equal(fresh(r), 0, name); const got = await play(game([[tell(LONG), ...l, on(MORE)]])); if (name !== 'a branch') assert.ok(same(got.at(-1)!, want.at(-1)!), name) }
})
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true }
/** The picture each time the text waits for a key. */
async function play(p: Project): Promise<Uint8ClampedArray[]> {
  const sim = await Simulator.create(await loadWasm(), (await build(p)).pack!), out: Uint8ClampedArray[] = []
  for (let i = 0; i < 40 && (sim.debug().scriptActive || i < 2); i++) { for (let k = 0; k < 40; k++) sim.step(); out.push(Uint8ClampedArray.from(sim.render())); sim.step(KEY.A) }
  for (const o of out) for (let y = y1 - 12; y < y1 - 3; y++) o.fill(0, (y * 240 + x1 - 18) * 4, (y * 240 + x1 - 3) * 4) // the blinking arrow
  return out.filter((x, i) => i === 0 || !same(x, out[i - 1]!))
}

test('unknown text before: a new page, a key only if something is unread, no empty box', async () => {
  const scene = (waits: boolean, before = true) => game([[...(before ? [tell('Before.', { noWait: !waits })] : []), cmd('label', { name: 'x' }), on('After it.'), cmd('wait', { frames: 90 })]])
  for (const [waits, before, key] of [[true, true, 'read'], [false, true, 'unread'], [false, false, 'empty']] as const) {
    const p = scene(waits, before), r = await build(p); assert.equal(fresh(r), 1, key)
    const pl = await Player.start(p, r); pl.frame(0, 30); pl.shot(`${key} first`); pl.tap(KEY.A); pl.frame(0, 30); pl.shot(`${key} second`)
    const alone = await Player.start(game([[tell('After it.'), cmd('wait', { frames: 90 })]]), await build(game([[tell('After it.'), cmd('wait', { frames: 90 })]]))); alone.frame(0, 30); alone.shot('alone')
    const shows = pl.shots[key === 'empty' ? 0 : 1]!, text = (s: { rgba: ArrayLike<number> }) => Array.from({ length: 200 }, (_, x) => Array.from({ length: 36 }, (_, y) => s.rgba[((y0 + 4 + y) * 240 + x + x0 + 6) * 4]!)).flat()
    assert.ok(same(text(shows), text(alone.shots[0]!)), `${key}: only the new text`); if (key !== 'empty') assert.ok(!same(text(pl.shots[0]!), text(shows)), `${key}: the old text was there to read`)
    const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name))
  }
})

test('in random scenes text never touches the frame', async () => {
  let seed = Number(process.env.SEED ?? 5); const rnd = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % k }, any = <T>(l: readonly T[]): T => l[rnd(l.length)]!
  const words = () => Array.from({ length: 1 + rnd(14) }, () => any(['a', 'tram', 'stops', 'Waiting', 'photographs', 'in', '{pause 2}late', 'snow.', '{color accent}red{color text}', '\n'])).join(' ')
  const list = (d: number): Command[] => Array.from({ length: 2 + rnd(4) }, () => step(d)).flat()
  const step = (d: number): Command[] => { switch (rnd(d > 2 ? 9 : 14)) {
    case 0: case 1: return [tell(words(), { noWait: !rnd(3) })]; case 2: case 3: case 4: case 5: return [on(words(), { noWait: !rnd(3) })]; case 6: return [any([cmd('hideBox'), cmd('wait', { frames: 2 }), cmd('caption', { text: 'Big', y: 3 })])]; case 7: return [cmd('wait', { frames: 1 })]; case 8: return [cmd('callScene', { scene: `s${1 + rnd(2)}` })]
    case 9: return [cmd('setVariable', { variable: 'v', value: { op: 'rand', args: [2] } }), when(list(d + 1), rnd(2) ? list(d + 1) : [])]; case 10: return [choose(list(d + 1), rnd(2) ? list(d + 1) : [])]; case 11: return [cmd('repeat', { mode: 'times', times: 2, commands: [...list(d + 1), when([cmd('break')]), ...list(d + 1)] })]
    case 12: { const name = `l${n++}`; return [when([cmd('jump', { name })]), ...list(d + 1), cmd('label', { name })] } default: return [cmd('random', { branches: [1, 2].map((weight) => ({ weight, commands: list(d + 1) })) })] } }
  let shown = 0, continued = 0
  for (let i = 0; i < Number(process.env.GAMES ?? 40); i++) {
    const text = (l: Command[]): Command[] => l, p = game([text([tell(words()), ...list(0), ...list(0)]), [on(words()), ...list(2)], [tell(words()), ...list(2).filter((c) => c.type !== 'callScene')]], (q) => { q.scenes[1]!.commands = q.scenes[1]!.commands.filter((c) => c.type !== 'callScene'); if (rnd(2)) { q.scenes.push({ id: 'menu', name: 'Menu', commands: [tell(words()), on(words())] }); q.meta.menuScene = 'menu' } })
    const r = await build(p), sim = await Simulator.create(await loadWasm(), r.pack!); continued += JSON.stringify(p.scenes).split('"append":true').length - 1
    const clean = await Simulator.create(await loadWasm(), (await build(game([[tell('x')]]))).pack!); for (let k = 0; k < 30; k++) clean.step(); const frame = edge(clean.render()), none = edge(new Uint8ClampedArray(240 * 160 * 4).fill(0))
    for (let f = 0; f < 700; f++) { sim.step(f % 4 ? 0 : rnd(40) ? KEY.A : KEY.START); const d = sim.debug(); if (d.error === 4) break; assert.equal(d.error, 0); if (!d.scriptActive && f > 5) break // 4: scenes that call each other
     ; if (f % 2) continue; const e = edge(sim.render()); if (e === frame) shown++; else assert.ok(e === none || !/[1-9]/.test(e.replace(/255/g, '')), `game ${i}, frame ${f}: something is on the frame`) }
  }
  assert.ok(shown > 2000 && continued > 200, `${shown}, ${continued}`)
})
