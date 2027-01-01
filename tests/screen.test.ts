/** What can be on screen at once: the analysis against hand-made cases, against random games that are played, and the
 *  limit for one line against mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, Canvas, KEY, SCREEN, compile, emptyMap, emptyPage, emptyProject, encodePng, type Command, type GameMap, type ObjectPage, type Project } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `s${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const show = (c: string, f: Record<string, unknown> = {}) => cmd('showCharacter', { character: c, expression: 'e', ...f }), hide = (c = '') => cmd('hideCharacter', { character: c }), tell = (text = 'Hm.') => cmd('narration', { text }), call = (scene: string) => cmd('callScene', { scene }), goto = (scene: string) => cmd('gotoScene', { scene })
const when = (then: Command[], other: Command[] = []) => cmd('if', { condition: { var: 'v' }, then, else: other }), five = ['a', 'b', 'c', 'd', 'e'], all = (k = 5) => five.slice(0, k).map((c) => show(c)), picture = (keepCharacters = false) => cmd('background', { picture: '', transition: 'cut', keepCharacters })
const solid = (w: number, h: number, c: string) => { const p = new Canvas(w, h); p.rect(0, 0, w, h, c); return encodePng(p) }
/** Blocks of 8 pixels with holes between them, which need an object each. */
const crumbs = (k: number) => { const p = new Canvas(112, 112); for (let i = 0; i < k; i++) p.rect((i % 7) * 16, Math.floor(i / 7) * 16, 8, 8, '#f0a040'); return encodePng(p) }
const files: Record<string, Uint8Array> = { small: solid(32, 32, '#d04040'), wide: solid(240, 48, '#40a0d0'), crumbs: crumbs(40), tiles: solid(16, 16, '#305030'), walk: solid(32, 32, '#f0f040') }
function game(scenes: Command[][], maps: GameMap[] = [], art = 'small', edit?: (p: Project) => void): Project {
  const p = emptyProject('Test'); p.variables = [{ id: 'v', name: 'V', kind: 'flag', initial: 0 }]; p.maps = maps; p.meta.player.sheet = maps.length ? 'walk' : null
  p.assets = [...['small', 'wide', 'crumbs'].map((id) => ({ id, name: id, file: id, kind: 'sprite' as const, dither: false })), { id: 'tiles', name: 'Tiles', file: 'tiles', kind: 'tileset' }, { id: 'walk', name: 'Walk', file: 'walk', kind: 'sheet', frameWidth: 32, frameHeight: 32, stride: 8 }]
  p.characters = five.map((id) => ({ id, name: id.toUpperCase(), displayName: id.toUpperCase(), color: '#ffffff', expressions: [{ id: 'e', name: 'E', asset: art }, { id: 'f', name: 'F', asset: 'small' }] }))
  p.scenes = scenes.map((commands, i) => ({ id: i ? `s${i}` : 'opening', name: `Scene ${i}`, commands })); edit?.(p); return p
}
const field = (id: string, pages: Partial<ObjectPage>[][] = []): GameMap => { const m = emptyMap(id, id, 'tiles'); m.layers.ground = m.layers.ground.map((r) => r.map(() => 0)); m.objects = pages.map((l, i) => ({ id: `o${i}`, name: `Object ${i}`, x: 1 + (i % 12), y: 1 + Math.floor(i / 12), width: 1, height: 1, pages: l.map((g) => ({ ...emptyPage(), solid: false, ...g })) })); return m }
const build = (p: Project) => compile(p, { readAsset: async (f) => files[f]! })
/** The messages about too many characters: `E` always, `W` perhaps, with who does not fit. */
async function crowd(p: Project) { const r = await build(p); const other = r.diagnostics.filter((d) => d.severity === 'error' && !/fit on the screen/.test(d.message)); assert.deepEqual(other, []); return r.diagnostics.filter((d) => /fit on the screen/.test(d.message)).map((d) => `${d.severity === 'error' ? 'E' : 'W'}${d.message[0]}@${d.at.command}`) }

test('a fifth character is an error when it is certain and a warning when it depends', async () => {
  const fifth = show('e'), at = `@${fifth.id}`; assert.deepEqual(await crowd(game([[...all(4), fifth]])), [`EE${at}`]); assert.deepEqual(await crowd(game([[...all(4), hide('b'), fifth]])), []); assert.deepEqual(await crowd(game([[...all(4), show('c', { expression: 'f' }), hide(), fifth, ...all(3)]])), [])
  assert.deepEqual(await crowd(game([[...all(4), when([hide('a')]), fifth]])), [`WE${at}`]); assert.deepEqual(await crowd(game([[...all(4), when([hide('a')], [hide('b')]), fifth]])), [])
  const m = (await build(game([[...all(4), fifth]]))).diagnostics[0]!; assert.match(m.message, /^E does not fit on the screen here: A, B, C and D are there already, and only 4/); assert.deepEqual(m.at, { kind: 'scene', id: 'opening', command: fifth.id })
})

test('characters are followed through calls, jumps, loops, pictures, maps and the START menu', async () => {
  const fifth = show('e'), e = `EE@${fifth.id}`, w = `WE@${fifth.id}`
  assert.deepEqual(await crowd(game([[...all(3), call('s1'), fifth], [show('d')]])), [e]); assert.deepEqual(await crowd(game([[...all(4), call('s1'), fifth], [tell(), hide('d'), cmd('return'), ...all(4)]])), []); assert.deepEqual(await crowd(game([[...all(4), goto('s1')], [fifth]])), [e])
  assert.deepEqual(await crowd(game([[call('s1'), ...all(4), call('s1')], [when([cmd('return')]), fifth, hide('e')]])), [w], 'the same scene called twice, once with room')
  assert.deepEqual(await crowd(game([[...all(4), picture(), fifth]])), []); const third = show('c'); assert.deepEqual(await crowd(game([[show('a'), show('b'), cmd('repeat', { mode: 'times', times: 2, commands: [third, hide('b'), show('d'), show('e')] })]])), [], 'four at the end of each round'); assert.deepEqual(await crowd(game([[show('a'), show('b'), cmd('repeat', { mode: 'times', times: 2, commands: [third, hide('c'), show('d'), show('e')] })]])), [`WC@${third.id}`], 'only from the second round on')
  assert.deepEqual(await crowd(game([[...all(4), picture(true), fifth]])), [e]); assert.deepEqual(await crowd(game([[...all(4), cmd('label', { name: 'x' }), when([hide(), fifth, hide('e'), ...all(4), cmd('jump', { name: 'x' })])]])), [])
  const go = (map = 'm') => cmd('changeMap', { map, transition: 'cut' }); assert.deepEqual(await crowd(game([[...all(4), go(), fifth]], [field('m')])), [], 'a new map clears the screen')
  assert.deepEqual(await crowd(game([[go(), ...all(4)]], [field('m', [[{ commands: [fifth] }]])])), [e], 'figures stay while the player walks'); assert.deepEqual(await crowd(game([[go(), ...all(4), picture(true)]], [field('m', [[{ commands: [fifth] }]])])), [], 'coming back from a picture clears it')
  const b = show('b'), d = show('d'); assert.deepEqual((await crowd(game([[go()]], [field('m', [[{ commands: [show('a'), b] }, { condition: { var: 'v' }, commands: [show('c'), d] }], [{ commands: [fifth] }]])]))).sort(), [w, `WB@${b.id}`, `WD@${d.id}`].sort(), 'in any order; A and C always find room, because B and D come after them')
  const menu = (l: Command[]) => (p: Project) => { p.scenes.push({ id: 'menu', name: 'Menu', commands: l }); p.meta.menuScene = 'menu' }; assert.deepEqual(await crowd(game([[...all(3), tell(), tell()]], [], 'small', menu([when([show('d')]), hide('d'), fifth, hide('e')]))), []); assert.deepEqual(await crowd(game([[...all(4), tell()]], [], 'small', menu([fifth]))), [e]); assert.deepEqual(await crowd(game([[...all(3), tell(), fifth]], [], 'small', menu([show('d')]))), [w])
})

test('too many pieces or too wide a line is a warning that names everybody; the report shows the most', async () => {
  let r = await build(game([all(4)], [], 'crumbs')); assert.deepEqual([r.report!.screen.objects.value, r.report!.screen.characters.value, r.ok], [160, 4, true]); assert.match(r.diagnostics[0]!.message, /A, B, C and D can need 160 of the console’s 128 sprites here, and parts/); assert.equal(r.diagnostics.length, 1)
  r = await build(game([[...all(3), cmd('weather', { amount: 'heavy' })]], [], 'crumbs')); assert.match(r.diagnostics[0]!.message, /need 168 .* some of the weather will be missing/); r = await build(game([[...all(3), cmd('weather', { amount: 'heavy' }), cmd('weather', { kind: 'none' })]], [], 'small')); assert.deepEqual(r.diagnostics, [])
  const people = field('m', Array.from({ length: 15 }, () => [{ sheet: 'walk' }])); r = await build(game([[cmd('changeMap', { map: 'm' }), ...all(4)]], [people], 'wide')); assert.deepEqual([r.report!.screen.line.value, r.report!.screen.objects.value < 128], [4 * 240 + 16 * 32, true]); assert.match(r.diagnostics.at(-1)!.message, /A, B, C and D with the figures on the map can be 1472 pixels wide/)
  const flicker = cmd('characterFlicker', { character: 'a', how: 'between expressions', expression: 'e' }); r = await build(game([[show('a', { expression: 'f' }), flicker]], [], 'crumbs')); assert.deepEqual([r.report!.screen.objects.value, r.report!.screen.objects.at.command], [40, flicker.id])
})

test('a line that is too full looks the same in the preview and in mGBA', async () => {
  const people = field('m', Array.from({ length: 14 }, () => [{ sheet: 'walk', movement: 'still' }])); for (const [i, o] of people.objects.entries()) { o.x = i % 15; o.y = 7 }
  const p = game([[cmd('changeMap', { map: 'm', x: 7, y: 8, transition: 'cut' }), ...five.slice(0, 4).map((c, i) => show(c, { position: 'custom', x: 120 + i * 9, y: 132 - i * 7 })), cmd('weather', { amount: 'heavy' }), cmd('wait', { frames: 200 })]], [people], 'wide'), pl = await Player.start(p, await build(p))
  for (let i = 0; i < 4; i++) { pl.frame(0, 40); pl.shot(`full ${i}`); assert.ok(pl.sim.load().line > SCREEN.line, `${pl.sim.load().line}`) }
  const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); assert.equal(pl.shots.length, 4)
})

test('random games never show more than was worked out', async () => {
  let seed = Number(process.env.SEED ?? 7); const rnd = (k: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % k }, any = <T>(l: readonly T[]): T => l[rnd(l.length)]!
  const list = (depth: number, map: boolean): Command[] => Array.from({ length: 3 + rnd(4) }, () => step(depth, map)).flat()
  const flip = () => cmd('setVariable', { variable: 'v', value: { op: 'rand', args: [2] } })
  const step = (depth: number, map: boolean): Command[] => { switch (rnd(depth > 2 ? 9 : 14)) {
    case 0: case 1: case 2: case 3: return [show(any(five), { expression: any(['e', 'f']) })]; case 4: return rnd(3) ? [show(any(five))] : [hide(any([...five, '']))]; case 5: return [cmd('expression', { character: any(five), expression: any(['e', 'f']) })]; case 6: return [tell()]; case 7: return [picture(!!rnd(6))]; case 8: return [cmd('weather', { kind: any(['none', 'rain']), amount: any(['light', 'heavy']) })]
    case 9: return [flip(), when(list(depth + 1, map), list(depth + 1, map))]; case 10: return [call(`s${1 + rnd(3)}`)]; case 11: return [cmd('wait', { frames: 2 }), goto(`s${1 + rnd(3)}`)]; case 12: return [cmd('changeMap', { map: any(['m', 'k']), x: 5, y: 5, transition: 'cut' })]; default: return [cmd('repeat', { mode: 'times', times: 2, commands: list(depth + 1, map) })] } }
  let full = 0, most = 0, warned = 0, unsure = 0
  for (let i = 0; i < Number(process.env.GAMES ?? 60); i++) {
    const p = game([0, 1, 2, 3].map(() => list(0, false)), ['m', 'k'].map((id) => field(id, [0, 1, 2].map(() => [{ trigger: 'enter', commands: list(1, true) }]))), any(['small', 'crumbs']), (x) => { if (rnd(2)) { x.scenes.push({ id: 'menu', name: 'Menu', commands: [any([show('e'), hide(), tell()]), tell()] }); x.meta.menuScene = 'menu' } })
    const r = await build(p), bad = r.diagnostics.filter((d) => d.severity === 'error' && !/fit on the screen/.test(d.message)); assert.deepEqual(bad, []); const s = r.report!.screen, fits = r.diagnostics.filter((d) => /fit on the screen/.test(d.message)); unsure += +!s.complete
    if (fits.some((d) => d.severity === 'error')) { warned++; continue } // not built
    const pl = await Player.start(p, r); let broke = false
    for (let f = 0; f < 600 && !broke; f++) {
      pl.sim.step([0, KEY.A, KEY.A, KEY.START, KEY.LEFT, KEY.RIGHT, KEY.UP, KEY.DOWN][(f >> 1) % 2 ? 0 : rnd(8)]!); const d = pl.sim.debug()
      if (d.error === 5) { assert.ok(fits.length || !s.complete, `game ${i}: an unannounced fifth character at frame ${f}`); full++; broke = true } else if (d.error === 4) broke = true; else assert.equal(d.error, 0, `game ${i}`)
      if (f % 3) continue
      pl.sim.render(); const l = pl.sim.load(); most = Math.max(most, l.objects); assert.ok(l.objects <= s.bound.objects && (!s.complete || l.objects <= s.objects.value), `game ${i}, frame ${f}: ${l.objects} objects, expected at most ${s.objects.value}`); assert.ok(l.line <= s.bound.line, `game ${i}, frame ${f}: line ${l.line}, expected at most ${s.line.value}`)
    }
  }
  assert.ok(full > 1 && warned > 0 && most > 100, `the games should reach the limits: ${full}, ${warned}, ${most}`); assert.ok(unsure <= 1, `${unsure} not followed to the end`)
})
