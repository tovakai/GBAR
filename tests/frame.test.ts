/** Frames made from a picture: the same as the built-in one, and every pixel where it belongs, as in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, DEFAULT_THEME, KEY, compile, convertFrame, emptyProject, encodePng, framePicture, frameTemplate, migrations, type Command, type Project, type Rgba } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `r${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const choice = (f: Record<string, unknown>, ...t: string[]) => cmd('choice', { options: t.map((text) => ({ text, condition: null, commands: [] })), ...f })
function game(commands: Command[], img?: Rgba): [Project, Uint8Array] {
  const p = emptyProject('R'); p.scenes[0]!.commands = [cmd('textSpeed', { speed: 0 }), ...commands]; p.characters = [{ id: 'a', name: 'A', displayName: 'Cat', color: '#ff8080', expressions: [] }]
  if (img) { p.assets = [{ id: 'f', name: 'Frame', file: 'f', kind: 'frame' }]; p.meta.ui.frame = 'picture'; p.meta.ui.framePicture = 'f' }
  return [p, img ? encodePng(img) : new Uint8Array()]
}
const build = ([p, file]: [Project, Uint8Array]) => compile(p, { readAsset: async () => file })
const begin = async (g: [Project, Uint8Array]) => Player.start(g[0], await build(g))
const messages = async (g: [Project, Uint8Array]) => (await build(g)).diagnostics.map((d) => `${d.at.kind}/${d.at.id} ${d.severity} ${d.message}`).join('\n')
async function same(pl: Player) { const got = await replay(pl); assert.equal(got.length, pl.shots.length); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)) }
const shot = (pl: Player, name: string) => { pl.shot(name); return Buffer.from(pl.shots.at(-1)!.rgba) }
/** No two sides or corners alike, four own colours, one from the theme and cut corners. */
const fancy = (): Rgba => {
  const data = new Uint8Array(24 * 24 * 4), own = ['#f83030', '#30c830', '#3060f8', '#f8f830'], put = (x: number, y: number, c: string | null) => data.set(c ? [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)).concat(255) : [0, 0, 0, 0], (y * 24 + x) * 4)
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const d = Math.min(x, y, 23 - x, 23 - y); let c: string | null = DEFAULT_THEME.box
    if (d < 3) c = y < 3 ? own[(x >> 1) & 1]! : y > 20 ? own[2]! : x < 3 ? own[y & 1 ? 3 : 0]! : DEFAULT_THEME.accent
    if ((x < 7 || x > 17) && (y < 7 || y > 17) && (x + y) % 3 === 0) c = own[(x + 2 * y) & 3]!
    if (Math.min(x, 23 - x) + Math.min(y, 23 - y) < 2) c = null
    put(x, y, c)
  }
  return { width: 24, height: 24, data }
}

test('the template draws exactly the built-in double line', async () => {
  const script = () => [cmd('say', { speaker: 'a', text: 'A line of text that is long enough to be broken, and then some more.' }), choice({}, 'Yes', 'No, never')], run = async (img?: Rgba) => {
    const q = await begin(game(script(), img)); q.frame(0, 30); shot(q, 'text'); q.until(() => q.sim.debug().choosing); q.frame(0, 4); shot(q, 'menu'); q.frame(KEY.L, 2); q.frame(0, 20); shot(q, 'history'); return q }
  const a = await run(), b = await run(frameTemplate(DEFAULT_THEME)); a.shots.forEach((s, i) => assert.ok(Buffer.from(s.rgba).equals(Buffer.from(b.shots[i]!.rgba)), s.name)); await same(b)
})

test('a frame of one\'s own: every pixel of box, name and menu, also after turning pages', async () => {
  const img = fancy(), look = convertFrame(img, DEFAULT_THEME), long = Array.from({ length: 24 }, (_, i) => `Sentence number ${i}.`).join(' '); assert.deepEqual(look.problems, []); assert.equal(look.colors.length, 4)
  const g = game([cmd('say', { speaker: 'a', text: long }), choice({ timeout: 200 }, 'One', 'Two', 'Three')], img); assert.equal(await messages(g), ''); const q = await begin(g), b = g[0].meta.ui.box
  const whole = framePicture(look, DEFAULT_THEME, b.width, b.height), check = (s: Buffer, name: string) => { for (let y = 0; y < whole.height; y++) for (let x = 0; x < whole.width; x++) { if (x > 7 && x < whole.width - 8 && y > 2 && y < whole.height - 3) continue; const i = (y * whole.width + x) * 4, o = ((b.y * 8 + y) * 240 + b.x * 8 + x) * 4; for (let k = 0; k < 3; k++) assert.equal(s[o + k]! >> 3, whole.data[i + 3] ? whole.data[i + k]! >> 3 : 0, `${name} ${x},${y}`) } }
  q.frame(0, 30); check(shot(q, 'page 1'), 'page 1'); q.tap(KEY.A); q.frame(0, 30); check(shot(q, 'page 2'), 'page 2'); q.until(() => q.sim.debug().choosing); q.frame(0, 30); shot(q, 'menu with time'); await same(q)
  const h = await begin(game([cmd('say', { speaker: 'a', text: long }), choice({}, 'One', 'Two')], img)); h.until(() => h.sim.debug().choosing); h.frame(0, 4); const before = shot(h, 'menu'); h.frame(KEY.L, 2); h.frame(0, 20); shot(h, 'history end'); for (let i = 0; i < 3; i++) h.tap(KEY.UP); h.frame(0, 10); shot(h, 'history middle'); h.tap(KEY.B); h.frame(0, 4); assert.ok(shot(h, 'closed').equals(before)); await same(h)
})

test('what does not work is said; older projects keep their frame', async () => {
  const say = () => [cmd('narration', { text: 'a' })], change = (f: (x: number, y: number) => string | null): Rgba => { const t = frameTemplate(DEFAULT_THEME); for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) { const c = f(x, y); if (c) t.data.set([1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)), (y * 24 + x) * 4) } return t }
  assert.match(await messages(game(say(), { width: 16, height: 24, data: new Uint8Array(16 * 24 * 4) })), /asset\/f error .*this picture is 16×24/)
  const g = game(say(), frameTemplate(DEFAULT_THEME)); g[0].meta.ui.framePicture = null; assert.match(await messages(g), /ui\/frame error Choose a picture/); g[0].meta.ui.framePicture = 'gone'; assert.match(await messages(g), /Missing frame "gone"/)
  assert.match(await messages(game(say(), change((x, y) => (y === 0 ? `#${(x * 8 + 8).toString(16).padStart(2, '0')}4000` : null)))), /warning The frame has 24 colours .* 4 are possible/)
  assert.match(await messages(game(say(), change((_, y) => (y < 7 ? '#a02020' : null)))), /7 pixels thick/); assert.match(await messages(game(say(), change((x, y) => (x === 10 && y === 10 ? '#a02020' : null)))), /middle of the frame has a pattern/)
  const other = convertFrame(change((x, y) => (Math.min(x, y, 23 - x, 23 - y) > 1 ? '#204060' : null)), DEFAULT_THEME); assert.equal(convertFrame(change(() => '#204060'), { ...DEFAULT_THEME, box: other.middle! }).middle, null, 'taking it over settles it'); assert.equal(other.inset, 2, 'its middle counts as the box')
  const f = new Map<string, any>([['project.json', { ui: { frame: 'single' } }]]); migrations[10]!(f); assert.deepEqual(f.get('project.json').ui, { frame: 'single', framePicture: null })
})
