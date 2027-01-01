/** Palettes shared by several pictures: conversion, replaced colours, pieces, old projects, and the game in mGBA. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, choosePalette, compile, convertPicture, convertSprite, encodePng, hex15, hexOf15, loadProject, migrations, preparePiece, linksOf, recolored, serializeProject, sharedColors, takePiece, toPixels, type Command, type Project, type Rgba, type SharedPalette } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `s${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const base = await loadProject(nodeFS(demoDir)), wait = (frames: number) => cmd('wait', { frames }), cut = (picture: string, f = {}) => cmd('background', { picture, transition: 'cut', ...f })
const art = (width: number, height: number, at: (x: number, y: number) => string | null): Rgba => { const data = new Uint8Array(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = at(x, y); if (c) data.set([...[1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)), 255], (y * width + x) * 4) } return { width, height, data } }
const as = (c: string) => hexOf15(hex15(c)), [RED, GREEN, BLUE, GOLD, PINK, BLACK] = ['#ff0000', '#00ff00', '#0000ff', '#ffc000', '#ff80c0', '#000000'].map(as) as [string, string, string, string, string, string]
const shade = (x: number, y: number) => `#${[(x * 9 + y) & 255, (y * 7) & 255, (x * 3 + y * 5) & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`
const files: Record<string, Rgba> = {
  'assets/bars.png': art(240, 160, (x) => ['#e01010', '#10d020', '#1810e0', '#080408'][(x >> 4) & 3]!), // near the palette, not in it
  'assets/soft.png': art(240, 160, shade), 'assets/man.png': art(32, 64, (x, y) => (x < 4 || x >= 28 ? null : y < 32 ? '#f01000' : shade(x, y))),
  'assets/eye.png': art(8, 8, (x) => (x < 4 ? '#00e010' : '#c0c0c0')), 'assets/walk.png': art(48, 128, (x) => (x % 16 < 8 ? '#e80808' : '#10e010')), 'assets/ground.png': art(32, 16, (x, y) => (x < 16 ? (y < 8 ? '#e80808' : '#123456') : '#0808f0')),
}
const CAST: SharedPalette = { id: 'cast', name: 'The cast', colors: [RED, GREEN, BLUE, BLACK], recolor: [{ from: RED, to: GOLD }] }
type Art = Extract<Project['assets'][number], { palette?: unknown }>
function game(commands: Command[], edit?: (p: Project) => void): Project {
  const p = structuredClone(base); p.meta.title = null; p.meta.menuScene = null; p.languages = []; p.meta.gallery = null; p.meta.palettes = [structuredClone(CAST)]; for (const a of p.assets) if ('cycles' in a) delete a.cycles
  const common = { palette: 'cast' }
  p.assets.push(...['bars', 'soft'].map((id) => ({ id, name: id, file: `assets/${id}.png`, kind: 'picture' as const, dither: id === 'soft', colors: 200, ...common })), ...['man', 'eye'].map((id) => ({ id, name: id, file: `assets/${id}.png`, kind: 'sprite' as const, dither: false, ...common })),
    { id: 'walk', name: 'Walk', file: 'assets/walk.png', kind: 'sheet', frameWidth: 16, frameHeight: 32, stride: 8, ...common }, { id: 'ground', name: 'Ground', file: 'assets/ground.png', kind: 'tileset', ...common })
  p.characters.push({ ...structuredClone(p.characters[0]!), id: 'who', name: 'Who', expressions: [{ id: 'plain', name: 'Plain', asset: 'man' }, { id: 'alive', name: 'Alive', asset: 'man', layers: [{ asset: 'eye', x: 8, y: 8, moves: 'no', others: [] }] }] })
  p.scenes[0]!.commands = commands; p.meta.startScene = p.scenes[0]!.id; edit?.(p); return p }
const asset = (p: Project, id: string) => p.assets.find((a) => a.id === id) as Art, read = async (f: string) => (files[f] ? encodePng(files[f]) : nodeFS(demoDir).read(f)), build = (p: Project) => compile(p, { readAsset: read })
const begin = async (p: Project) => { const b = await build(p); assert.deepEqual(b.diagnostics.filter((d) => d.severity === 'error'), []); return Player.start(p, b) }
const at = (pl: Player, x: number, y: number) => { const s = pl.shots.at(-1)!.rgba, o = (y * 240 + x) * 4; return hexOf15(s[o]! >> 3 | s[o + 1]! >> 3 << 5 | s[o + 2]! >> 3 << 10) }
const seen = (pl: Player) => { const s = new Set<string>(); for (let y = 0; y < 160; y++) for (let x = 0; x < 240; x++) s.add(at(pl, x, y)); return s }
async function same(pl: Player) { const got = await replay(pl); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)); assert.equal(got.at(-1)!.error, 0) }
const all = new Set([GOLD, GREEN, BLUE, BLACK]), within = (s: Set<string>) => [...s].filter((c) => !all.has(c))

test('only colours of the palette are used, and the best ones if there are too many', () => {
  const many = Array.from({ length: 200 }, (_, i) => hex15(shade(i, i * 3))), px = toPixels(files['assets/soft.png']!, true)
  for (const max of [1, 2, 15, 100]) { const got = choosePalette(px, max, many); assert.ok(got.length <= max && got.every((c) => many.includes(c))); assert.equal(new Set(got).size, got.length) }
  const few = Int32Array.from({ length: 100 }, (_, i) => hex15(i < 90 ? RED : i < 95 ? '#f80800' : BLUE)); assert.deepEqual(choosePalette(few, 2, [RED, '#f80800', BLUE, GREEN].map(hex15)), [RED, BLUE].map(hex15).sort((a, b) => a - b), 'the one with a close neighbour goes')
  const s = convertSprite(files['assets/man.png']!, true, many); assert.ok(s.palette.length <= 16 && s.palette.slice(1).every((c) => many.includes(c)))
  const c = convertPicture(files['assets/soft.png']!, 50, true, [hex15(shade(0, 0))], many); assert.ok(c.palette.length <= 51 && c.palette.slice(1, -1).every((v) => many.includes(v))); assert.equal(c.palette.at(-1), hex15(shade(0, 0)), 'a cycling colour stays as it is')
})

test('colours found for several pictures suit the small one as well as the large one', () => {
  const big = art(240, 160, (x, y) => `#00${((x + y) & 255).toString(16).padStart(2, '0')}ff`), small = art(8, 8, () => RED), pic = { id: 'a', name: 'a', file: 'a', kind: 'picture' as const, dither: false, colors: 239 }, spr = { id: 'b', name: 'b', file: 'b', kind: 'sprite' as const, dither: false }
  const got = sharedColors([{ asset: pic, img: big }, { asset: spr, img: small }], 8); assert.ok(got.length <= 8 && got.includes(RED), got.join())
  assert.deepEqual(sharedColors([{ asset: spr, img: small }, { asset: { ...spr, id: 'c' }, img: art(8, 8, () => GREEN) }], 8).sort(), [RED, GREEN].sort(), 'exact if there is room')
})

test('pictures, faces, sheets and tiles share a palette in the game', async () => {
  const pl = await begin(game([cut('bars'), wait(20), cmd('showCharacter', { character: 'who', expression: 'plain', position: 'custom', x: 100 }), wait(20), cmd('expression', { character: 'who', expression: 'alive' }), wait(20), cut('soft'), wait(20), cmd('changeMap', { map: 'plain', x: 2, y: 2, transition: 'cut' }), wait(40)], (p) => {
    const m = structuredClone(p.maps[0]!), rows = (v: number) => Array.from({ length: 10 }, () => Array<number>(15).fill(v)); Object.assign(m, { id: 'plain', name: 'Plain', tileset: 'ground', width: 15, height: 10, patches: [], onEnter: [], objects: [], collision: rows(0), layers: { ground: rows(0).map((r, y) => r.map(() => (y < 5 ? 0 : 1))), detail: rows(-1), foreground: rows(-1) } }); p.maps.push(m); p.meta.player.sheet = 'walk' }))
  const look = (name: string, frames: number) => { pl.frame(0, frames); pl.shot(name); return seen(pl) }
  look('bars', 16); assert.deepEqual([0, 16, 32, 48].map((x) => at(pl, x, 4)), [GOLD, GREEN, BLUE, BLACK]); assert.deepEqual(within(look('character', 20)), []); assert.deepEqual(within(look('face', 20)), [])
  const soft = look('soft', 20); assert.deepEqual(within(soft), []); assert.equal(soft.size, 4, 'dithered with all four'); const map = look('map', 30); assert.deepEqual(within(map), []); assert.ok(map.has(GOLD) && map.has(BLUE)); await same(pl)
})

test('a new colour in the palette changes no tiles, and a picture can differ', async () => {
  const p = game([]), img = files['assets/bars.png']!, a = asset(p, 'bars'), first = (x: Rgba) => hexOf15(toPixels(x, false)[0]!), tiles = convertPicture(img, 200, false, [], CAST.colors.map(hex15)).tiles
  assert.equal(first(recolored(a, img, p.meta.palettes)), GOLD); a.recolor = [{ from: RED, to: PINK }]; assert.equal(first(recolored(a, img, p.meta.palettes)), PINK, 'its own change wins')
  p.meta.palettes[0]!.recolor = [{ from: RED, to: BLUE }, { from: BLUE, to: GREEN }]; delete a.recolor; const now = recolored(a, img, p.meta.palettes); assert.deepEqual([0, 16, 32].map((x) => hexOf15(toPixels(now, false)[x]!)), [BLUE, GREEN, GREEN], 'no second match'); assert.deepEqual(convertPicture(img, 200, false, [], p.meta.palettes[0]!.colors.map(hex15)).tiles, tiles)
  assert.equal(recolored({ ...a, palette: 'none' } as Art, img, p.meta.palettes), img); assert.equal(recolored(a, img, [{ id: 'cast', name: '', colors: [] }]), img)
})

test('problems with a palette are said once, where they are', async () => {
  const said = async (edit?: (p: Project) => void) => (await build(game([cut('bars'), cut('soft'), cmd('showCharacter', { character: 'who', expression: 'alive' })], edit))).diagnostics.filter((d) => /colour|palette/.test(d.message)).map((d) => `${d.severity} ${d.at.kind} ${d.at.id}: ${d.message}`)
  assert.deepEqual(await said(), [])
  const gone = await said((p) => { p.meta.palettes = [] }); assert.ok(gone.length >= 3 && gone.every((m) => /^error asset \w+: .*no longer exists/.test(m)), gone.join('\n'))
  const one = async (edit: (s: SharedPalette) => void, want: RegExp) => { const l = await said((p) => edit(p.meta.palettes[0]!)); assert.equal(l.length, 1, l.join('\n')); assert.match(l[0]!, want) }
  await one((s) => { s.colors = []; delete s.recolor }, /^warning palette cast: The cast has no colours/); await one((s) => { s.colors.push('blue') }, /^error palette cast: .*"blue"/); await one((s) => { s.recolor!.push({ from: PINK, to: RED }) }, /^warning palette cast: .*no longer in the palette/)
  await one((s) => { s.colors = Array.from({ length: 240 }, (_, i) => hexOf15(i * 7)); delete s.recolor }, /^error palette cast: .*240 colours; the limit is 239/)
})

test('pieces bring their palette along, or use the one that is there', async () => {
  const p = game([cut('bars')]), piece = takePiece(p, { kind: 'scene', id: p.meta.startScene }, 'Piece'); assert.deepEqual(piece.project.meta.palettes, [CAST]); assert.equal(takePiece(game([cut('tram_night')]), { kind: 'scene', id: p.meta.startScene }, 'Piece').project.meta.palettes.length, 0)
  const put = async (edit: (q: Project) => void) => { const q = structuredClone(base); edit(q); const i = await preparePiece(piece, q, linksOf(piece, q, []), [], read, read, []); i.apply(q); return q }
  const other = await put((q) => { q.meta.palettes = [{ id: 'cast', name: 'The cast', colors: [PINK] }] }); assert.equal(other.meta.palettes.length, 2); const [, b] = other.meta.palettes; assert.notEqual(b!.id, 'cast'); assert.notEqual(b!.name, 'The cast'); assert.deepEqual(b!.colors, CAST.colors); assert.ok(other.assets.some((a) => 'palette' in a && a.palette === b!.id && a.kind === 'picture'))
  const same = await put((q) => { q.meta.palettes = [{ ...structuredClone(CAST), id: 'mine', name: 'Mine' }]; q.assets.push({ ...structuredClone(asset(p, 'bars')), id: 'here', palette: 'mine' } as Art) }); assert.equal(same.meta.palettes.length, 1); assert.equal(same.assets.filter((a) => a.file.includes('bars')).length, 1, 'nor is the picture added again')
})

test('older projects have no shared palettes, and palettes survive saving', async () => {
  const files = new Map<string, any>([['project.json', {}]]); migrations[18]!(files); assert.deepEqual(files.get('project.json'), { palettes: [] })
  const text = serializeProject(game([])), back = await loadProject({ list: async (d) => [...text.keys()].filter((k) => k.startsWith(`${d}/`)).map((k) => k.slice(d.length + 1)), read: async (f) => new TextEncoder().encode(text.get(f)!), write: async () => {}, remove: async () => {} }); assert.deepEqual(back.meta.palettes, [CAST]); assert.equal(asset(back, 'man').palette, 'cast')
})
