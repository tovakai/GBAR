/** Settings menu and gallery: what players change and unlock, kept on the cartridge, as in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, DEFAULT_SETTINGS, KEY, TITLE_ID, collectTexts, compile, emptyProject, encodePng, migrations, newGallery, newTitle, type Command, type Project } from '../packages/core/src/index.ts'
import { encodeWav } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `s${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const say = (text: string) => cmd('narration', { text }), set = (variable: string, value: number) => cmd('setVariable', { variable, value })
const picture = (r: number, g: number, b: number) => encodePng({ width: 240, height: 160, data: Uint8Array.from({ length: 240 * 160 * 4 }, (_, i) => [r, g, b, 255][i & 3]! >> ((i >> 7) & 1 && (i & 3) < 3 ? 1 : 0)) })
const files: Record<string, Uint8Array> = { red: picture(240, 40, 40), green: picture(40, 200, 40), blue: picture(40, 60, 240), tone: encodeWav(Float32Array.from({ length: 60000 }, (_, i) => Math.sin(i / 8) * 0.6), 18157) }
function game(commands: Command[]): Project {
  const p = emptyProject('Settings'); p.scenes[0]!.commands = commands; p.variables = [{ id: 'x', name: 'x', kind: 'number', initial: 0 }]
  p.assets = [...['red', 'green', 'blue'].map((id) => ({ id, name: id, file: id, kind: 'picture' as const, dither: false, colors: 16 })), { id: 'tone', name: 'tone', file: 'tone', kind: 'music', loop: true, volume: 100 }, { id: 'hum', name: 'hum', file: 'tone', kind: 'sound', volume: 100 }]
  p.meta.title = { ...newTitle('Game'), menuY: 8, headingY: 1 }; p.meta.settings = { ...DEFAULT_SETTINGS, title: true }; return p
}
const build = (p: Project) => compile(p, { readAsset: async (f) => files[f]! })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const title = (q: Player) => { q.until(() => q.command() === TITLE_ID && q.sim.debug().choosing); q.frame(0, 3) }
async function same(pl: Player) { const got = await replay(pl); assert.equal(got.length, pl.shots.length); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); assert.deepEqual(Buffer.from(pl.emulated!.slice(0, 2048)), Buffer.from(pl.sim.sram().slice(0, 2048)), 'save memory') }
const shot = (pl: Player, name: string) => { pl.shot(name); return Buffer.from(pl.shots.at(-1)!.rgba) }

test('settings: changed with A, LEFT and RIGHT, and kept after power off', async () => {
  const p = game([say('Hello.'), cmd('endGame')]), a = await begin(p); title(a); a.pick(1); a.frame(0, 4); const first = shot(a, 'defaults')
  a.tap(KEY.RIGHT); const fast = shot(a, 'fast'); assert.ok(!fast.equals(first)); a.tap(KEY.LEFT); assert.ok(shot(a, 'back to normal').equals(first)); a.tap(KEY.LEFT); shot(a, 'slow'); a.tap(KEY.LEFT); shot(a, 'around to instant')
  a.tap(KEY.DOWN); a.tap(KEY.LEFT); a.tap(KEY.LEFT); a.tap(KEY.DOWN); a.tap(KEY.A); const last = shot(a, 'music 50, sound 0'); a.tap(KEY.DOWN); a.tap(KEY.RIGHT); shot(a, 'right does nothing on Back'); a.tap(KEY.A); title(a); shot(a, 'title again'); await same(a)
  const b = await begin(p, a.sim.sram()); title(b); b.pick(1); b.frame(0, 4); b.tap(KEY.DOWN); b.tap(KEY.DOWN); assert.ok(shot(b, 'kept').equals(last)); await same(b)
})

test('text speed and volumes do what they say', async () => {
  const text = 'Forty characters are needed for this one', p = game([cmd('playMusic', { music: 'tone', frames: 0 }), say(text), set('x', 1), cmd('stopMusic', { frames: 0 }), cmd('wait', { frames: 20 }), set('x', 2), cmd('playSound', { sound: 'hum' }), cmd('wait', { frames: 60 })])
  const level = (a: number[]) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length)
  const run = async (speed: number, music: number, sound: number, base = 2) => {
    p.meta.text.framesPerChar = base; const q = await begin(p); title(q); q.pick(1); q.frame(0, 3)
    for (let i = 0; i < speed; i++) q.tap(KEY.RIGHT); q.tap(KEY.DOWN); for (let i = 0; i < music; i++) q.tap(KEY.LEFT); q.tap(KEY.DOWN); for (let i = 0; i < sound; i++) q.tap(KEY.LEFT); q.tap(KEY.DOWN); q.tap(KEY.A); title(q); q.pick(0)
    q.until(() => q.command() === p.scenes[0]!.commands[1]!.id); const from = q.keys.length; let still = 0, was = '', end = from; const heard: number[] = []
    for (; still < 40; ) { q.frame(); const a = q.sim.audio(); if (q.keys.length > from + 12) heard.push(...a.left); const now = Buffer.from(q.sim.render().slice(240 * 112 * 4, 240 * 142 * 4)).toString('base64'); if (now === was) still++; else { still = 0; end = q.keys.length } was = now }
    q.until(() => q.get('x') === 2); q.frame(0, 5); q.sim.audio(); const fx: number[] = []; for (let i = 0; i < 20; i++) { q.frame(); fx.push(...q.sim.audio().left) }
    return { frames: end - from, music: level(heard), sound: level(fx) }
  }
  const [normal, fast, instant, slow, half, mute, one, oneFast] = await Promise.all([run(0, 0, 0), run(1, 0, 0), run(2, 0, 0), run(3, 0, 0), run(0, 2, 1), run(0, 4, 4), run(0, 0, 0, 1), run(1, 0, 0, 1)]) as Awaited<ReturnType<typeof run>>[] as [any, any, any, any, any, any, any, any]
  const near = (a: number, b: number, t: number, m: string) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} and ${b}`)
  near(normal.frames, 80, 4, 'normal'); near(fast.frames, 40, 4, 'fast'); near(slow.frames, 160, 4, 'slow'); assert.ok(instant.frames < 6, `instant: ${instant.frames}`); near(one.frames, 40, 4, 'one frame'); near(oneFast.frames, 20, 4, 'faster than one frame')
  assert.ok(normal.music > 5 && normal.sound > 5); near(half.music / normal.music, 0.5, 0.04, 'music 50%'); near(half.sound / normal.sound, 0.75, 0.04, 'sound 75%'); assert.equal(mute.music, 0); assert.equal(mute.sound, 0)
})

test('the command opens the menu over dialogue and from the START menu', async () => {
  const p = game([say('One.'), cmd('settingsMenu'), set('x', 1), say('Two.'), set('x', 2)]); p.meta.title = null; p.meta.settings.title = false; p.meta.settings.music = ''; p.scenes.push({ id: 'menu', name: 'Menu', commands: [cmd('settingsMenu')] }); p.meta.menuScene = 'menu'
  const a = await begin(p), menu = () => a.until(() => a.sim.debug().choosing); a.frame(0, 30); const one = shot(a, 'one'); a.tap(KEY.START); menu(); a.frame(0, 3); shot(a, 'from START'); a.pick(2); a.frame(0, 30); assert.ok(shot(a, 'said again').equals(one))
  a.tap(KEY.A); menu(); a.frame(0, 3); shot(a, 'by command'); a.pick(2); a.until(() => a.get('x') === 1); a.frame(0, 30); shot(a, 'two'); await same(a)
  assert.deepEqual(collectTexts(p).filter((t) => t.key.startsWith('settings/')).map((t) => t.source), ['Text speed', 'Slow', 'Normal', 'Fast', 'Instant', 'Sound', 'Back'])
})

test('gallery: locked until shown, then kept', async () => {
  const p = game([cmd('background', { picture: 'green', transition: 'cut' }), cmd('wait', { frames: 20 }), cmd('endGame')]); p.meta.title!.picture = 'red'; p.meta.gallery = { ...newGallery(), pictures: ['red', 'green', 'blue'] }; p.scenes.push({ id: 'never', name: 'Never', commands: [cmd('background', { picture: 'blue' })] })
  const page = (q: Player, name: string) => { q.frame(0, 40); return shot(q, name) }, a = await begin(p); title(a); a.pick(1); page(a, 'red'); a.tap(KEY.RIGHT); const locked = page(a, 'green locked'); a.tap(KEY.A); page(a, 'blue locked'); a.tap(KEY.RIGHT); page(a, 'around'); a.tap(KEY.B); title(a); shot(a, 'title')
  a.pick(0); a.until(() => a.command() !== TITLE_ID); title(a); a.pick(1); page(a, 'red again'); a.tap(KEY.LEFT); page(a, 'blue still locked'); a.tap(KEY.LEFT); const green = page(a, 'green'); assert.ok(!green.equals(locked)); await same(a)
  // Another order and a new picture in a later version of the game: what was seen stays seen.
  const q = structuredClone(p); q.meta.gallery!.pictures = ['blue', 'green']; const b = await begin(q, a.sim.sram()); title(b); b.pick(1); b.frame(0, 40); b.tap(KEY.RIGHT); assert.ok(page(b, 'kept').equals(green)); await same(b)
})

test('mistakes are said, and older projects stay as they were', async () => {
  const messages = async (f: (p: Project) => void) => { const p = game([say('a')]); f(p); return (await build(p)).diagnostics.map((d) => `${d.at.kind}/${d.at.id} ${d.severity} ${d.message}`).join('\n') }
  assert.equal(await messages(() => {}), '')
  assert.match(await messages((p) => { p.meta.gallery = { ...newGallery(), pictures: ['blue'] } }), /ui\/gallery warning The game never shows “blue”/); assert.match(await messages((p) => { p.meta.gallery = { ...newGallery(), pictures: ['gone'] } }), /ui\/gallery error Missing picture "gone"/)
  assert.match(await messages((p) => { p.meta.settings.fast = '' }), /value without a name/); assert.match(await messages((p) => { Object.assign(p.meta.settings, { textSpeed: '', music: '', sound: '' }) }), /warning The settings menu is empty/); assert.match(await messages((p) => { Object.assign(p.meta.title!, { menuY: 19, headingY: 15 }) }), /ui\/title warning The menu .* covers the name/)
  assert.match(await messages((p) => { p.meta.gallery = { ...newGallery(), pictures: ['red', 'green', 'blue', 'hum'] }; p.variables = Array.from({ length: 120 }, (_, i) => ({ id: `v${i}`, name: 'v', kind: 'number', initial: 0, persistent: true })) }), /do not fit into save memory together/)
  const f = new Map<string, any>([['project.json', {}]]); migrations[9]!(f); assert.deepEqual(f.get('project.json'), { settings: { ...DEFAULT_SETTINGS, title: false }, gallery: null })
})
