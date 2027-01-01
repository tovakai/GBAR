/** Flickering light and characters, blackouts, glitches, sliding apart and lines that break off. Checked in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, effectClashes, emptyPage, layoutDialogue, loadProject, unsaid, type Command, type Project } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `g${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames }), line = (text: string, f = {}) => cmd('narration', { text, ...f })
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; for (const a of p.assets) if ('cycles' in a) delete a.cycles; for (const c of p.characters) for (const x of c.expressions) delete x.layers
  p.scenes[0]!.commands = [cmd('textSpeed', { speed: 0 }), ...commands]; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
const build = (p: Project) => compile(p, { readAsset: (f) => nodeFS(demoDir).read(f) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const who = base.characters[0]!, [calmFace, otherFace] = who.expressions.map((x) => x.id) as [string, string]
const cut = (picture = 'empty_street') => cmd('background', { picture, transition: 'cut', keepCharacters: true }), show = (f = {}) => cmd('showCharacter', { character: who.id, expression: calmFace, ...f })
const shot = (pl: Player, name: string) => { pl.shot(name); return Buffer.from(pl.shots.at(-1)!.rgba) }
const film = (pl: Player, frames: number, name: string, k = 0) => Array.from({ length: frames }, (_, i) => { pl.frame(k); return shot(pl, `${name} ${i}`) })
async function same(pl: Player, lag = 1) {
  const got = await replay(pl); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); const end = got.at(-1)!; assert.equal(end.error, 0); assert.ok(end.vblank < 68, `${end.vblank} lines`); assert.ok(end.lag <= lag, `${end.lag} dropped`); return end }
/** Lines of the screen above the dialogue box, and those within it. */
const top = (b: Buffer) => b.subarray(0, 100 * 960), box = (b: Buffer) => b.subarray(122 * 960, 152 * 960), bright = (b: Buffer) => { let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i]! + b[i + 1]! + b[i + 2]!; return s }
/** How often something begins that was not there the frame before. */
const starts = (l: boolean[]) => l.flatMap((v, i) => (v && !l[i - 1] ? [i] : []))

test('failing light: dark bursts at most three times a second unless fast, text untouched, steady afterwards', async () => {
  for (const [pace, apart] of [['slow', 40], ['medium', 20], ['fast', 8]] as const) {
    const pl = await begin(game([cut(), show(), line('It hums.', { noWait: true }), wait(20), cmd('flicker', { pace, strength: 100 }), wait(240), cmd('flicker', { kind: 'none' }), wait(20)]))
    pl.frame(0, 20); const still = shot(pl, 'still'), on = film(pl, 200, pace), dark = on.map((b) => bright(top(b)) < bright(top(still)) * 0.9), at = starts(dark)
    assert.ok(at.length >= 200 / apart / 3, `${pace}: ${at}`); at.forEach((v, i) => { if (i) assert.ok(v - at[i - 1]! >= apart, `${pace}: ${at}`) })
    for (const b of on) assert.ok(box(b).equals(box(still)), 'text stays readable'); assert.ok(on.some((b) => top(b).equals(top(still))), 'light between the bursts')
    pl.frame(0, 60); assert.ok(shot(pl, 'after').equals(still)); await same(pl)
  }
})

test('pulsing light and the choice of scenery or characters; a flicker that ends by itself', async () => {
  const run = async (target: string) => { const pl = await begin(game([cut(), show(), wait(20), cmd('flicker', { kind: 'pulsing', strength: 50, pace: 'fast', target, frames: 90 }), wait(200)])); pl.frame(0, 20); const still = shot(pl, 'still'), on = film(pl, 90, target); pl.frame(0, 10); assert.ok(shot(pl, 'over').equals(still), 'ends by itself'); await same(pl); return { still, on } }
  const all = await run('everything'), low = Math.min(...all.on.map((b) => bright(b))) / bright(all.still); assert.ok(low > 0.3 && low < 0.65, `${low}`); for (let i = 1; i < 90; i++) assert.ok(Math.abs(bright(all.on[i]!) - bright(all.on[i - 1]!)) < bright(all.still) * 0.2, 'no jumps')
  const changed = (r: { still: Buffer; on: Buffer[] }) => { const s = new Set<number>(); for (const b of r.on) for (let i = 0; i < b.length; i += 4) if (b.readUInt32LE(i) !== r.still.readUInt32LE(i)) s.add(i); return s }
  const s = changed(await run('scenery')), c = changed(await run('characters')); assert.ok(s.size > 5000 && c.size > 1000); for (const i of c) assert.ok(!s.has(i), 'each only its own')
})

test('blackout: dark at once, for a time or until the light returns; changes stay unseen; text and flash still show', async () => {
  const pl = await begin(game([cut(), show(), line('Who is there?', { noWait: true }), wait(20), cmd('blackout', { frames: 30 }), wait(20), cmd('blackout'), wait(10), cut('tram_night'), cmd('hideCharacter', { character: '' }), wait(20), cmd('filter', { look: 'sepia', frames: 5 }), wait(10), cmd('flash', { frames: 8 }), wait(20), cmd('filter', { look: 'none', frames: 0 }), cmd('blackout', { light: 'comes back' }), wait(30)]))
  pl.frame(0, 20); const still = shot(pl, 'still'), all = film(pl, 170, 'dark'), black = all.map((b) => bright(top(b)) === 0), from = starts(black); assert.equal(from.length, 3, `${from}`) // twice, and again after the flash
  assert.equal(black.indexOf(false, from[0]) - from[0]!, 30); assert.ok(all[from[0]! - 1]!.equals(still), 'no fade'); for (const b of all.slice(0, 80)) assert.ok(box(b).equals(box(still)))
  assert.ok(!top(all.at(-1)!).equals(top(still)) && bright(top(all.at(-1)!)) > 0, 'another picture when the light returns'); await same(pl)
})

test('characters flicker in and out or between expressions, keep a change made meanwhile, and end cleanly', async () => {
  const pl = await begin(game([cut(), show(), wait(20), cmd('characterFlicker', { character: who.id, frames: 120 }), wait(130), cmd('characterFlicker', { character: who.id, how: 'between expressions', expression: otherFace, frames: 0 }), wait(100), cmd('expression', { character: who.id, expression: otherFace }), cmd('characterFlicker', { how: 'no more' }), wait(20), cmd('hideCharacter', { character: who.id }), wait(20)]))
  const ref = await begin(game([cut(), show(), wait(20), cmd('expression', { character: who.id, expression: otherFace }), wait(20), cmd('hideCharacter', { character: who.id }), wait(20)])); ref.frame(0, 20); const a = shot(ref, 'a'); ref.frame(0, 15); const b = shot(ref, 'b'); ref.frame(0, 20); const none = shot(ref, 'none'); assert.ok(!a.equals(b) && !a.equals(none))
  pl.frame(0, 20); assert.ok(shot(pl, 'still').equals(a)); const one = film(pl, 120, 'in and out'), at = starts(one.map((x) => x.equals(none))); assert.ok(at.length >= 3, `${at}`); for (const x of one) assert.ok(x.equals(a) || x.equals(none)); at.forEach((v, i) => { if (i) assert.ok(v - at[i - 1]! >= 20) })
  pl.frame(0, 8); assert.ok(shot(pl, 'steady').equals(a)); const two = film(pl, 90, 'faces'); assert.ok(two.every((x) => x.equals(a) || x.equals(b)) && two.some((x) => x.equals(b)) && two.some((x) => x.equals(a))); pl.frame(0, 20); assert.ok(shot(pl, 'changed').equals(b)); pl.frame(0, 20); assert.ok(shot(pl, 'gone').equals(none)); await same(pl)
})

test('glitches: each kind does its own damage in bursts, and nothing is left behind, in a picture and on a map', async () => {
  for (const map of [false, true]) for (const kind of ['torn lines', 'wrong blocks', 'wrong colours', 'mixed']) {
    const place = map ? [cmd('changeMap', { map: 'street', x: 12, y: 4, transition: 'cut' })] : [cut(), show()], still = map ? (p: Project) => { const m = p.maps.find((x) => x.id === 'street')!; m.onEnter = []; m.objects = m.objects.filter((o) => o.pages.every((g) => g.trigger !== 'beside')) } : undefined
    const pl = await begin(game([...place, line('Something is wrong.', { noWait: true }), wait(30), cmd('glitch', { kind, strength: 'heavy', frames: 150 }), wait(200)], still)); pl.frame(0, 30); const calm = shot(pl, 'calm'), on = film(pl, 150, `${kind} ${map}`), bad = on.map((b) => !top(b).equals(top(calm)))
    assert.ok(starts(bad).length >= 3, `${kind}: ${starts(bad)}`); assert.ok(bad.some((v) => !v)); for (const b of on) assert.ok(box(b).equals(box(calm)), 'text stays'); assert.ok(film(pl, 20, 'after').slice(8).every((b) => b.equals(calm)), `${kind}: nothing stays`)
    if (kind === 'torn lines') { const colors = (b: Buffer) => new Set(Array.from({ length: 24000 }, (_, i) => b.readUInt32LE(i * 4))), c = colors(calm); for (const b of on) for (const v of colors(b)) assert.ok(c.has(v) || map, 'only moved') }
    await same(pl)
  }
})

test('sliding apart: picture and characters go opposite ways, come back or stay, also with shaking and on a map', async () => {
  const pl = await begin(game([cut(), wait(10), cmd('slide', { strength: 10, frames: 5, hold: 20 }), wait(60), cmd('slide', { strength: 16, direction: 'up and down', frames: 0, hold: 0 }), wait(20), cmd('shake', { strength: 8, frames: 20 }), wait(30), cmd('slide', { strength: 0, frames: 4 }), wait(20)])); pl.frame(0, 6); const still = shot(pl, 'still'); const on = film(pl, 20, 'apart').at(-1)!
  for (let y = 10; y < 150; y += 7) assert.ok(on.subarray(y * 960 + 20 * 4, y * 960 + 200 * 4).equals(still.subarray(y * 960 + 25 * 4, y * 960 + 205 * 4)), 'the picture goes 5 to the left'); pl.frame(0, 30); assert.ok(shot(pl, 'back').equals(still))
  pl.frame(0, 20); const up = shot(pl, 'up'); assert.ok(up.subarray(0, 140 * 960).equals(still.subarray(8 * 960, 148 * 960))); film(pl, 60, 'shaking'); pl.frame(0, 20); assert.ok(shot(pl, 'together').equals(still)); await same(pl)
  const m = await begin(game([cmd('changeMap', { map: 'street', x: 1, y: 4, transition: 'cut' }), wait(10), cmd('slide', { strength: 8, frames: 0, hold: 0 }), cmd('waves', { strength: 4 })], (p) => { const s = p.maps.find((x) => x.id === 'street')!; s.onEnter = []; s.objects = [] })); m.frame(0, 30)
  for (const b of film(m, 20, 'edge', KEY.LEFT)) for (let y = 0; y < 160; y++) { assert.notEqual(b.readUInt32LE(y * 960), 0xff000000, `line ${y}`); assert.notEqual(b.readUInt32LE(y * 960 + 239 * 4), 0xff000000) } await same(m)
})

test('{cut}: the line breaks off, stays long enough to be read, and the next follows without a key', async () => {
  const text = 'I never wanted to {cut 30}hurt you.', two = [cmd('textSpeed', { speed: 2 }), line(text), cmd('setVariable', { variable: base.variables[0]!.id, value: 9 }), line('Stop.')]
  const laid = layoutDialogue(text, () => undefined); assert.deepEqual(laid.pages, [['I never wanted to ']]); assert.equal(unsaid(text), 'hurt you.'); assert.equal(unsaid('Hello'), null); assert.deepEqual(layoutDialogue('{cut 999}', () => undefined).problems.length, 1)
  const v = base.variables[0]!.id, time = async (keys: (i: number) => number) => { const pl = await begin(game(two)); let i = 0; for (; pl.get(v) !== 9; i++) { assert.ok(i < 400); pl.frame(keys(i)); if (i % 10 === 0) pl.shot(`${i}`) } pl.frame(0, 20); pl.shot('next'); await same(pl); return i }
  const alone = await time(() => 0), hurried = await time((i) => (i === 6 ? KEY.A : 0)), twice = await time((i) => (i === 6 || i === 50 ? KEY.A : 0)); assert.ok(alone >= 60 && alone < 90, `${alone}`); assert.ok(hurried >= 36 && hurried < alone, `${hurried}: shown at once, but still readable`); assert.ok(twice <= hurried)
  const quick = await begin(game([line(`${'A whole line that nobody can read at once. '.repeat(2)}{cut 1}`), cmd('setVariable', { variable: v, value: 9 })])); while (quick.get(v) !== 9 && quick.keys.length < 400) quick.frame(); assert.ok(quick.keys.length > 140, `${quick.keys.length}: time to read, although it appeared at once`)
  const choice = await build(game([cmd('choice', { options: [{ text: 'Yes {cut}', condition: null, commands: [] }] })])); assert.match(choice.diagnostics[0]!.message, /Only dialogue and narration can break off/)
  const sv = async (t: string, o = 'Well, {cut}no.') => { const c = line(o); return (await build(game([c], (p) => { p.languages = [{ id: 'sv', name: 'Svenska', texts: { [c.id]: { text: t, source: o } } }] as never }))).diagnostics.filter((d) => d.at.kind === 'language' && /\{cut\}/.test(d.message)).map((d) => d.message).join() }
  assert.match(await sv('Nja, nej.'), /the original breaks off with \{cut\}, but this text waits/); assert.equal(await sv('Nja, {cut}nej.'), ''); assert.match(await sv('Nja, {cut}nej.', 'Well.'), /this text breaks off/)
  const named = await build(game([line('{cut} coins', { noWait: true })], (p) => { p.variables.push({ id: 'cut', name: 'Cut', kind: 'number', initial: 3 }) })); assert.ok(named.ok); assert.deepEqual(layoutDialogue('{cut} coins', (id) => (id === 'cut' ? 4 : undefined)).pages, [['### coins']], 'a variable of that name goes first')
})

test('everything at once keeps the pace; what goes on is kept in a saved game', async () => {
  const pl = await begin(game([cut(), show(), cmd('weather', { kind: 'rain', amount: 'heavy' }), cmd('waves', { strength: 3 }), cmd('filter', { look: 'sepia', frames: 60 }), cmd('flicker', { pace: 'fast' }), cmd('glitch', { strength: 'heavy', pace: 'fast', frames: 0 }), cmd('characterFlicker', { how: 'between expressions', character: who.id, expression: otherFace, pace: 'fast', frames: 0 }), cmd('slide', { strength: 6, hold: 0 }), cmd('textSpeed', { speed: 1 }),
    line('All of it, {shake on}shaking{shake off} and {garble 50}broken{garble off}, line after line of it. {cut}', {}), cmd('shake', { strength: 4, frames: 50, target: 'everything' }), wait(40), cmd('flash', { frames: 12 }), wait(20), ...['fade', 'pixels', 'wipe', 'curtain', 'box'].map((transition) => cmd('background', { picture: 'tram_night', transition, keepCharacters: true })), wait(20)]))
  for (let i = 0; i < 480; i++) { pl.frame(); if (i % 3 === 0) pl.shot(`all ${i}`) } const end = await same(pl); console.log(`glitch: everything together, longest commit ${end.vblank}/68 lines, dropped frames ${end.lag}`)
  const p = game([cut(), show(), cmd('flicker', { target: 'scenery' }), cmd('glitch', { kind: 'wrong blocks', frames: 0 }), cmd('characterFlicker', { character: who.id, frames: 0 }), cmd('slide', { strength: 8, hold: 0 }), cmd('saveGame', { slot: 1 }), wait(5)]), a = await begin(p); a.frame(0, 60)
  const q = structuredClone(p); q.scenes.push({ id: 'again', name: 'Again', commands: [cmd('loadGame', { slot: 1 })] }); q.meta.startScene = 'again'; const lo = await begin(q, a.sim.sram()); lo.frame(0, 40); const frames = film(lo, 90, 'loaded'), views = new Set(frames.map((b) => b.toString('latin1'))); assert.ok(views.size >= 6, `${views.size} views: still flickering and breaking`); await same(lo)
})

test('warnings: fast flashing, too many flashes, effects that hide or cut each other off', async () => {
  const said = (list: Command[], map = false, again = false) => [...effectClashes(list, map, again).values()].flat().join('\n'), flash = () => cmd('flash', { frames: 4 })
  assert.match(said([flash(), wait(10), flash(), wait(10), flash(), wait(10), flash()]), /fourth flash or blackout within a second/); assert.equal(said([flash(), wait(25), flash(), wait(25), flash(), wait(25), flash()]), '')
  assert.match(said([flash(), wait(8)], false, true) + said([flash(), wait(8), flash(), wait(8)], false, true), /epilepsy/, 'in a loop'); assert.equal(said([flash(), wait(40)], false, true), '')
  assert.match(said([cmd('waves', { strength: 6 }), cmd('slide', { strength: 10 })]), /Sliding apart moves the picture by 5 pixels, and waves by 6 more/); assert.equal(said([cmd('waves', { strength: 3 }), cmd('slide', { strength: 10 })]), ''); assert.match(said([cmd('blackout'), cmd('flicker')]), /dark here/)
  const warn = async (c: Command, edit?: (p: Project) => void) => (await build(game([cut(), c], edit))).diagnostics.map((d) => d.message).join('\n')
  assert.match(await warn(cmd('flicker', { pace: 'fast' })), /A failing light at this pace.*seizures/); assert.match(await warn(cmd('glitch', { pace: 'fast' })), /wrong colours/); assert.ok(!/seizures/.test(await warn(cmd('glitch', { pace: 'fast', kind: 'torn lines' })))); assert.ok(!/seizures/.test(await warn(cmd('flicker'))))
  const beside = await build(game([], (p) => { p.maps[0]!.objects.push({ id: 'bulb', name: 'Bulb', x: 0, y: 0, width: 1, height: 1, pages: [{ ...emptyPage(), trigger: 'beside', commands: [cmd('flicker', { frames: 100 }), cmd('blackout', { frames: 20 }), cmd('glitch'), cmd('slide', { strength: 4 }), wait(200)] }] }) })); assert.ok(beside.ok, beside.diagnostics.map((d) => d.message).join())
})
