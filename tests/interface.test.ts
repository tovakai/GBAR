/** Layout of text box and menus, large text and the title screen, compared with mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, DEFAULT_UI, FRAMES, KEY, SIDES, TITLE_ID, compile, emptyProject, menuSize, menuTiles, migrations, newTitle, stageAt, textArea, type Command, type Project, type UiLayout } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `t${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const options = (...t: string[]) => cmd('choice', { options: t.map((text) => ({ text, condition: null, commands: [] })) })
function game(commands: Command[], ui: Partial<UiLayout> = {}, box: Partial<UiLayout['box']> = {}): Project {
  const p = emptyProject('UI'); p.meta.ui = { ...structuredClone(DEFAULT_UI), ...ui, box: { ...DEFAULT_UI.box, ...box } }
  p.characters = [{ id: 'm', name: 'M', displayName: 'Mira', color: '#ff8080', expressions: [] }]
  p.scenes[0]!.commands = commands; return p
}
const build = (p: Project) => compile(p, { readAsset: async () => { throw new Error('no files') } })
const errors = async (p: Project) => (await build(p)).diagnostics.filter((d) => d.severity === 'error')
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
async function same(pl: Player) { const got = await replay(pl); assert.equal(got.length, pl.shots.length); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); return got }
/** Tiles that are not black, as rows of text. */
const ink = (rgba: Uint8Array) => Array.from({ length: 20 }, (_, y) => Array.from({ length: 30 }, (_, x) => { for (let i = 0; i < 64; i++) { const o = ((y * 8 + (i >> 3)) * 240 + x * 8 + (i & 7)) * 4; if (rgba[o]! + rgba[o + 1]! + rgba[o + 2]!) return '#' } return '.' }).join(''))
const bounds = (r: string[]) => { const ys = r.flatMap((l, y) => (l.includes('#') ? [y] : [])), xs = r.flatMap((l) => [...l].flatMap((c, x) => (c === '#' ? [x] : []))); return [Math.min(...xs), ys[0], Math.max(...xs), ys.at(-1)] }

test('layouts: box, name and menus are drawn where the project says, as in mGBA', async () => {
  const layouts: [Partial<UiLayout>, Partial<UiLayout['box']>][] = [
    [{}, {}], [{ frame: 'rounded', name: 'right', menu: 'left' }, { x: 2, width: 26, y: 13, height: 5 }], [{ frame: 'single', name: 'center', menu: 'center' }, { x: 7, width: 16, y: 0, height: 8, padX: 6, padY: 4 }], [{ frame: 'none', name: 'left' }, { y: 10, height: 8 }]]
  await Promise.all(layouts.map(async ([ui, box], i) => {
    const text = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty.'
    const pl = await begin(game([cmd('textSpeed', { speed: 0 }), cmd('say', { speaker: 'm', text, noWait: false }), cmd('say', { speaker: 'm', text: 'Well?', noWait: true }), options('Yes', 'No'), cmd('wait', { frames: 60 })], ui, box))
    pl.frame(0, 20); pl.shot(`text ${i}`); const b = { ...DEFAULT_UI.box, ...box }, seen = bounds(ink(pl.shots[0]!.rgba)), top = b.y >= 2
    assert.deepEqual(seen, [b.x, top ? b.y - 2 : b.y, b.x + b.width - 1, top ? b.y + b.height - 1 : b.y + b.height + 1], `layout ${i}`)
    for (let k = 0; k < 12 && !pl.sim.debug().choosing; k++) pl.tap(KEY.A)
    assert.ok(pl.sim.debug().choosing); pl.frame(0, 4); pl.shot(`menu ${i}`); pl.pick(1); pl.frame(0, 4); pl.shot(`closed ${i}`); await same(pl)
  }))
})

test('the widest menu with six options fits into memory and leaves nothing behind', async () => {
  const wide = (i: number) => `${i} A wide option that fills the whole line no`, pl = await begin(game([options(...[0, 1, 2, 3, 4, 5].map(wide)), cmd('wait', { frames: 60 })]))
  pl.frame(0, 10); pl.shot('open'); const rows = ink(pl.shots[0]!.rgba); assert.equal(rows.filter((r) => r.includes('#')).length, menuSize(192, 6).height); assert.equal(new Set(rows.filter((r) => r.includes('#'))).size, 1)
  pl.pick(5); pl.frame(0, 4); pl.shot('closed'); assert.ok(!ink(pl.shots[1]!.rgba).join('').includes('#')); await same(pl)
  for (const side of SIDES) for (const frame of FRAMES) if (frame !== 'picture') assert.deepEqual(await errors(game([options('a')], { menu: side, frame })), [])
})

test('layouts that cannot work are errors that say where', async () => {
  for (const [box, what] of [[{ width: 31 }, /width/], [{ x: 5 }, /beyond the screen/], [{ y: 0, height: 10 }, null], [{ y: 1, height: 18 }, /height/], [{ height: 3, padY: 16 }, /No line/], [{ width: 20.5 }, /whole number/]] as const) {
    const e = await errors(game([cmd('narration', { text: 'Hi' })], {}, box)); if (what) { assert.match(e.map((d) => d.message).join(), what); assert.equal(e[0]!.at.kind, 'ui') } else assert.deepEqual(e, [])
  }
  const six = options('1', '2', '3', '4', '5', '6'), e = await errors(game([six], {}, { y: 10, height: 8 })); assert.match(e[0]!.message, /only room for/); assert.equal(e[0]!.at.command, six.id)
  const big = options(...[1, 2, 3, 4, 5, 6].map((i) => `${i} A wide option that fills the whole line no`)), f = await errors(game([big], {}, { y: 13, height: 7, width: 30 }))
  assert.ok(menuTiles({ ...DEFAULT_UI.box, height: 7 }) < 26 * 11); assert.match(f[0]!.message, /too large to show/)
  assert.deepEqual(textArea(DEFAULT_UI.box), { width: 220, lines: 3 })
})

test('large text: both sizes, replaced by dialogue, and back after the START menu', async () => {
  const last = cmd('wait', { frames: 20 }), p = game([cmd('caption', { text: 'Kapitel Två', y: 4 }), cmd('wait', { frames: 10 }), cmd('caption', { text: 'Normal size', size: 'normal', y: 9 }), options('Go on', 'Stop'), cmd('narration', { text: 'Text.' }), last])
  p.scenes.push({ id: 'menu', name: 'Menu', commands: [options('Back')] }); p.meta.menuScene = 'menu'
  const pl = await begin(p); pl.frame(0, 6); pl.shot('large'); const a = bounds(ink(pl.shots[0]!.rgba)); assert.equal(a[1], 4); assert.ok(a[3]! <= 7 && Math.abs(a[0]! + a[2]! - 29) <= 1, 'centred')
  pl.until(() => pl.sim.debug().choosing); pl.frame(0, 3); pl.shot('small'); const before = pl.shots[1]!.rgba
  pl.tap(KEY.START); pl.frame(0, 4); pl.shot('start'); pl.tap(KEY.A); pl.frame(0, 6); pl.shot('again'); assert.deepEqual(pl.shots[3]!.rgba, before)
  pl.tap(KEY.A); pl.frame(0, 30); pl.shot('text'); assert.equal(bounds(ink(pl.shots[4]!.rgba))[1], DEFAULT_UI.box.y); await same(pl)
  assert.match((await errors(game([cmd('caption', { text: 'Much too long for large letters', y: 3 })])))[0]!.message, /normal size/); assert.match((await errors(game([cmd('caption', { text: 'Low', y: 17 })])))[0]!.message, /below the screen/)
  const q = game([cmd('caption', { text: 'A' }), cmd('narration', { text: 'b' })]), c = q.scenes[0]!.commands; assert.equal(stageAt(q, 'opening', c[0]!.id).caption?.text, 'A'); assert.equal(stageAt(q, 'opening', c[1]!.id).caption, null)
})

test('title screen: new game, continue from a chosen slot, and back after the end', async () => {
  const p = game([cmd('setVariable', { variable: 'x', value: 5 }), options('Save 2', 'End'), cmd('saveGame', { slot: 2, saved: [cmd('narration', { text: 'Saved.' })] }), cmd('setVariable', { variable: 'x', operation: 'add', value: 1 }), cmd('wait', { frames: 600 }), cmd('endGame')])
  ;(p.scenes[0]!.commands[1]!.options as { commands: Command[] }[])[1]!.commands = [cmd('endGame')]
  p.variables = [{ id: 'x', name: 'X', kind: 'number', initial: 0 }]; p.meta.title = newTitle('My Game'); p.scenes.push({ id: 'menu', name: 'Menu', commands: [options('Back')] }); p.meta.menuScene = 'menu'
  const title = (q: Player) => q.until(() => q.command() === TITLE_ID && q.sim.debug().choosing), a = await begin(p)
  title(a); a.frame(0, 3); a.shot('no save yet'); assert.equal(a.get('x'), 0)
  a.tap(KEY.START); a.until(() => a.get('x') === 5); a.until(() => a.sim.debug().choosing); a.pick(1); title(a); assert.equal(a.get('x'), 0, 'the end leads to the title'); a.pick(0)
  a.until(() => a.get('x') === 5); a.until(() => a.sim.debug().choosing); a.shot('scene'); a.pick(0); a.until(() => a.get('x') === 6); await same(a)
  const b = await begin(p, a.sim.sram()); title(b); b.frame(0, 3); b.shot('with save'); b.pick(0); b.frame(0, 5); b.shot('slots')
  b.pick(1); b.frame(0, 5); b.shot('back again'); assert.deepEqual(b.shots[2]!.rgba, b.shots[0]!.rgba); b.pick(0); b.frame(0, 3); b.pick(0); b.until(() => b.get('x') === 6); b.frame(0, 40); b.shot('continued'); await same(b)
  // Playing one scene, or a game without saves, needs no title or no Continue.
  const r = await compile(p, { readAsset: async () => new Uint8Array(), startScene: 'opening' }), s = await Player.start(p, r); s.frame(0, 4); assert.equal(s.get('x'), 5)
  const at = async (y: number) => { p.meta.title!.menuY = y; const q = await begin(p); title(q); q.frame(0, 3); q.shot(`menu at ${y}`); return Buffer.from(q.shots.at(-1)!.rgba) }
  assert.deepEqual(await at(19), await at(15), 'a menu that does not fit moves up'); assert.notDeepEqual(await at(14), await at(15))
})

test('format 5 projects get the former layout and no title screen', () => {
  const files = new Map<string, any>([['project.json', {}]]); migrations[5]!(files); assert.deepEqual(files.get('project.json'), { ui: DEFAULT_UI, title: null })
})
