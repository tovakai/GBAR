import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { COMMANDS, COMMAND_LIST, FONT, FONT_HEIGHT, KEY, buildPalette, buildRom, compile, convertPicture, convertSprite, convertTileset, decodePng, emptyProject, encodePng, exprText, glyphIndex, layoutDialogue, loadProject, mapToPalette, saveProject, serializeProject, slug, stableJson, type Command, type Expr, type Project, type ProjectFS, type Rgba } from '../packages/core/src/index.ts'
import { OPS } from '../packages/core/src/ir.ts'
import { nodeFS, runtimeBin } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay, repo } from './harness.ts'

const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `t${Math.random()}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const set = (variable: string, value: Expr, operation = 'set') => cmd('setVariable', { variable, value, operation })
function logic(commands: Command[], names = ['a', 'b', 'c', 'd']): Project {
  const p = emptyProject('Test')
  p.variables = names.map((id) => ({ id, name: id, kind: 'number', initial: 0 }))
  p.scenes = [{ id: 'opening', name: 'Opening', commands }]
  return p
}
const noAssets = { readAsset: async () => { throw new Error('no assets') } }
async function run(p: Project, frames = 60, keys = 0) {
  const r = await compile(p, noAssets)
  const pl = await Player.start(p, r)
  pl.frame(keys, frames)
  return pl
}

test('opcodes match the C header', async () => {
  const h = await readFile(join(repo, 'runtime/include/rv_format.h'), 'utf8')
  const body = h.slice(h.indexOf('    OP_END,'), h.indexOf('OP_COUNT')).replace(/\/\*[\s\S]*?\*\//g, '')
  assert.deepEqual(body.match(/OP_\w+/g)!.map((x) => x.slice(3)), Object.keys(OPS))
})

test('font: every glyph fits its cell and Swedish letters are distinct', () => {
  FONT.glyphs.forEach((g, i) => { assert.equal(g.rows.length, FONT_HEIGHT); assert.ok(g.rows.every((r) => r >= 0 && r < 256), FONT.chars[i]); assert.ok(g.width <= 9, FONT.chars[i]) })
  for (const [x, y] of ['ÅA', 'ÄA', 'ÖO', 'åa', 'äa', 'öo', 'ÅÄ', 'åä'].map((s) => [...s] as [string, string])) assert.notDeepEqual(FONT.glyphs[glyphIndex(x)!]!.rows, FONT.glyphs[glyphIndex(y)!]!.rows)
  assert.equal(glyphIndex('0'), 0x10); assert.equal(glyphIndex('-'), 0x0d)
})

test('text: wrapping, pagination, markup and problems', () => {
  const r = layoutDialogue('word '.repeat(60), () => undefined)
  assert.ok(r.pages.length > 1); assert.ok(r.pages.every((p) => p.length <= 3))
  assert.equal(r.pages.flat().join(' ').replace(/\s+/g, ' ').trim(), 'word '.repeat(60).trim(), 'no text lost')
  assert.deepEqual(layoutDialogue('{pause 30}a{x}', (v) => (v === 'x' ? 258 : undefined)).bytes, [3, 30, 'a'.charCodeAt(0), 5, 2, 1, 0])
  assert.match(layoutDialogue('{nope}', () => undefined).problems[0]!, /nope/)
  assert.match(layoutDialogue('漢', () => undefined).problems[0]!, /no character/)
  assert.equal(layoutDialogue('W'.repeat(80), () => undefined).problems.length, 1)
})

test('vm: arithmetic, branches, loops, calls and switch', async () => {
  const add = (a: Expr, b: Expr): Expr => ({ op: 'add', args: [a, b] })
  const p = logic([
    set('a', { op: 'sub', args: [{ op: 'mul', args: [7, -6] }, { op: 'div', args: [9, 0] }] }),
    cmd('repeat', { times: 5, commands: [cmd('repeat', { times: 3, commands: [set('b', 1, 'add')] }), cmd('if', { condition: { op: 'ge', args: [{ var: 'b' }, 9] }, then: [cmd('break')], else: [] })] }),
    cmd('switch', { variable: 'b', cases: [{ value: 8, commands: [set('c', 1)] }, { value: 9, commands: [set('c', add({ var: 'b' }, 100))] }], default: [set('c', 3)] }),
    cmd('callScene', { scene: 'sub' }), set('d', 1, 'add'),
  ])
  p.scenes.push({ id: 'sub', name: 'Sub', commands: [set('d', 40), cmd('return'), set('d', 99)] })
  const r = await run(p)
  assert.deepEqual(['a', 'b', 'c', 'd'].map((v) => r.get(v)), [-42, 9, 109, 41])
})

test('vm: random stays in range, weighted branches all occur, endless loop cannot hang', async () => {
  const p = logic([cmd('repeat', { mode: 'forever', commands: [
    set('d', { op: 'rand', args: [6] }), cmd('if', { condition: { op: 'or', args: [{ op: 'lt', args: [{ var: 'd' }, 0] }, { op: 'gt', args: [{ var: 'd' }, 5] }] }, then: [set('c', 1)], else: [] }),
    cmd('random', { branches: [{ weight: 9, commands: [set('a', 1, 'add')] }, { weight: 1, commands: [set('b', 1, 'add')] }] }),
  ] })])
  const res = await compile(p, noAssets)
  assert.ok(res.diagnostics.some((d) => /never waits/.test(d.message)))
  const r = await run(p, 50)
  assert.equal(r.get('c'), 0)
  const ratio = r.get('a') / r.get('b')
  assert.ok(ratio > 6 && ratio < 14, `ratio ${ratio}`)
})

test('timed and conditional choices behave the same on the ROM', async () => {
  const p = logic([
    cmd('choice', { timeout: 30, fallback: 2, options: [{ text: 'One', condition: null, commands: [set('a', 1)] }, { text: 'Två åäö', condition: null, commands: [set('a', 2)] }] }),
    cmd('choice', { options: [{ text: 'Hidden', condition: { op: 'eq', args: [{ var: 'a' }, 1] }, commands: [set('b', 1)] }, { text: 'Shown {a}', condition: null, commands: [set('b', 2)] }] }),
    cmd('narration', { text: 'Value {b} and\n{a}!' }), cmd('narration', { text: ' More.', append: true }), set('c', 1),
  ])
  const pl = await run(p, 20); pl.shot('timer'); pl.frame(0, 30); pl.shot('second'); pl.tap(KEY.A); pl.frame(0, 60); pl.shot('text'); pl.tap(KEY.A); pl.frame(0, 60); pl.shot('appended'); pl.tap(KEY.A); pl.frame(0, 9)
  pl.shot('end')
  assert.deepEqual(['a', 'b', 'c'].map((v) => pl.get(v)), [2, 2, 1])
  const got = await replay(pl)
  pl.shots.forEach((s, i) => { assert.deepEqual(got[i]!.vars.slice(0, 4), s.vars); for (let k = 0; k < 38400; k++) if (s.rgba[k * 4]! >> 3 !== got[i]!.rgb[k * 3]! >> 3) assert.fail(`${s.name} differs`) })
})

const noise = (w: number, h: number): Rgba => { let s = 1; const data = new Uint8Array(w * h * 4); for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; data[i] = i % 4 === 3 ? 255 : s >> 16 } return { width: w, height: h, data } }
test('images: palettes respect hardware limits and small ones are exact', () => {
  const pic = convertPicture(noise(300, 200), 999, true)
  assert.ok(pic.palette.length <= 240); assert.equal(pic.map.length, 600); assert.ok(pic.nTiles <= 600)
  const px = Int32Array.from({ length: 64 }, (_, i) => (i % 5) * 1000), pal = buildPalette(px, 15)
  assert.deepEqual([...mapToPalette(px, 8, pal, false)].map((i) => pal[i - 1]), [...px])
  const t = convertTileset(noise(128, 64), [...Array(32).keys()])
  assert.ok(t.palettes.length <= 15 && t.palettes.every((p) => p.length <= 16)); assert.ok(t.reducedTo)
})
test('images: sprite pieces cover every opaque pixel exactly once', () => {
  const img = noise(72, 104)
  for (let y = 0; y < 104; y++) for (let x = 0; x < 72; x++) if ((x - 36) ** 2 / 900 + (y - 60) ** 2 / 1800 > 1) img.data[(y * 72 + x) * 4 + 3] = 0
  const s = convertSprite(img, false), hits = new Uint8Array(72 * 104)
  for (const q of s.pieces) { const n = 8 << q.size; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.x + x < 72 && q.y + y < 104) hits[(q.y + y) * 72 + q.x + x]!++ }
  for (let i = 0; i < hits.length; i++) { assert.ok(hits[i]! <= 1); if (img.data[i * 4 + 3]) assert.equal(hits[i], 1) }
})
test('images: PNG round trip', () => { const n = noise(10, 7); assert.deepEqual([...decodePng(encodePng(n)).data], [...n.data]) })

test('rom: header checksum, logo and marker', async () => {
  const rom = buildRom(await runtimeBin(), new Uint8Array(100), 'TITLE', 'ABCD')
  let sum = 0x19; for (let i = 0xa0; i <= 0xbd; i++) sum += rom[i]!
  assert.equal(sum & 255, 0); assert.equal(rom[0xb2], 0x96)
  let crc = 0xffffffff // CRC-32 of a genuine header logo, as checked by emulators
  for (const b of rom.subarray(4, 0xa0)) { crc ^= b; for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1 }
  assert.equal((~crc >>> 0).toString(16), 'd0beb55e')
})

test('diagnostics: broken references, limits and unreachable content', async () => {
  const p = logic([
    cmd('gotoScene', { scene: 'gone' }), cmd('say', { speaker: 'nobody', text: 'x' }), set('missing', 1), cmd('background', { picture: 'nope' }), cmd('break'), cmd('wait', { frames: -4 }),
    { id: 'z', type: 'fromTheFuture' }, cmd('changeMap', { map: 'x' }), cmd('choice', { options: Array.from({ length: 7 }, () => ({ text: 'a', condition: null, commands: [] })) }),
  ])
  p.scenes.push({ id: 'island', name: 'Island', commands: [] })
  const r = await compile(p, noAssets), text = r.diagnostics.map((d) => d.message).join('\n')
  assert.equal(r.ok, false); assert.equal(r.pack, null)
  for (const m of [/Unknown scene "gone"/, /Unknown character "nobody"/, /Unknown variable "missing"/, /Missing picture "nope"/, /Break is not inside/, /whole number/, /fromTheFuture/, /Unknown map/, /at most 6/, /Island" can never/]) assert.match(text, m)
  assert.ok(r.diagnostics.every((d) => d.at.id))
})

test('project files: load/save round trip is byte-identical and writes only changes', async () => {
  const p = await loadProject(nodeFS(demoDir)), disk = nodeFS(demoDir), mem = new Map<string, string>(), log: string[] = []
  for (const [path, text] of serializeProject(p)) assert.equal(new TextDecoder().decode(await disk.read(path)), text, path)
  const fs: ProjectFS = { list: async () => [], read: async () => new Uint8Array(), write: async (f, d) => { log.push(f); mem.set(f, new TextDecoder().decode(d)) }, remove: async (f) => { log.push('-' + f) } }
  const snap = await saveProject(fs, p); log.length = 0
  p.maps[0]!.collision[3]![3] = 1; p.scenes.pop()
  await saveProject(fs, p, snap)
  const known = new WeakMap<object, string>(); assert.deepEqual(serializeProject(p, known), serializeProject(p)); assert.deepEqual(serializeProject(p, known), serializeProject(p))
  assert.equal(log.length, 2); assert.ok(log[0]!.startsWith('maps/') && log[1]!.startsWith('-scenes/'))
  await assert.rejects(nodeFS(demoDir).read('../../package.json'), /escapes/)
})
test('helpers', () => {
  assert.equal(slug('Åkes Hörna!', ['akes_horna']), 'akes_horna_2'); assert.equal(slug('漢字', []), 'item')
  assert.equal(stableJson({ a: [1, 2], b: [], c: undefined }), '{\n  "a": [1, 2],\n  "b": []\n}\n')
  assert.equal(exprText({ op: 'and', args: [{ op: 'or', args: [{ var: 'x' }, 1] }, { op: 'not', args: [{ var: 'y' }] }] }), '(x or 1) and not (y)')
  assert.equal(new Set(COMMAND_LIST.map((c) => c.type)).size, COMMAND_LIST.length)
})

test('worst-case scene change stays inside VBlank and never tears', async () => {
  // Incompressible picture, text box, choice menu and four full-size characters at once.
  const p = logic([...['a1', 'a2'].flatMap((pic) => [
    ...[0, 1, 2, 3].map((i) => cmd('showCharacter', { character: `c${i}`, expression: 'e', position: 'custom', x: 40 + i * 50 })),
    cmd('background', { picture: pic, transition: 'cut', keepCharacters: true }), cmd('say', { speaker: 'c1', text: 'Everything at once.', noWait: true }),
    cmd('choice', { options: Array.from({ length: 6 }, (_, i) => ({ text: `A rather wide option, number ${i}`, condition: null, commands: [] })) }), cmd('hideBox'),
  ])])
  p.assets = [...['a1', 'a2'].map((id) => ({ id, name: id, file: id, kind: 'picture' as const, dither: false, colors: 239 })), { id: 's', name: 's', file: 's', kind: 'sprite', dither: false }]
  p.characters = [0, 1, 2, 3].map((i) => ({ id: `c${i}`, name: `C${i}`, displayName: `C${i}`, color: '#ffffff', expressions: [{ id: 'e', name: 'e', asset: 's' }] }))
  const a1 = noise(240, 160), a2 = { ...a1, data: a1.data.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)) }, files: Record<string, Rgba> = { a1, a2, s: noise(96, 128) }
  const r = await compile(p, { readAsset: async (f) => encodePng(files[f]!) })
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), [])
  assert.equal(r.report!.assets.find((a) => a.id === 'a1')!.tiles, 600); assert.equal(r.report!.assets.find((a) => a.id === 's')!.tiles, 192)
  const pl = await Player.start(p, r)
  for (let i = 0; i < 90; i++) { pl.frame(i === 60 ? KEY.A : 0); pl.shot(`f${i}`) }
  const got = await replay(pl)
  console.log(`stress: longest commit ${got.at(-1)!.vblank}/68 lines, dropped frames ${got.at(-1)!.lag}`)
  assert.ok(got.at(-1)!.vblank < 68, `${got.at(-1)!.vblank} lines`)
  pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 0), 0, `${s.name}`))
})
