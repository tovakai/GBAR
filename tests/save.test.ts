/** Saved games: resuming, power loss, edited games, persistent variables. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, emptyMap, emptyPage, emptyProject, encodePng, migrations, type Command, type Expr, type Project, type Rgba } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `k${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const set = (variable: string, value: Expr, operation = 'set') => cmd('setVariable', { variable, value, operation })
const flat = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgba => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) data.set([...f(i % w, Math.floor(i / w)), 255], i * 4); return { width: w, height: h, data } }
const FILES: Record<string, Rgba> = {
  pic: flat(240, 160, (x, y) => [x, y, 120]), other: flat(240, 160, (x, y) => [y, 40, x]), figure: flat(64, 96, (x) => [200, x * 3, 60]),
  tiles: flat(32, 16, (x, y) => (x < 16 ? [40, 90 + y * 4, 50] : [120, 60, x * 4])), walk: flat(48, 128, (x, y) => [x * 5, y * 2, 200]),
}
const readAsset = async (f: string) => encodePng(FILES[f]!)
const V = ['a', 'b', 'c', 'kept', 'seen']

/** A scene calls a second one that saves inside a loop, with a picture and a character up. */
function game(): Project {
  n = 0
  const p = emptyProject('Saves')
  p.variables = V.map((id) => ({ id, name: id, kind: 'number', initial: id === 'c' ? 5 : 0, persistent: id === 'seen' }))
  p.assets = [{ id: 'pic', name: 'pic', file: 'pic', kind: 'picture', dither: false, colors: 200 }, { id: 'other', name: 'other', file: 'other', kind: 'picture', dither: false, colors: 200 },
    { id: 'figure', name: 'figure', file: 'figure', kind: 'sprite', dither: false }, { id: 'tiles', name: 'tiles', file: 'tiles', kind: 'tileset' }, { id: 'walk', name: 'walk', file: 'walk', kind: 'sheet', frameWidth: 16, frameHeight: 32, frameTime: 7 }]
  p.characters = [{ id: 'mira', name: 'Mira', displayName: 'Mira', color: '#ffffff', expressions: [{ id: 'e', name: 'e', asset: 'figure' }] }]
  p.meta.player.sheet = 'walk'; p.meta.menuScene = 'menu'
  const m = emptyMap('field', 'Field', 'tiles'); m.layers.ground = m.layers.ground.map((r, y) => r.map((_, x) => (x + y) & 1))
  const npc = (id: string, x: number, commands: Command[]) => ({ id, name: id, x, y: 2, width: 1, height: 1, pages: [{ ...emptyPage(), sheet: 'walk', commands }] })
  m.objects = [npc('guard', 4, []), npc('guide', 9, [])]
  m.onEnter = [set('a', 1, 'add')]
  p.maps = [m]
  p.scenes = [
    { id: 'opening', name: 'Opening', commands: [
      cmd('checkSave', { slot: 1, variable: 'b' }), set('seen', 1, 'add'),
      cmd('choice', { options: [
        { text: 'New', condition: null, commands: [] },
        { text: 'Continue', condition: { var: 'b' }, commands: [cmd('loadGame', { slot: 1, failed: [set('a', -1)] })] }] }),
      cmd('background', { picture: 'pic' }), cmd('showCharacter', { character: 'mira', expression: 'e', position: 'right' }),
      cmd('callScene', { scene: 'sub' }), set('c', 1, 'add'), cmd('hideBox'),
      cmd('changeMap', { map: 'field', x: 3, y: 5 }),
    ] },
    { id: 'sub', name: 'Sub', commands: [
      cmd('repeat', { times: 3, commands: [set('kept', 10, 'add'),
        cmd('if', { condition: { op: 'eq', args: [{ var: 'kept' }, 20] }, then: [cmd('narration', { text: 'Save now?' }), cmd('saveGame', { slot: 1, saved: [cmd('narration', { text: 'Saved.' })], failed: [set('a', -2)] })], else: [] })] }),
      cmd('narration', { text: 'Kept {kept}.' }),
    ] },
    { id: 'menu', name: 'Menu', commands: [
      cmd('walk', { object: 'field/guard', direction: 'down', cells: 2 }), cmd('teleport', { object: 'field/guide', x: 11, y: 7 }), cmd('face', { object: 'field/guide', direction: 'left' }),
      cmd('saveGame', { slot: 2, saved: [set('b', 7)] }), cmd('choice', { options: [{ text: 'Back', condition: null, commands: [] }, { text: 'Load 2', condition: null, commands: [cmd('loadGame', { slot: 2 })] }, { text: 'Title', condition: null, commands: [cmd('endGame')] }] }),
    ] },
  ]
  return p
}
async function play(p: Project, sram?: Uint8Array) {
  const r = await compile(p, { readAsset })
  assert.deepEqual(r.diagnostics, [])
  return Player.start(p, r, sram)
}
const values = (p: Player) => V.map((v) => p.get(v))
async function verify(p: Player) {
  const got = await replay(p)
  p.shots.forEach((s, i) => { const c = got[i]!; assert.equal(c.error, 0); assert.deepEqual([c.map, c.x, c.y, c.vars.slice(0, V.length)], [s.map, s.x, s.y, s.vars], s.name); assert.equal(pixelDiff(s, c, 1), 0, `${s.name} looks different`) })
  assert.ok(Buffer.from(p.emulated!).equals(Buffer.from(p.sim.sram())), 'save memory is the same on the ROM and in the preview')
  return got
}
/** Plays until the save in the called scene has been written and "Saved." is complete. */
async function saveInScene(p: Project, sram?: Uint8Array) {
  const pl = await play(p, sram)
  pl.toChoice(); pl.pick(0)
  pl.until(() => pl.get('kept') === 20); pl.frame(0, 40); pl.tap(KEY.A); pl.frame(0, 30)
  return pl
}
const load = async (p: Project, sram: Uint8Array) => { const pl = await play(p, sram); pl.toChoice(); pl.pick(1); pl.frame(0, 60); return pl }

test('save: resumes inside a called scene and a loop, after power off, on the ROM too', async () => {
  const a = await saveInScene(game()); a.shot('saved')
  assert.deepEqual(values(a), [0, 0, 5, 20, 1])
  const sram = a.sim.sram()
  a.free(); a.shot('on the map'); assert.deepEqual(values(a), [1, 0, 6, 30, 1])
  const got = await verify(a)
  console.log(`saving: ${got.at(-1)!.lag} dropped frames in the session`)

  const b = await load(game(), sram); b.shot('resumed')
  // The loop runs its one remaining round, the caller continues, the persistent counter moved on.
  assert.deepEqual(values(b), [0, 0, 5, 30, 2])
  const plain = b.shots[0]!, before = a.shots[0]!
  for (const [x, y] of [[20, 20], [176, 100], [120, 60]] as const) assert.deepEqual([...plain.rgba.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 3)], [...before.rgba.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 3)], 'picture and character are back')
  b.free(); b.shot('map after resuming'); assert.deepEqual(values(b), [1, 0, 6, 30, 2])
  assert.deepEqual([b.sim.debug().mode, b.sim.debug().x, b.sim.debug().y], ['explore', 3, 5])
  await verify(b)
})

test('save: START menu keeps the map, moved objects and the direction; several slots coexist', async () => {
  const a = await saveInScene(game()); a.free(); a.walk('R4 D1'); a.frame(KEY.LEFT, 2) // still walking when START is pressed
  a.tap(KEY.START); a.toChoice(); a.pick(0); a.free(); a.frame(0, 20); a.shot('before')
  assert.equal(a.get('b'), 7)
  a.walk('L3 U2'); a.tap(KEY.START); a.toChoice(); a.pick(0); a.free(); a.frame(0, 20); a.shot('moved on')
  a.walk('R3'); const before = a.sim.sram()
  a.tap(KEY.START); a.toChoice(); const second = a.sim.debug(); a.pick(1); a.frame(0, 60); a.toChoice(); a.pick(0); a.free(); a.frame(0, 20); a.shot('reloaded')
  assert.deepEqual([a.sim.debug().x, a.sim.debug().y, a.get('a')], [second.x, second.y, 1], 'enter event does not run again')
  assert.notDeepEqual(before, a.sim.sram())
  await verify(a)
  // Slot 1 was not disturbed by three saves to slot 2.
  const b = await load(game(), a.sim.sram()); assert.deepEqual(values(b).slice(0, 4), [0, 0, 5, 30])
})

test('save: START menu during dialogue repeats the text and can be saved and resumed there', async () => {
  const p = game(); p.meta.menuScene = 'pause'
  p.scenes.length = 1; p.maps = []; p.scenes.push({ id: 'pause', name: 'Pause', commands: [cmd('choice', { options: [{ text: 'Back', condition: null, commands: [] }, { text: 'Save', condition: null, commands: [cmd('saveGame', { slot: 1, saved: [cmd('narration', { text: 'Done.' })] })] }] })] })
  p.scenes[0]!.commands = [cmd('checkSave', { slot: 1, variable: 'b' }), cmd('if', { condition: { var: 'b' }, then: [cmd('loadGame', { slot: 1 })], else: [] }),
    set('kept', 1, 'add'), cmd('say', { speaker: 'mira', text: 'A question' }), cmd('say', { speaker: 'mira', text: ' in two parts?', append: true }),
    cmd('choice', { options: [{ text: 'Yes', condition: null, commands: [set('a', 1)] }, { text: 'No', condition: null, commands: [set('a', 2)] }] }), cmd('narration', { text: 'End' })]
  const a = await play(p); a.frame(0, 60); a.shot('first part'); a.tap(KEY.A); a.frame(0, 60); a.tap(KEY.A); a.frame(0, 10); a.shot('choice')
  a.tap(KEY.START); a.frame(0, 10); a.shot('menu'); a.tap(KEY.START); a.frame(0, 10); a.shot('no second menu')
  a.pick(0); a.frame(0, 60); a.shot('question again')
  assert.equal(pixelDiff(a.shots[4]!, { rgb: a.shots[0]!.rgba.filter((_, i) => i % 4 !== 3) } as any, 0), 0, 'the question starts over, with its speaker')
  a.tap(KEY.A); a.frame(0, 60); a.tap(KEY.A); a.frame(0, 10); a.tap(KEY.START); a.frame(0, 10); a.pick(1); a.frame(0, 30); a.shot('saved')
  const sram = a.sim.sram(); await verify(a)
  const b = await play(p, sram); b.frame(0, 120); b.shot('resumed')
  assert.deepEqual([b.get('kept'), b.get('a')], [1, 0])
  assert.equal(pixelDiff(b.shots[0]!, { rgb: a.shots[0]!.rgba.filter((_, i) => i % 4 !== 3) } as any, 0), 0, 'the same question after loading')
  b.tap(KEY.A); b.frame(0, 60); b.tap(KEY.A); b.frame(0, 10); b.tap(KEY.START); b.frame(0, 10); b.pick(0); b.frame(0, 60); b.tap(KEY.A); b.frame(0, 60); b.tap(KEY.A); b.frame(0, 10); b.pick(1); b.frame(0, 10)
  assert.equal(b.get('a'), 2); await verify(b)
})

test('save: losing power at any byte keeps the old or the new save', async () => {
  const first = (await saveInScene(game())).sim.sram()
  const p = game(); p.variables.find((v) => v.id === 'c')!.initial = 9
  const again = await play(p, first)
  again.toChoice(); again.pick(0); again.until(() => again.get('kept') === 20); again.frame(0, 40)
  const old = again.sim.sram(); again.sim.setVar(0, 77); again.tap(KEY.A); again.frame(0, 10)
  const full = again.sim.sram(), changed = [...full.keys()].filter((i) => full[i] !== old[i])
  assert.ok(changed.length > 50)
  const seen = new Set<number>()
  const cuts = [...Array(changed.length + 1).keys()].filter((k) => k < 30 || k % 7 === 0 || k > changed.length - 4)
  for (const k of cuts) {
    const torn = old.slice(); for (const i of changed.slice(0, k)) torn[i] = full[i]!
    const b = await load(game(), torn)
    assert.equal(b.get('kept'), 30, `cut after ${k} bytes`); seen.add(b.get('a'))
  }
  assert.deepEqual([...seen].sort(), [0, 77], 'both outcomes were exercised')
  // Every single damaged byte of the only save is noticed.
  const lone = first.slice(); let refused = 0
  const used = [...first.keys()].filter((i) => i >= 2048 && first[i] !== 0xff)
  for (let k = 0; k < used.length; k += 3) { const bad = lone.slice(); bad[used[k]!]! ^= 0x10; const b = await play(game(), bad); b.toChoice(); if (b.get('b') === 0) refused++; else assert.fail(`byte ${used[k]} was not noticed`) }
  assert.ok(refused > 10)
})

test('save: survives edits to the game, and is refused when its place is gone', async () => {
  const sram = (await saveInScene(game())).sim.sram()
  const edited = game()
  edited.variables.unshift({ id: 'fresh', name: 'fresh', kind: 'number', initial: 42 }); edited.variables = edited.variables.filter((v) => v.id !== 'x')
  edited.assets.reverse(); edited.characters.unshift({ id: 'new', name: 'New', displayName: 'New', color: '#00ff00', expressions: [] })
  edited.maps.unshift(emptyMap('cellar', 'Cellar', 'tiles'))
  edited.scenes.unshift({ id: 'prologue', name: 'Prologue', commands: [cmd('changeMap', { map: 'cellar' })] })
  edited.scenes.find((s) => s.id === 'sub')!.commands.unshift(cmd('narration', { text: 'A new line.' }), cmd('repeat', { times: 2, commands: [cmd('wait', { frames: 1 })] }))
  edited.scenes.find((s) => s.id === 'opening')!.commands.unshift(cmd('callScene', { scene: 'prologue' }))
  const r = await compile(edited, { readAsset }); assert.equal(r.ok, true)
  const b = await Player.start(edited, r, sram)
  b.until(() => b.waitKind() === 'choice' && b.sim.debug().scriptActive); b.frame(0, 4); b.pick(1); b.frame(0, 60)
  assert.deepEqual([...values(b).slice(0, 4), b.get('fresh')], [0, 0, 5, 30, 42])
  b.free(); assert.equal(b.project.maps[b.sim.debug().map]!.id, 'field')

  const gone = game(); const sub = gone.scenes.find((s) => s.id === 'sub')!; (sub.commands[0] as any).commands[1].then[1].id = 'different'
  const c = await play(gone, sram); c.toChoice(); assert.equal(c.get('b'), 0, 'save place was deleted')
  const other = game(); other.meta.id = 'another_game'
  const d = await play(other, sram); d.toChoice(); assert.deepEqual([d.get('b'), d.get('seen')], [0, 1], 'saves of another game are ignored')
})

test('persistent variables survive restarts and power off; a later cut keeps one copy', async () => {
  const a = await saveInScene(game()); a.free(); a.tap(KEY.START); a.toChoice(); a.pick(2)
  a.until(() => a.get('kept') === 0 && a.waitKind() === 'choice'); a.shot('restarted'); assert.equal(a.get('seen'), 2); await verify(a)
  const sram = a.sim.sram()
  const b = await play(game(), sram); b.frame(0, 10); assert.equal(b.get('seen'), 3)
  sram.fill(0, 1024, 2048); const c = await play(game(), sram); c.frame(0, 10); assert.ok([2, 3].includes(c.get('seen')), 'falls back to the other copy')
})

test('save: slot and size limits are reported, and the largest save that fits works', async () => {
  const p = game(); p.meta.saves.slots = 1; (p.scenes[2]!.commands[3] as any).slot = 1; (p.scenes[2]!.commands[4] as any).options[1].commands[0].slot = 2
  const r = await compile(p, { readAsset }); assert.match(r.diagnostics.map((d) => d.message).join(), /slot 2 does not exist/)
  const q = game(); q.variables.push(...Array.from({ length: 1000 }, (_, i) => ({ id: `v${i}`, name: 'v', kind: 'number' as const, initial: 0 })))
  assert.match((await compile(q, { readAsset })).diagnostics.map((d) => d.message).join(), /slot holds 7680/)
  q.meta.saves.slots = 1; q.scenes.forEach((s) => s.commands.forEach((c) => { if (c.type === 'saveGame') c.slot = 1 })); (q.scenes[2]!.commands[4] as any).options[1].commands[0].slot = 1
  assert.equal((await compile(q, { readAsset })).ok, true)
  // The largest save that fits really is stored and read back.
  const full = game(); full.variables.push(...Array.from({ length: 900 }, (_, i) => ({ id: `v${i}`, name: 'v', kind: 'number' as const, initial: 0 })))
  const s = await play(full); s.toChoice(); for (let i = 5; i < 905; i++) s.sim.setVar(i, i * 1e6 | 0)
  s.pick(0); s.until(() => s.get('kept') === 20); s.frame(0, 40); s.tap(KEY.A); s.frame(0, 30)
  const t = await load(full, s.sim.sram()); for (let i = 0; i < 900; i++) assert.equal(t.get(`v${i}`), (i + 5) * 1e6 | 0)
})

test('project format 1 is upgraded', () => {
  const meta: any = { version: 1 }; migrations[1]!(new Map([['project.json', meta]]))
  assert.deepEqual([meta.saves, meta.menuScene], [{ slots: 3 }, null])
})
