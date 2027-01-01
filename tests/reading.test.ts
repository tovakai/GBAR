/** Dialogue history, skipping read text and auto-advance, compared with mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, OLD_READING, compile, emptyProject, migrations, type Command, type Project, type Reading } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `r${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const choice = (...t: string[]) => cmd('choice', { options: t.map((text) => ({ text, condition: null, commands: [] })) })
const set = (variable: string, value: number) => cmd('setVariable', { variable, value })
function game(commands: Command[], reading: Partial<Reading> = {}): Project {
  const p = emptyProject('Reading'); Object.assign(p.meta.reading, reading); p.meta.saves.slots = 2
  p.variables = ['x', 'gold'].map((id) => ({ id, name: id, kind: 'number', initial: 0 }))
  p.characters = ['ann', 'bo'].map((id, i) => ({ id, name: id, displayName: id, color: i ? '#80c0ff' : '#ff8080', expressions: [] }))
  p.scenes[0]!.commands = commands; return p
}
const build = (p: Project) => compile(p, { readAsset: async () => { throw new Error('no files') } })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
async function same(pl: Player) { const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); return got }
const shot = (pl: Player, name: string) => { pl.shot(name); return pl.shots.at(-1)!.rgba }
/** Advances text until `done`. */
const read = (pl: Player, done: () => boolean) => { for (let i = 0; !done(); i++) { assert.ok(i < 900, 'stuck'); pl.tap(i % 2 ? KEY.A : 0) } }

test('history: opens over text and menus, scrolls, and leaves the screen as it was', async () => {
  const many = Array.from({ length: 12 }, (_, i) => cmd('say', { speaker: i % 2 ? 'bo' : 'ann', text: `Line number ${i}.\nIts second part, {color accent}marked{color text}.` }))
  const pl = await begin(game([cmd('textSpeed', { speed: 0 }), set('gold', 7), cmd('narration', { text: 'You have {gold} coins.' }), set('gold', 3), ...many, cmd('narration', { text: 'Well?', noWait: true }), choice('First', 'Second'), set('x', 1), cmd('narration', { text: 'After.' }), set('x', 2)]))
  read(pl, () => pl.sim.debug().choosing); pl.frame(0, 3); const before = shot(pl, 'menu')
  pl.tap(KEY.L); pl.frame(0, 8); const bottom = shot(pl, 'open'); assert.notDeepEqual(bottom, before)
  pl.tap(KEY.DOWN); pl.frame(0, 3); assert.deepEqual(shot(pl, 'at the end'), bottom)
  for (let i = 0; i < 3; i++) { pl.tap(KEY.UP); pl.frame(0, 2) } shot(pl, 'three up'); for (let i = 0; i < 3; i++) { pl.tap(KEY.DOWN); pl.frame(0, 2) } assert.deepEqual(shot(pl, 'back down'), bottom, 'scrolling back gives the same picture')
  pl.frame(KEY.UP, 180); pl.frame(0, 4); const top = shot(pl, 'top'); pl.tap(KEY.LEFT); pl.frame(0, 6); assert.deepEqual(shot(pl, 'still top'), top)
  pl.tap(KEY.RIGHT); pl.frame(0, 6); shot(pl, 'a page down'); pl.tap(KEY.START); pl.frame(0, 2)
  pl.tap(KEY.L); pl.frame(0, 3); assert.deepEqual(shot(pl, 'closed'), before); assert.equal(pl.get('x'), 0, 'nothing was chosen meanwhile')
  pl.pick(1); pl.frame(0, 3); assert.equal(pl.get('x'), 1); pl.frame(0, 4); pl.tap(KEY.L); pl.frame(0, 8); shot(pl, 'with the answer'); pl.frame(KEY.B, 30); assert.equal(pl.get('x'), 1, 'B closes, but does not skip until it is let go'); pl.frame(0, 2); pl.frame(KEY.B, 30); assert.equal(pl.get('x'), 2)
  const got = await same(pl); console.log(`history: ${got.at(-1)!.lag} dropped frames, longest commit ${got.at(-1)!.vblank}/68 lines`); assert.ok(got.at(-1)!.vblank < 68)
  // The number is the one that was said: a game where it never changed looks the same.
  const first = async (after: number) => { const q = await begin(game([cmd('textSpeed', { speed: 0 }), set('gold', 7), cmd('narration', { text: 'You have {gold} coins.' }), set('gold', after), cmd('narration', { text: 'Next.' })])); q.frame(0, 5); q.tap(KEY.A); q.frame(0, 5); q.tap(KEY.L); q.frame(0, 8); return shot(q, 'n') }
  assert.deepEqual(await first(7), await first(3))
})

test('history: text interrupted by the START menu is listed once, also when the list is full', async () => {
  const lines = (k: number) => Array.from({ length: k }, (_, i) => cmd('narration', { text: `Line ${i}` })), look = async (k: number, interrupt: boolean) => {
    const p = game([cmd('textSpeed', { speed: 0 }), ...lines(k), set('x', 1), cmd('narration', { text: 'Now.' })]); p.meta.menuScene = 'menu'; p.scenes.push({ id: 'menu', name: 'Menu', commands: [cmd('wait', { frames: 5 })] })
    const q = await begin(p); read(q, () => q.get('x') === 1); q.frame(0, 5); if (interrupt) { q.tap(KEY.START); q.frame(0, 20) } q.tap(KEY.L); q.frame(0, 8); const end = shot(q, 'end'); q.frame(KEY.UP, 400); q.frame(0, 4); return { end, top: shot(q, 'top'), q }
  }
  const a = await look(20, false), b = await look(20, true); assert.deepEqual(b.end, a.end); assert.deepEqual(b.top, a.top); await same(b.q)
  const c = await look(90, false), d = await look(90, true); assert.deepEqual(d.end, c.end); await same(d.q)
})

test('holding B skips only text that was read, also after power off; changing the text forgets', async () => {
  const story = (t = 'Two.') => game([cmd('narration', { text: 'One, a little longer.' }), cmd('narration', { text: t }), set('x', 1), cmd('narration', { text: 'Three.' }), set('x', 2), cmd('wait', { frames: 600 })], { skip: 'read' })
  const a = await begin(story()); a.frame(KEY.B, 200); assert.equal(a.get('x'), 0, 'unread text stays'); read(a, () => a.get('x') === 1); a.frame(0, 330); a.shot('read'); await same(a)
  const b = await begin(story(), a.sim.sram()); b.frame(KEY.B, 60); assert.equal(b.get('x'), 1, 'two read texts are skipped'); b.frame(KEY.B, 200); assert.equal(b.get('x'), 1, 'the third was not read'); b.shot('third'); await same(b)
  assert.deepEqual(Buffer.from(b.emulated!).subarray(0, 4096), Buffer.from(b.sim.sram()).subarray(0, 4096))
  const broken = a.sim.sram().slice(); broken.fill(0, 2048, 4096); const c = await begin(story(), broken); c.frame(KEY.B, 60); assert.equal(c.get('x'), 0)
  const d = await begin(story('Changed.'), a.sim.sram()); d.frame(KEY.B, 60); assert.equal(d.get('x'), 0)
  const e = await begin({ ...story(), meta: { ...story().meta, reading: { ...OLD_READING, skip: 'none' } } }); e.frame(KEY.B, 300); assert.equal(e.get('x'), 0)
})

test('read marks and saved games do not disturb each other', async () => {
  const p = game([cmd('narration', { text: 'One.' }), set('x', 5), cmd('saveGame', { slot: 2 }), cmd('narration', { text: 'Two.' }), cmd('wait', { frames: 600 })], { skip: 'read' }); p.scenes[0]!.commands.unshift(cmd('loadGame', { slot: 2 }))
  const a = await begin(p); read(a, () => a.get('x') === 5); a.frame(0, 20); a.shot('saved'); await same(a)
  const b = await begin(p, a.sim.sram()); b.frame(0, 60); assert.equal(b.get('x'), 5); read(b, () => !b.sim.debug().scriptActive || b.keys.length > 120); b.frame(0, 330)
  const c = await begin(p, b.sim.sram()); c.frame(0, 60); assert.equal(c.get('x'), 5, 'the save is intact after the marks were written'); c.shot('resumed'); await same(c)
})

test('auto-advance: on and off by button, slower for longer text, never answers a menu', async () => {
  const p = game([cmd('textSpeed', { speed: 0 }), cmd('narration', { text: 'Hm.' }), set('x', 1), cmd('narration', { text: 'A considerably longer line of text.' }), set('x', 2), cmd('narration', { text: 'Last.', noWait: true }), choice('Yes', 'No'), set('x', 3)], { autoDelay: 20 })
  const pl = await begin(p); pl.frame(0, 200); assert.equal(pl.get('x'), 0); pl.tap(KEY.SELECT); pl.shot('mark'); const t = () => pl.keys.length
  const from = t(); while (pl.get('x') < 1) pl.frame(); const one = t() - from, next = t(); while (pl.get('x') < 2) pl.frame(); assert.ok(one < 40 && t() - next > one + 40, `${one}, ${t() - next}`)
  pl.frame(0, 400); assert.equal(pl.get('x'), 2); pl.shot('menu waits'); await same(pl)
  const q = await begin(p); q.frame(0, 5); q.tap(KEY.SELECT); q.tap(KEY.SELECT); q.frame(0, 200); assert.equal(q.get('x'), 0)
})

test('reading settings: mistakes are errors, format 6 projects keep their behaviour', async () => {
  const messages = async (r: Partial<Reading>, text = 'a') => (await build(game([cmd('narration', { text })], r))).diagnostics.map((d) => `${d.at.kind} ${d.severity} ${d.message}`).join()
  assert.match(await messages({ auto: 'l', history: 'l' }), /ui error.*same button/); assert.match(await messages({ autoDelay: 300 }), /ui error.*255/); assert.equal(await messages({ auto: 'none', history: 'none' }), '')
  assert.match(await messages({}, '{gold} '.repeat(9)), /scene warning.*9 numbers/); assert.equal(await messages({}, '{gold} '.repeat(8)), '')
  const files = new Map<string, any>([['project.json', {}]]); migrations[6]!(files); assert.deepEqual(files.get('project.json').reading, OLD_READING)
})
