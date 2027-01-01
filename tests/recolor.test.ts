/** Replaced colours: in pictures, characters, faces, walking sheets and tilesets, with cycles, and in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, compile, convertPicture, emptyPage, encodePng, hex15, hexOf15, loadProject, recolored, recoloring, type Command, type Project, type Rgba } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `r${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames }), cut = (picture: string) => cmd('background', { picture, transition: 'cut' })
const art = (width: number, height: number, at: (x: number, y: number) => string | null): Rgba => { const data = new Uint8Array(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = at(x, y); if (c) data.set([...[1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)), 255], (y * width + x) * 4) } return { width, height, data } }
const RED = '#f80000', GREEN = '#00f800', BLUE = '#0000f8', GREY = '#808080', GOLD = '#f8c000', PINK = '#f880c0'
const files: Record<string, Rgba> = {
  'assets/bars.png': art(240, 160, (x) => [RED, GREEN, BLUE, GREY][(x >> 4) & 3]!),
  'assets/man.png': art(32, 64, (x, y) => (x < 4 || x >= 28 ? null : y < 32 ? RED : BLUE)),
  'assets/eye.png': art(8, 8, () => GREEN), 'assets/shut.png': art(8, 8, () => GREY),
  'assets/walk.png': art(48, 128, (x) => (x % 16 < 8 ? RED : GREEN)),
  'assets/ground.png': art(32, 16, (x, y) => (x < 16 ? (y < 8 ? RED : GREEN) : BLUE)),
}
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; for (const a of p.assets) if ('cycles' in a) delete a.cycles
  p.assets.push({ id: 'bars', name: 'Bars', file: 'assets/bars.png', kind: 'picture', dither: false, colors: 200 }, ...['man', 'eye', 'shut'].map((id) => ({ id, name: id, file: `assets/${id}.png`, kind: 'sprite' as const, dither: false })),
    { id: 'walk', name: 'Walk', file: 'assets/walk.png', kind: 'sheet', frameWidth: 16, frameHeight: 32, stride: 8 }, { id: 'ground', name: 'Ground', file: 'assets/ground.png', kind: 'tileset' })
  p.characters.push({ ...structuredClone(p.characters[0]!), id: 'who', name: 'Who', expressions: [{ id: 'plain', name: 'Plain', asset: 'man' }, { id: 'alive', name: 'Alive', asset: 'man', layers: [{ asset: 'eye', x: 8, y: 8, moves: 'blinks', others: ['shut'] }] }] })
  p.scenes[0]!.commands = commands; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
const asset = (p: Project, id: string) => p.assets.find((a) => a.id === id) as Extract<Project['assets'][number], { recolor?: unknown }>
const build = (p: Project) => compile(p, { readAsset: async (f) => (files[f] ? encodePng(files[f]) : nodeFS(demoDir).read(f)) })
const said = async (p: Project) => (await build(p)).diagnostics.filter((d) => /colour/.test(d.message)).map((d) => `${d.severity}: ${d.message}`)
const begin = async (p: Project) => { const b = await build(p); assert.deepEqual(b.diagnostics.filter((d) => d.severity === 'error'), []); return Player.start(p, b) }
const at = (pl: Player, x: number, y: number) => { const s = pl.shots.at(-1)!.rgba, o = (y * 240 + x) * 4; return hexOf15(s[o]! >> 3 | s[o + 1]! >> 3 << 5 | s[o + 2]! >> 3 << 10) }, as = (c: string) => hexOf15(hex15(c))
async function same(pl: Player) { const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); assert.equal(got.at(-1)!.error, 0) }

test('a colour written down and read again is the same', () => { for (let c = 0; c < 32768; c++) assert.equal(hex15(hexOf15(c)), c); const turn = recoloring([{ from: RED, to: GOLD }, { from: GOLD, to: BLUE }]); assert.equal(turn(hex15(RED)), hex15(GOLD), 'not twice'); assert.equal(turn(hex15(GOLD)), hex15(BLUE)) })

test('pictures, characters, faces and a copy in other colours', async () => {
  const pl = await begin(game([cut('bars'), wait(10), cut('bars2'), wait(10), cmd('showCharacter', { character: 'who', expression: 'plain', position: 'custom', x: 100 }), wait(20), cmd('expression', { character: 'who', expression: 'alive' }), wait(20)], (p) => {
    p.assets.push({ ...structuredClone(asset(p, 'bars')), id: 'bars2', recolor: [{ from: as(RED), to: as(GOLD) }, { from: as(GREY), to: as(PINK) }] } as never)
    asset(p, 'man').recolor = [{ from: as(RED), to: as(PINK) }]; asset(p, 'eye').recolor = [{ from: as(GREEN), to: as(GOLD) }] }))
  const look = (name: string, frames: number) => { pl.frame(0, frames); pl.shot(name); return [0, 16, 32, 48].map((x) => at(pl, x, 4)) }
  assert.deepEqual(look('file', 8), [RED, GREEN, BLUE, GREY].map(as)); assert.deepEqual(look('copy', 10), [GOLD, GREEN, BLUE, PINK].map(as))
  look('character', 20); const s = pl.shots.at(-1)!, colours = new Set<string>(); for (let y = 90; y < 160; y++) for (let x = 0; x < 240; x++) colours.add(at(pl, x, y)); assert.ok(s && colours.has(as(PINK)) && !colours.has(as(RED)), [...colours].join())
  look('face', 18); const face = new Map<string, number>(); for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) { const c = at(pl, x, y); face.set(c, (face.get(c) ?? 0) + 1) }
  const bars = (c: string) => [GOLD, GREEN, BLUE, PINK].map(as).includes(c); assert.ok([...face.keys()].every(bars), [...face.keys()].join()); await same(pl)
})

test('a copy takes little room on the cartridge', async () => {
  const size = async (copies: boolean) => (await build(game([cut('tram_night'), ...(copies ? [cut('again')] : [])], (p) => { const a = asset(p, 'tram_night'); p.assets.push({ ...structuredClone(a), id: 'again', recolor: [{ from: '#000000', to: RED }] } as never) }))).pack!.length
  const more = await size(true) - await size(false); assert.ok(more > 1200 && more < 2000, `${more} bytes`) // its map and its palette
})

test('walking sheets and tiles, with a cycle that follows along', async () => {
  const pl = await begin(game([cmd('changeMap', { map: 'plain', x: 2, y: 2, transition: 'cut' }), wait(60)], (p) => {
    const m = structuredClone(p.maps[0]!); Object.assign(m, { id: 'plain', name: 'Plain', tileset: 'ground', width: 15, height: 10, patches: [], onEnter: [], collision: Array.from({ length: 10 }, () => Array(15).fill(0)) })
    m.layers = { ground: Array.from({ length: 10 }, (_, y) => Array.from({ length: 15 }, () => (y < 5 ? 0 : 1))), detail: Array.from({ length: 10 }, () => Array(15).fill(-1)), foreground: Array.from({ length: 10 }, () => Array(15).fill(-1)) }
    m.objects = [{ id: 'o', name: 'O', x: 8, y: 8, width: 1, height: 1, pages: [{ ...emptyPage(), sheet: 'walk' }] }]; p.maps.push(m)
    asset(p, 'walk').recolor = [{ from: as(GREEN), to: as(PINK) }]; const g = asset(p, 'ground') as Extract<Project['assets'][number], { kind: 'tileset' }>; g.recolor = [{ from: as(RED), to: as(GOLD) }, { from: as(BLUE), to: as(GREY) }]; g.cycles = [{ colors: [RED, GREEN], frames: 10 }] }))
  const tops = new Set<string>(), all = new Set<string>()
  for (let i = 0; i < 30; i++) { pl.frame(0, 2); pl.shot(`map ${i}`); tops.add(`${at(pl, 200, 2)} ${at(pl, 200, 10)}`); for (let y = 100; y < 160; y++) for (let x = 0; x < 240; x++) all.add(at(pl, x, y)) }
  const two = [...tops].filter((t) => !t.startsWith('#000000')).sort(); assert.deepEqual(two, [`${as(GOLD)} ${as(GREEN)}`, `${as(GREEN)} ${as(GOLD)}`].sort()); assert.ok(all.has(as(GREY)) && !all.has(as(BLUE)) && all.has(as(PINK)) && all.has(as(RED)), [...all].join()); await same(pl)
})

test('cycling colours of a picture keep their places when they are replaced', async () => {
  const pl = await begin(game([cut('bars'), wait(60)], (p) => { const a = asset(p, 'bars') as Extract<Project['assets'][number], { kind: 'picture' }>; a.cycles = [{ colors: [RED, GREEN, BLUE], frames: 8 }]; a.recolor = [{ from: as(GREEN), to: as(GOLD) }] })), views = new Set<string>()
  for (let i = 0; i < 24; i++) { pl.frame(0, 2); pl.shot(`cycle ${i}`); if (at(pl, 48, 4) !== '#000000') views.add([0, 16, 32, 48].map((x) => at(pl, x, 4)).join()) }
  assert.deepEqual([...views].sort(), [[RED, GOLD, BLUE, GREY], [BLUE, RED, GOLD, GREY], [GOLD, BLUE, RED, GREY]].map((l) => l.map(as).join()).sort()); await same(pl)
})

test('the editor shows the same as the game', () => {
  const p = game([]), a = asset(p, 'bars'), img = files['assets/bars.png']!; assert.equal(recolored(a, img, []), img, 'untouched without changes'); a.recolor = [{ from: as(RED), to: as(GOLD) }]
  const c = convertPicture(img, 200, false), now = recolored(a, img, []); for (let i = 0; i < 240 * 160; i++) assert.equal(hex15(`#${[0, 1, 2].map((k) => now.data[i * 4 + k]!.toString(16).padStart(2, '0')).join('')}`), c.preview[i] === hex15(RED) ? hex15(GOLD) : c.preview[i])
  const man = asset(p, 'man'); man.recolor = [{ from: as(BLUE), to: as(GREY) }]; const m = recolored(man, files['assets/man.png']!, []); assert.deepEqual([m.width, m.height, m.data[3], [...m.data.subarray((40 * 32 + 10) * 4, (40 * 32 + 10) * 4 + 4)]], [32, 64, 0, [132, 132, 132, 255]])
})

test('what does not work is said, once and with its place', async () => {
  const show = [cut('bars'), cmd('showCharacter', { character: 'who', expression: 'plain' }), cmd('showCharacter', { character: 'who', expression: 'alive' })]
  assert.deepEqual(await said(game(show)), [])
  const gone = await said(game(show, (p) => { asset(p, 'bars').recolor = [{ from: '#102030', to: RED }]; asset(p, 'man').recolor = [{ from: '#102030', to: RED }, { from: '#405060', to: RED }] })); assert.equal(gone.length, 2, gone.join('\n')); assert.match(gone[0]!, /^warning: Bars: #102030 should get another colour, but is no longer/); assert.match(gone[1]!, /^warning: man: #102030, #405060 should/)
  assert.match((await said(game(show, (p) => { asset(p, 'bars').recolor = [{ from: 'red', to: RED }] })))[0]!, /^error: Bars: has a replaced colour that is not written like/)
  assert.match((await said(game(show, (p) => { asset(p, 'bars').recolor = [{ from: RED, to: GOLD }, { from: as(RED), to: BLUE }] })))[0]!, /^error: Bars: replaces the same colour twice/)
})
