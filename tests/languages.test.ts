/** Translations: keys, spreadsheets, fallbacks, and the choice of language on the ROM. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS, KEY, LANGUAGE_ID, TITLE_ID, collectTexts, compile, emptyProject, exportTexts, importTexts, loadProject, migrations, newTitle, parseCsv, saveProject, translate, translation, unusedTexts, type Command, type Project } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, compileDir, demoDir, pixelDiff, replay } from './harness.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `l${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const choice = (...t: string[]) => cmd('choice', { options: t.map((text) => ({ text, condition: null, commands: [] })) })
const set = (variable: string, value: number) => cmd('setVariable', { variable, value })
function game(commands: Command[], words: Record<string, string> = {}): Project {
  const p = emptyProject('L'); p.scenes[0]!.commands = commands; p.variables = [{ id: 'x', name: 'x', kind: 'number', initial: 0 }]
  p.characters = [{ id: 'a', name: 'A', displayName: 'Cat', color: '#ff8080', expressions: [] }]; p.languages = [{ id: 'sv', name: 'Svenska', texts: {} }]; fill(p, words); return p
}
const fill = (p: Project, words: Record<string, string>) => { const items = collectTexts(p); for (const i of items) if (words[i.source]) translate(p.languages[0]!, items, i.key, i.source, words[i.source]!) }
const build = (p: Project, language?: number) => compile(p, { readAsset: async () => { throw new Error('no files') }, language })
const begin = async (p: Project, sram?: Uint8Array, language?: number) => Player.start(p, await build(p, language), sram)
async function same(pl: Player) { const got = await replay(pl); assert.equal(got.length, pl.shots.length); pl.shots.forEach((s, i) => assert.equal(pixelDiff(s, got[i]!, 1), 0, s.name)) }
const shot = (pl: Player, name: string) => { pl.shot(name); return pl.shots.at(-1)!.rgba }
const messages = async (p: Project) => (await build(p)).diagnostics.map((d) => `${d.at.kind}/${d.at.id}/${d.at.command ?? ''} ${d.severity} ${d.message}`)

test('the ROM shows each language exactly as a game written in it would look', async () => {
  const sv = { 'A cat.': 'En katt som är ganska mycket längre än på engelska, så att raden bryts.', Cat: 'Katt', 'Yes, please': 'Ja', No: 'Nej tack, inte nu', Chapter: 'Kapitel', ' And more.': ' Och mer.' } as Record<string, string>
  const script = (t: (s: string) => string) => [cmd('textSpeed', { speed: 0 }), cmd('caption', { text: t('Chapter') }), cmd('wait', { frames: 10 }), cmd('say', { speaker: 'a', text: t('A cat.'), noWait: true }), cmd('narration', { text: t(' And more.'), append: true }), choice(t('Yes, please'), t('No')), set('x', 1)]
  const p = game(script((s) => s), sv), q = game(script((s) => sv[s]!)); q.languages = []; q.characters[0]!.displayName = 'Katt'; assert.deepEqual(await messages(p), [])
  const run = async (g: Project, language?: number) => { const pl = await begin(g, undefined, language); pl.frame(0, 8); shot(pl, 'caption'); pl.frame(0, 20); shot(pl, 'text'); pl.tap(KEY.A); pl.frame(0, 5); shot(pl, 'menu'); await same(pl); return pl.shots.map((s) => Buffer.from(s.rgba)) }
  const [a, b, c] = await Promise.all([run(p, 1), run(q), run(p, 0)]); a.forEach((s, i) => assert.ok(s.equals(b[i]!), `picture ${i}`)); assert.ok(!c[1]!.equals(a[1]!))
})

test('the player chooses: at the first start, kept after power off, changed in the title and by command', async () => {
  const p = game([cmd('narration', { text: 'Hello.' }), set('x', 1), cmd('chooseLanguage'), set('x', 2), cmd('narration', { text: 'Hello.' }), cmd('wait', { frames: 600 })], { 'Hello.': 'Hej.', Game: 'Spel', 'New game': 'Börja', Continue: 'Fortsätt', Language: 'Språk', Cat: 'Katt' })
  p.meta.title = newTitle('Game'); fill(p, { Game: 'Spel', 'New game': 'Börja', Language: 'Språk' })
  const choosing = (q: Player, id: string) => q.until(() => q.command() === id && q.sim.debug().choosing), a = await begin(p)
  choosing(a, LANGUAGE_ID); a.frame(0, 3); a.shot('first start'); a.pick(1); choosing(a, TITLE_ID); a.frame(0, 3); const swedish = shot(a, 'title sv'); await same(a)
  const b = await begin(p, a.sim.sram()); b.frame(0, 3); assert.notEqual(b.command(), LANGUAGE_ID, 'not asked again'); choosing(b, TITLE_ID); b.frame(0, 3); assert.deepEqual(shot(b, 'again'), swedish)
  b.pick(1); b.frame(0, 4); b.shot('language menu'); b.pick(0); b.frame(0, 4); const english = shot(b, 'title en'); assert.notDeepEqual(english, swedish); b.pick(1); b.frame(0, 4); b.pick(1); b.frame(0, 4); assert.deepEqual(shot(b, 'and back'), swedish)
  b.pick(0); b.until(() => b.get('x') === 1); b.until(() => b.sim.debug().choosing); b.frame(0, 3); b.shot('command'); b.pick(0); b.until(() => b.get('x') === 2); b.frame(0, 30); b.shot('hello'); await same(b)
  const c = await begin(p, b.sim.sram()); choosing(c, TITLE_ID); c.frame(0, 3); assert.deepEqual(shot(c, 'en after power off'), english)
  // A cartridge whose language no longer exists asks again; a forced language does not ask.
  const d = structuredClone(p); d.languages[0]!.id = 'de'; const e = await begin(d, a.sim.sram()); choosing(e, LANGUAGE_ID)
  const f = await begin(p, undefined, 1); choosing(f, TITLE_ID); f.frame(0, 3); assert.deepEqual(shot(f, 'forced'), swedish)
})

test('missing, outdated and faulty translations are reported and the original is shown', async () => {
  const p = game([cmd('narration', { text: 'One' }), cmd('narration', { text: 'Two' }), cmd('narration', { text: 'Three' })], { One: 'Ett', Two: 'Två', Cat: 'Katt' }), [one, two] = p.scenes[0]!.commands
  two!.text = 'Two!'; const m = await messages(p); assert.equal(m.length, 2); assert.match(m.join(), /Svenska: 1 text is not translated and will appear in English/); assert.match(m.join(), /1 translation belongs to an earlier/)
  p.languages[0]!.texts[one!.id]!.text = 'Ett {nope} 漢'; const bad = await messages(p); assert.ok(bad.some((x) => x.startsWith(`language/sv/${one!.id} error Svenska: Unknown tag`))); assert.ok(bad.some((x) => /no character/.test(x)))
  const wide = game([choice('Yes')], { Yes: 'Ett svar som är alldeles för långt för att få plats på skärmen', Cat: 'Katt' }); assert.match((await messages(wide)).join(), /language\/sv\/l\d+\/0 error Svenska:.*too wide/)
  p.languages = [1, 2, 3, 4, 5, 6].map((i) => ({ id: `x${i}`, name: `X${i}`, texts: {} })); assert.match((await messages(p)).join(), /7 languages; the limit is 6/)
  assert.match((await messages({ ...game([cmd('chooseLanguage')]), languages: [] })).join(), /only one language/)
})

test('answers can be reordered, removed and edited without mixing up their translations', () => {
  const p = game([choice('A', 'B', 'C')], { A: 'a', B: 'b', C: 'c' }), c = p.scenes[0]!.commands[0]!, l = p.languages[0]!, look = () => collectTexts(p).filter((i) => i.who === '(answer)').map((i) => translation(l, i.key, i.source).text).join()
  ;(c.options as unknown[]).reverse(); assert.equal(look(), 'c,b,a'); const items = collectTexts(p); translate(l, items, `${c.id}/0`, 'C', 'cc'); assert.equal(look(), 'cc,b,a')
  ;(c.options as unknown[]).splice(0, 1); assert.equal(look(), 'b,a'); const i2 = collectTexts(p); translate(l, i2, `${c.id}/0`, 'B', ''); assert.equal(look(), ',a'); assert.deepEqual(unusedTexts(l, i2), [])
})

test('spreadsheet: everything survives the round trip, also through other programs', () => {
  const odd = ['=1+1', '-5 degrees', "'quoted", "'=x", '"Hi," she said;\nand left', '\tTab', '@home', 'Åäö – “ok”'], p = game(odd.map((text) => cmd('narration', { text }))), items = collectTexts(p); for (const i of items) translate(p.languages[0]!, items, i.key, i.source, `${i.source}`)
  const csv = exportTexts(p), q = structuredClone(p); q.languages[0]!.texts = {}; const r = importTexts(q, csv); assert.deepEqual([r.changed, r.old, r.unknown, r.columns], [items.length, 0, [], []]); assert.deepEqual(q.languages[0]!.texts, p.languages[0]!.texts); assert.equal(importTexts(q, csv).changed, 0)
  assert.ok(!parseCsv(csv).slice(1).some((row) => row.some((c) => /^[=+@-]/.test(c))), 'no cell is taken for a formula')
  // Semicolons and plain newlines, columns in another order, one unknown row and column, an empty cell.
  const said = items.filter((i) => i.kind === 'dialogue'), k = said[1]!.key, other = `svenska;id;english;Note\n"Minus; 5";${k};'-5 degrees;x\n;${said[0]!.key};'=1+1;\nz;gone;;\nNy;${said[2]!.key};Old text;\n`, s = importTexts(q, other)
  assert.deepEqual([s.changed, s.old, s.unknown, s.columns], [2, 1, ['gone'], ['Note']]); assert.equal(q.languages[0]!.texts[k]!.text, 'Minus; 5'); assert.equal(q.languages[0]!.texts[said[0]!.key]!.text, '=1+1'); assert.equal(translation(q.languages[0]!, said[2]!.key, said[2]!.source).state, 'old')
  assert.throws(() => importTexts(q, 'a,b\n1,2'), /first row/); assert.throws(() => importTexts(q, 'id,English\nx,y'), /No column/); assert.throws(() => parseCsv('a,"b'), /damaged/)
})

test('the demo is completely translated and playable in Swedish; format 7 projects are upgraded', async () => {
  const { project, result } = await compileDir(demoDir, undefined, { language: 1 }); assert.deepEqual(result.diagnostics, [])
  const p = await Player.start(project, result); p.toChoice(); p.shot('title'); p.pick(0); p.until(() => p.command() !== TITLE_ID); p.frame(0, 120); p.shot('opening'); p.free(); p.walk('U3 L2'); p.face('U'); p.tap(KEY.A); p.toChoice(); p.shot('choice'); await same(p)
  const dir = await mkdtemp(join(tmpdir(), 'reverie-lang-')); try { await saveProject(nodeFS(dir), project); assert.deepEqual((await loadProject(nodeFS(dir))).languages, project.languages) } finally { await rm(dir, { recursive: true, force: true }) }
  const files = new Map<string, any>([['project.json', { title: {} }]]); migrations[7]!(files); assert.deepEqual(files.get('project.json'), { title: { language: 'Language' }, language: 'English', askLanguage: true })
})
