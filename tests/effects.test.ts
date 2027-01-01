/** Colour filters, weather and transitions: the preview and mGBA agree in every frame. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, compile, loadProject, migrations, type Command, type Project } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `e${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir))
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; p.scenes[0]!.commands = [cmd('textSpeed', { speed: 0 }), ...commands]; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
for (const a of base.assets) if (a.kind === 'picture') delete a.cycles // pictures are compared with each other at different times
const build = (p: Project) => compile(p, { readAsset: (f) => nodeFS(demoDir).read(f) })
const begin = async (p: Project, sram?: Uint8Array) => Player.start(p, await build(p), sram)
const [pic, other] = base.assets.filter((a) => a.kind === 'picture').map((a) => a.id) as [string, string], who = base.characters[0]!
const show = () => cmd('showCharacter', { character: who.id, expression: who.expressions[0]!.id }), cut = (picture = pic, keepCharacters = true) => cmd('background', { picture, transition: 'cut', keepCharacters })
async function same(pl: Player, save?: string) {
  const got = await replay(pl, save); assert.equal(got.length, pl.shots.length)
  pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, `${s.name}, frame ${s.frame}`)); assert.ok(got.at(-1)!.vblank < 68); assert.ok(got.at(-1)!.lag <= 1, `${got.at(-1)!.lag} dropped`); return got }
const shot = (pl: Player, name: string) => { pl.shot(name); return Buffer.from(pl.shots.at(-1)!.rgba) }
const film = (pl: Player, frames: number, name: string, every = 1) => { for (let i = 0; i < frames; i++) { pl.frame(); if (i % every === 0) pl.shot(`${name} ${i}`) } }
const at = (b: Buffer, x: number, y: number) => [...b.subarray((y * 240 + x) * 4, (y * 240 + x) * 4 + 3)], black = (b: Buffer) => { for (let i = 0; i < b.length; i++) if (i % 4 < 3 && b[i]) return false; return true }

for (const how of ['fade white', 'pixels', 'wipe', 'curtain', 'box']) test(`transition: ${how}`, async () => {
  const pl = await begin(game([cut(), show(), cmd('wait', { frames: 6 }), cmd('background', { picture: other, transition: how, keepCharacters: true }), cmd('wait', { frames: 30 })]))
  pl.frame(0, 6); film(pl, 80, how); const last = pl.shots.at(-1)!, direct = await begin(game([cut(other), show(), cmd('wait', { frames: 60 })])); direct.frame(0, 40)
  assert.ok(Buffer.from(last.rgba).equals(shot(direct, 'direct')), 'nothing stays behind')
  const closed = pl.shots.filter((s) => how === 'fade white' ? Buffer.from(s.rgba).every((v) => v === 255) : black(Buffer.from(s.rgba))); assert.ok(closed.length >= 2, `${closed.length} frames covered`); await same(pl)
})

test('colour filters: every look, half strength, one part only, and text stays as it is', async () => {
  const looks = ['colour', 'black and white', 'sepia', 'night', 'inverted', 'silhouette', 'none'], pl = await begin(game([cut(), show(), cmd('narration', { text: 'Words keep their colours.', noWait: true }), cmd('wait', { frames: 10 }),
    ...looks.flatMap((look) => [cmd('filter', { look, frames: 12 }), cmd('wait', { frames: 20 })]), cmd('filter', { look: 'sepia', strength: 50, frames: 0 }), cmd('wait', { frames: 5 }), cmd('filter', { look: 'none', frames: 0 }), cmd('filter', { look: 'silhouette', target: 'characters', frames: 0 }), cmd('wait', { frames: 5 }), cmd('filter', { look: 'none', frames: 0 }), cmd('wait', { frames: 20 })]))
  while (pl.sim.debug().picture === 0xffff) pl.frame(0); // the picture is unpacked first
  pl.frame(0, 10); const first = shot(pl, 'before'), box = (b: Buffer) => b.subarray(114 * 240 * 4)
  const seen = looks.map((look) => { film(pl, 20, look, 3); const s = shot(pl, look); assert.ok(box(s).equals(box(first)), `${look} leaves the text alone`); return s }); assert.ok(seen.at(-1)!.equals(first), 'none brings back exactly the colours'); assert.equal(new Set(seen.map((s) => s.toString('latin1'))).size, looks.length)
  const gray = seen[1]!; for (let x = 0; x < 240; x += 7) { const [r, g, b] = at(gray, x, 50); assert.ok(r === g && g === b) }
  const inv = seen[4]!; for (let x = 0; x < 240; x += 7) assert.deepEqual(at(inv, x, 50).map((v) => v >> 3), at(first, x, 50).map((v) => 31 - (v >> 3)))
  pl.frame(0, 4); shot(pl, 'half'); pl.frame(0, 5); const dark = shot(pl, 'silhouette only'); let same_ = 0, turned = 0; for (let y = 0; y < 110; y++) for (let x = 0; x < 240; x++) { const a = at(dark, x, y), b = at(first, x, y); if (a.join() === b.join()) same_++; else { assert.deepEqual(a, [0, 0, 0]); turned++ } } assert.ok(same_ > 10000 && turned > 2000, `${same_} ${turned}`)
  await same(pl)
})

test('filters reach pictures, expressions and maps that come later', async () => {
  const pl = await begin(game([cmd('filter', { look: 'night', frames: 0 }), cut(), show(), cmd('wait', { frames: 8 }), cmd('filter', { look: 'sepia', frames: 40 }), cut(other), cmd('expression', { character: who.id, expression: who.expressions.at(-1)!.id }), cmd('wait', { frames: 50 }), cmd('changeMap', { map: base.maps[0]!.id, x: 5, y: 5, transition: 'wipe' }), cmd('wait', { frames: 60 }), cmd('filter', { look: 'none', frames: 9 })]))
  film(pl, 210, 'later', 2); for (const k of [20, 50, 75]) { const s = Buffer.from(pl.shots[k]!.rgba); let warm = 0, cold = 0; for (let i = 0; i < s.length; i += 4) { if (s[i]! > s[i + 2]!) warm++; if (s[i]! < s[i + 2]!) cold++ } if (k > 20) assert.ok(warm > cold * 20, `${k}: ${warm} ${cold}`) } await same(pl)
})

test('weather: all kinds, before characters and behind text, starting and ending out of sight', async () => {
  for (const kind of ['rain', 'snow', 'petals', 'embers']) {
    const pl = await begin(game([cut(), show(), cmd('narration', { text: 'Outside it is wet.', noWait: true }), cmd('wait', { frames: 10 }), cmd('weather', { kind, amount: 'heavy' }), cmd('wait', { frames: 320 }), cmd('weather', { kind: 'none' }), cmd('wait', { frames: 600 })]))
    pl.frame(0, 10); const clear = shot(pl, 'clear'); pl.frame(0, 3); let drops = 0; film(pl, 317, kind, 9); const full = shot(pl, `${kind} full`); for (let i = 0; i < full.length; i += 4) if (full.readUInt32LE(i) !== clear.readUInt32LE(i)) drops++
    assert.ok(drops > 90, `${kind}: ${drops} pixels`); assert.ok(full.subarray(130 * 960).equals(clear.subarray(130 * 960)), 'text is in front'); film(pl, 500, `${kind} ends`, 40); assert.ok(shot(pl, 'over').equals(clear), `${kind} is over`); await same(pl)
  }
})

test('weather on a map moves with the camera and is kept in a saved game, like filters', async () => {
  const map = base.maps.find((m) => m.width > 15) ?? base.maps[0]!, free = map.collision.flatMap((r, y) => r.map((v, x) => [v, x, y] as const)).filter((c) => !c[0]), [, x, y] = free[free.length >> 1]!
  const p = game([cmd('changeMap', { map: map.id, x, y, transition: 'cut' }), cmd('weather', { kind: 'snow', amount: 'medium' }), cmd('filter', { look: 'night', frames: 0 }), cmd('wait', { frames: 300 }), cmd('saveGame', { slot: 1 }), cmd('wait', { frames: 40 })])
  const blues = (b: Uint8Array) => { let k = 0; for (let i = 0; i < b.length; i += 4) if (b[i + 2]! > b[i]!) k++; return k }
  const pl = await begin(p); film(pl, 330, 'map', 11); const night = blues(pl.shots.at(-1)!.rgba); for (const k of [KEY.LEFT, KEY.RIGHT]) for (let i = 0; i < 60; i++) { pl.frame(k); if (i % 7 === 0) pl.shot(`walk ${i}`) } await same(pl)
  const q = structuredClone(p); q.scenes.push({ id: 'again', name: 'Again', commands: [cmd('loadGame', { slot: 1 })] }); q.meta.startScene = 'again'; const sram = pl.emulated!, lo = await begin(q, sram).catch(() => null); if (lo) { film(lo, 120, 'loaded', 5); const blue = blues(lo.shots.at(-1)!.rgba); assert.ok(blue > 2000 && Math.abs(blue - night) < 400, `${blue} of ${night} still at night`); assert.notDeepEqual(lo.shots.at(-1)!.rgba, lo.shots.at(-2)!.rgba, 'it still snows'); await same(lo) } else assert.fail('did not start')
})

test('limits are explained, and older projects open', async () => {
  const p = game([cmd('weather')], (q) => { const m = q.maps[0]!, o = m.objects[0]!; while (m.objects.filter((x) => x.pages.some((g) => g.sheet)).length < 15) m.objects.push({ ...structuredClone(o), id: `x${m.objects.length}`, pages: [{ ...structuredClone(o.pages[0]!), id: `p${n++}`, sheet: q.meta.player.sheet, commands: [] }] }) })
  const said = async () => (await build(p)).diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('|'); assert.match(await said(), /in a game with weather the limit is 15/); p.scenes[0]!.commands.pop(); for (const m of p.maps) m.onEnter = m.onEnter.filter((c) => c.type !== 'weather'); assert.equal(await said(), '')
  const files = new Map<string, any>([['scenes/a.json', { commands: [{ id: 'i', type: 'if', then: [{ id: 'f', type: 'fade' }] }] }]]); migrations[11]!(files); assert.equal(files.get('scenes/a.json').commands[0].then[0].style, 'plain')
})

test('the hardest moments keep their pace: a map with music, heavy rain and a changing filter; a new scene under a filter', async () => {
  const busy = [...base.maps].sort((a, b) => b.objects.length - a.objects.length)[0]!, free = busy.collision.flatMap((r, y) => r.map((v, x) => [v, x, y] as const)).filter((c) => !c[0])[9]!
  const turn = (frames = 50) => ['night', 'sepia', 'inverted', 'none'].flatMap((look) => [cmd('filter', { look, frames }), cmd('wait', { frames: 50 })])
  const pl = await begin(game([cmd('playMusic', { music: base.assets.find((a) => a.kind === 'music')!.id }), cmd('changeMap', { map: busy.id, x: free[1], y: free[2], transition: 'cut' }), cmd('weather', { amount: 'heavy' }), cmd('wait', { frames: 120 }), ...turn(), ...[pic, other, pic].flatMap((k) => [cmd('filter', { look: 'inverted', frames: 20 }), cut(k, false), ...base.characters.slice(0, 4).map((w, i) => cmd('showCharacter', { character: w.id, expression: w.expressions[0]!.id, position: 'custom', x: 50 + i * 90 })), cmd('narration', { text: 'All at once, and more words than that.', noWait: true }), cmd('wait', { frames: 12 }), cmd('filter', { look: 'none', frames: 20 })]), cmd('wait', { frames: 60 })]))
  film(pl, 440, 'busy', 3); const got = await same(pl); console.log(`effects: longest commit ${got.at(-1)!.vblank}/68 lines, dropped frames ${got.at(-1)!.lag}`)
})
