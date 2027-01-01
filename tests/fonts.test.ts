/** Fonts of a project: pictures and BDF files, characters beyond the built-in ones, and the ROM. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { BUILTIN, COMMANDS, Face, KEY, TEMPLATE, compile, convertFont, emptyProject, encodePng, fontTemplate, glyphBytes, layoutDialogue, migrations, type Command, type FontAsset, type Glyph, type Project } from '../packages/core/src/index.ts'
import { Player, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `f${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const choice = (...t: string[]) => cmd('choice', { options: t.map((text) => ({ text, condition: null, commands: [] })) })
const asset = (file: string, f: Partial<FontAsset> = {}): FontAsset => ({ id: 'font', name: 'Font', file, kind: 'font', cellWidth: 8, cellHeight: 8, characters: '', proportional: true, spacing: 1, spaceWidth: 4, lineGap: 1, ...f })
const utf8 = (s: string) => new TextEncoder().encode(s)
/** Writes glyphs as a BDF file; `ascent` rows are above the line on which letters stand. */
function bdf(glyphs: Map<string, Glyph>, height: number, ascent: number): Uint8Array {
  const out = ['STARTFONT 2.1', 'FONT test', `FONTBOUNDINGBOX 16 ${height} 0 ${ascent - height}`, `FONT_ASCENT ${ascent}`, `FONT_DESCENT ${height - ascent}`, 'CHARSET_REGISTRY "ISO10646"']
  for (const [c, g] of glyphs) out.push(`STARTCHAR u${c.codePointAt(0)}`, `ENCODING ${c.codePointAt(0)}`, `DWIDTH ${g.width} 0`, `BBX 16 ${height} 0 ${ascent - height}`, 'BITMAP', ...g.rows.map((r) => { let v = 0; for (let x = 0; x < 16; x++) if (r >> x & 1) v |= 0x8000 >> x; return v.toString(16).toUpperCase().padStart(4, '0') }), 'ENDCHAR')
  return utf8(out.join('\n') + '\nENDFONT\n')
}
/** 400 kanji, each a different 12×12 pattern. */
const KANJI = Array.from({ length: 400 }, (_, i) => String.fromCodePoint(0x4e00 + i))
const wide = new Map<string, Glyph>([...KANJI, 'あ', '。', '「', '」', '、'].map((c, i) => [c, { width: 13, rows: Array.from({ length: 12 }, (_, y) => y === 0 || y === 11 ? 0xfff : 0x801 | ((i * 2654435761 >>> (y * 2)) & 0x3ff) << 1) }]))
function game(commands: Command[], a?: FontAsset): Project {
  const p = emptyProject('F'); p.scenes[0]!.commands = commands; p.characters = [{ id: 'a', name: 'A', displayName: 'Cat', color: '#ff8080', expressions: [] }]
  p.meta.reading = { ...p.meta.reading, history: 'l' }; if (a) { p.assets = [a]; p.meta.font = a.id } return p
}
const build = (p: Project, file?: Uint8Array) => compile(p, { readAsset: async () => { if (!file) throw new Error('no files'); return file } })
const messages = async (p: Project, file?: Uint8Array) => (await build(p, file)).diagnostics.map((d) => `${d.at.kind}/${d.at.id} ${d.severity} ${d.message}`)
async function same(pl: Player) { const got = await replay(pl); assert.equal(got.length, pl.shots.length); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)) }
/** Every kind of text: caption in both sizes, dialogue with a name, a menu, and the history. */
async function tour(p: Project, file?: Uint8Array) {
  const pl = await Player.start(p, await build(p, file)); pl.frame(0, 8); pl.shot('caption'); pl.frame(0, 20); pl.shot('large'); pl.frame(0, 30); pl.shot('text')
  pl.until(() => pl.sim.debug().choosing); pl.frame(0, 4); pl.shot('menu'); pl.frame(KEY.L, 2); pl.frame(0, 20); pl.shot('history'); return pl
}
const script = (a: string, b: string, c: string, d: string) => [cmd('textSpeed', { speed: 0 }), cmd('caption', { text: a, size: 'normal' }), cmd('wait', { frames: 15 }), cmd('caption', { text: a, size: 'large' }), cmd('wait', { frames: 15 }), cmd('say', { speaker: 'a', text: b }), choice(c, d)]

test('the built-in font looks the same when it comes from a picture or a BDF file', async () => {
  const from = asset('font.png', TEMPLATE), png = encodePng(fontTemplate()), a = convertFont(from, png), b = convertFont(asset('font.bdf'), bdf(BUILTIN.glyphs, 11, 9))
  for (const f of [a, b]) { assert.deepEqual([f.height, f.lineHeight, f.baseline], [11, 12, 8]); assert.equal(f.glyphs.size, BUILTIN.glyphs.size) }
  for (const [c, g] of BUILTIN.glyphs) { assert.deepEqual(b.glyphs.get(c), g, c) }
  const trimmed = [...BUILTIN.glyphs].filter(([c, g]) => a.glyphs.get(c)!.width !== g.width).map(([c]) => c); console.log('drawn with a blank column:', trimmed.join(' '))
  const say = script('Öl & Ål', 'The quick brown fox jumps över den lata hunden, {pause 5}again and again.', 'Yes', 'Nej, aldrig'), plain = await tour(game(say)), one = await tour(game(say, from), png), two = await tour(game(say, asset('f.bdf')), bdf(BUILTIN.glyphs, 11, 9))
  for (const o of [one, two]) plain.shots.forEach((s, i) => assert.ok(Buffer.from(s.rgba).equals(Buffer.from(o.shots[i]!.rgba)), s.name))
  await same(two)
})

test('wide characters, and more of them than one byte can count, appear pixel by pixel', async () => {
  const file = bdf(wide, 12, 10), a = asset('k.bdf', { lineGap: 2 }), lines = KANJI.slice(0, 384).join(''), p = game([...script('一丁', KANJI.slice(300, 312).join(''), KANJI[390]! + 'OK', KANJI[250]!)], a)
  p.characters[0]!.displayName = KANJI[399]!; p.scenes.push({ ...structuredClone(p.scenes[0]!), id: 'rest', name: 'Rest', commands: [cmd('narration', { text: lines })] }); p.scenes[0]!.commands.push(cmd('gotoScene', { scene: 'rest' }))
  const pl = await tour(p, file), s = pl.shots.find((x) => x.name === 'text')!, b = p.meta.ui.box, x0 = b.x * 8 + b.padX, y0 = b.y * 8 + b.padY, ink = (x: number, y: number) => [0, 1, 2].map((k) => s.rgba[(y * 240 + x) * 4 + k]! >> 3).join()
  const color = ink(x0, y0), missed: string[] = []
  KANJI.slice(300, 312).forEach((c, i) => wide.get(c)!.rows.forEach((r, y) => { for (let x = 0; x < 12; x++) if ((ink(x0 + i * 13 + x, y0 + y) === color) !== !!(r >> x & 1)) missed.push(`${c} ${x},${y}`) }))
  assert.deepEqual(missed, []); await same(pl)
  assert.deepEqual([0, 207, 208, 462, 463, 4287].map(glyphBytes), [[0x20], [0xef], [0xf0, 1], [0xf0, 255], [0xf1, 1], [0xff, 255]])
})

test('lines without spaces break between characters, but not before closing marks', () => {
  const face = new Face(convertFont(asset('k.bdf'), bdf(wide, 12, 10))), at = (t: string) => layoutDialogue(t, () => undefined, undefined, { width: 13 * 4, lines: 9 }, face)
  assert.deepEqual(at('一丁丂七丄丅').pages[0], ['一丁丂七', '丄丅']); assert.deepEqual(at('一丁丂七。丄').pages[0], ['一丁丂', '七。丄'])
  assert.deepEqual(at('一丁丂「七」').pages[0], ['一丁丂', '「七」']); assert.deepEqual(at('一丁丂七丄').problems, [])
})

test('what a font cannot do is said with a place, and nothing is dropped silently', async () => {
  const cat = (p: Project) => { p.characters = []; return p }, say = (t: string) => [cmd('narration', { text: t })], file = bdf(wide, 12, 10), a = asset('k.bdf')
  assert.deepEqual(await messages(cat(game(say('一 å'), a)), file), ['ui/font warning The font lacks å. The built-in font is used for it'])
  assert.match((await messages(game(say('Ж'), a), file)).join(), /error The font has no character "Ж"/)
  const q = game(say('a'), a); q.meta.font = 'gone'; assert.deepEqual(await messages(q, file), ['ui/font error Missing font "gone"'])
  const tall = new Map([['A', { width: 5, rows: Array(13).fill(1) }]]); assert.match((await messages(game(say('a'), a), bdf(tall, 13, 11))).join(), /asset\/font error .*13 pixels high; the limit is 12/)
  const grid = (f: Partial<FontAsset>) => () => convertFont(asset('g.png', { ...TEMPLATE, ...f }), encodePng(fontTemplate()))
  assert.throws(grid({ characters: 'ABA' }), /"A" is listed twice/); assert.throws(grid({ cellHeight: 32 }), /cells of 10×32 pixels, but \d+ characters/); assert.throws(grid({ characters: '' }), /List the characters/); assert.throws(() => convertFont(a, utf8('hello')), /not a BDF font/)
  const many = new Map(Array.from({ length: 4400 }, (_, i) => [String.fromCodePoint(0x4e00 + i), { width: 9, rows: [255] }])), all = game(Array.from({ length: 44 }, (_, k) => say([...many.keys()].slice(k * 100, k * 100 + 100).join(''))[0]!), a)
  assert.match((await messages(all, bdf(many, 1, 1))).join(), /uses 4495 different characters; the limit is 4288/)
  const files = new Map<string, any>([['project.json', {}]]); migrations[8]!(files); assert.equal(files.get('project.json').font, null)
})
