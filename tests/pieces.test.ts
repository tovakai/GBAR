/** Pieces: what goes along, what is matched, renamed or left out, and that the result plays. Library: on disk and back. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COMMANDS, Library, PROJECT_VERSION, compile, linksOf, loadProject, preparePiece, starter, takePiece, type Command, type GamePiece, type Link, type MapObject, type Project } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { Player, demoDir, pixelDiff, replay } from './harness.ts'

let n = 0
const cmd = (type: string, f: Record<string, unknown> = {}): Command => ({ id: `s${n++}`, type, ...Object.fromEntries(COMMANDS.get(type)!.fields.map((x) => [x.key, structuredClone(x.default)])), ...f })
const demo = await loadProject(nodeFS(demoDir)), demoFile = (f: string) => nodeFS(demoDir).read(f)
interface Game { p: Project; files: Map<string, Uint8Array> }
const fresh = (id: 'novel' | 'map' | 'both' | 'empty' = 'map'): Game => { const s = starter(id, 'Target'); return { p: s.project, files: s.files } }
const reader = (g: Game) => async (f: string) => { const b = g.files.get(f); if (!b) throw new Error(`no ${f}`); return b }
async function insert(g: Game, piece: GamePiece, read: (f: string) => Promise<Uint8Array>, objects: MapObject[] = [], choose?: (l: Link[]) => void) {
  const before = JSON.stringify([g.p, piece]), links = linksOf(piece, g.p, objects); choose?.(links); const r = await preparePiece(piece, g.p, links, objects, reader(g), read, [...g.files.keys()].map((f) => f.slice(7))); assert.equal(JSON.stringify([g.p, piece]), before, 'nothing changes before apply')
  for (const [f, b] of r.files) { assert.ok(!g.files.has(f), `${f} would be overwritten`); g.files.set(f, b) } r.apply(g.p); return { ...r, links } }
const check = async (g: Game) => compile(g.p, { readAsset: reader(g) }), counts = (p: Project) => [p.variables, p.characters, p.scenes, p.assets].map((l) => l.length)

test('a scene brings its variables, characters, pictures and translations, once', async () => {
  const g = fresh('novel'); g.p.languages = [{ id: 'sv', name: 'Svenska', texts: {} }]; const was = counts(g.p), piece = takePiece(demo, { kind: 'scene', id: 'mira_talk' }, 'Mira'); assert.deepEqual(piece.outside, []); assert.ok(piece.project.assets.length < demo.assets.length)
  const r = await insert(g, piece, demoFile); assert.equal(r.scene, 'mira_talk'); const s = g.p.scenes.find((x) => x.id === 'mira_talk')!, old = demo.scenes.find((x) => x.id === 'mira_talk')!; assert.equal(s.commands.length, old.commands.length); assert.notEqual(s.commands[0]!.id, old.commands[0]!.id)
  const mira = g.p.characters.find((c) => c.id === 'mira')!; assert.equal(mira.expressions.length, 3); for (const x of mira.expressions) assert.ok(g.files.has(g.p.assets.find((a) => a.id === x.asset)!.file)); assert.ok(g.p.variables.some((v) => v.id === 'trust'))
  const sv = g.p.languages[0]!.texts, first = old.commands.find((c) => c.type === 'say')!, now = s.commands.find((c) => c.type === 'say')!; assert.deepEqual(sv[now.id], demo.languages[0]!.texts[first.id]); const result = await check(g); assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error'), [])
  const then = counts(g.p), again = await insert(g, piece, demoFile); assert.equal(again.scene, 'mira_talk_2'); assert.equal(again.files.size, 0); assert.deepEqual(counts(g.p), [then[0], then[1], then[2]! + 1, then[3]], 'the second time only the scene is new'); assert.ok(was[3]! < then[3]!)
  g.p.languages = []; assert.ok((await insert(g, piece, demoFile)).notes.some((x) => x.includes('Svenska')))
})

test('the same id for something else is renamed everywhere; the author can choose what stands for it', async () => {
  const from = fresh(); from.p.scenes[0]!.commands = [cmd('choice', { options: [{ text: 'Pay {coins}', condition: { op: 'ge', args: [{ var: 'coins' }, 3] }, commands: [cmd('setVariable', { variable: 'coins', operation: 'subtract', value: { op: 'add', args: [{ var: 'coins' }, 1] } }), cmd('say', { speaker: 'sam', text: 'Left: {coins}{pause 10}, {color accent}good' })] }, { text: 'No', condition: null, commands: [] }] })]
  const piece = takePiece(from.p, { kind: 'commands', commands: from.p.scenes[0]!.commands }, 'Shop'), g = fresh('empty'); g.p.variables = [{ id: 'coins', name: 'Coins', kind: 'flag', initial: 0 }, { id: 'gold', name: 'Gold', kind: 'number', initial: 7 }]
  const a = await insert(g, piece, reader(from)); assert.equal(a.links.find((l) => l.kind === 'variable')!.use, null); assert.deepEqual(g.p.variables[2], { id: 'coins_2', name: 'Coins 2', kind: 'number', initial: 0 }); const t = JSON.stringify(a.commands); assert.ok(!/coins["}]/.test(t) && t.includes('{coins_2}{pause 10}, {color accent}') && t.includes('"var":"coins_2"') && t.includes('"variable":"coins_2"'), t)
  const b = await insert(g, piece, reader(from), [], (l) => { l.find((x) => x.kind === 'variable')!.use = 'gold' }); assert.ok(JSON.stringify(b.commands).includes('Pay {gold}')); assert.equal(g.p.variables.length, 3); g.p.scenes[0]!.commands = [...a.commands, ...b.commands]; assert.deepEqual((await check(g)).diagnostics, [])
})

test('a character that is there gets only the expressions it lacks; equal pictures are shared', async () => {
  const from = fresh('novel'), g = fresh('novel'), sam = g.p.characters.find((c) => c.id === 'sam')!; sam.expressions = sam.expressions.filter((x) => x.id === 'neutral'); g.p.assets = g.p.assets.filter((a) => a.id !== 'sam_smile' && a.id !== 'sam_worried'); g.p.scenes = g.p.scenes.slice(0, 1); g.p.scenes[0]!.commands = []; for (const f of ['sam_smile', 'sam_worried']) g.files.delete(`assets/${f}.png`)
  g.p.assets.find((a) => a.id === 'evening')!.id = 'sunset'; const r = await insert(g, takePiece(from.p, { kind: 'scene', id: 'ending_light' }, 'Light'), reader(from)); assert.deepEqual(sam.expressions.map((x) => x.id), ['neutral', 'smile']); assert.deepEqual([...r.files.keys()], ['assets/sam_smile.png']); assert.ok(r.notes.some((x) => x.includes('Sam gets Smile')))
  const hill = await insert(g, takePiece(from.p, { kind: 'scene', id: 'hill' }, 'Hill'), reader(from)); assert.equal(hill.files.size, 0); assert.ok(JSON.stringify(g.p.scenes.at(-1)).includes('"picture":"sunset"'))
  // Another picture under the same name does not replace the one that is there.
  const other = fresh('novel'); other.files.set('assets/evening.png', other.files.get('assets/room.png')!); const o = await insert(g, takePiece(other.p, { kind: 'scene', id: 'hill' }, 'Hill'), reader(other)); assert.deepEqual([...o.files.keys()], []); assert.ok(JSON.stringify(g.p.scenes.at(-1)).includes('"picture":"room"'))
  other.files.set('assets/evening.png', other.files.get('assets/robin_smile.png')!); const q = await insert(g, takePiece(other.p, { kind: 'scene', id: 'hill' }, 'Hill'), reader(other)); assert.deepEqual([...q.files.keys()], ['assets/evening_2.png'])
})

test('what a piece leads to but does not bring is named, matched by name, and otherwise an error', async () => {
  const piece = takePiece(demo, { kind: 'object', map: 'apartment', id: 'door' }, 'Door'); assert.deepEqual(piece.outside, [{ kind: 'map', id: 'hallway', name: 'Hallway' }])
  const g = fresh(), m = g.p.maps[1]!; const a = await insert(g, piece, demoFile, m.objects); assert.equal(a.object!.id, 'door'); m.objects.push(a.object!); const bad = (await check(g)).diagnostics.filter((d) => d.severity === 'error'); assert.equal(bad.length, 1); assert.match(bad[0]!.message, /hallway/)
  m.objects.pop(); const b = await insert(g, piece, demoFile, m.objects, (l) => { l[0]!.use = 'garden' }); m.objects.push(b.object!); assert.deepEqual((await check(g)).diagnostics.filter((d) => d.severity === 'error'), [])
  // A map with the same id but another name is somewhere else.
  g.p.maps.push({ ...structuredClone(m), id: 'hallway', name: 'Cellar' }); assert.equal(linksOf(piece, g.p, [])[0]!.use, null); const c = await insert(g, piece, demoFile, []); assert.ok(JSON.stringify(c.object).includes('"map":"hallway_2"'))
  const mira = takePiece(demo, { kind: 'object', map: 'hallway', id: 'mira' }, 'Mira'); assert.ok(mira.project.scenes.some((s) => s.id === 'mira_talk'), 'a called scene comes along'); assert.ok(mira.project.assets.some((x) => x.id === 'walk_mira'))
})

test('an inserted chest and shop work in the game, in mGBA too', async () => {
  const from = fresh(), chest = takePiece(from.p, { kind: 'object', map: 'garden', id: 'chest' }, 'Chest'), g = fresh('both'), m = g.p.maps[1]!; g.p.meta.title = null; g.p.scenes[0]!.commands = g.p.scenes[0]!.commands.filter((c) => c.type === 'changeMap')
  for (const [x, y] of [[9, 5], [5, 5]] as const) { const r = await insert(g, chest, reader(from), m.objects, (l) => { for (const k of l) if (k.id === 'chest_open') k.use = null }); r.object!.x = x; r.object!.y = y; r.object!.pages[0]!.solid = true; m.objects.push(r.object!) }
  assert.deepEqual(m.objects.slice(-2).map((o) => [o.id, o.name]), [['chest', 'Chest'], ['chest_2', 'Chest 2']]); assert.deepEqual(g.p.variables.map((v) => v.id).slice(-3), ['coins', 'chest_open', 'chest_open_2'], 'each chest has its own lid, the purse is shared')
  const r = await check(g); assert.deepEqual(r.diagnostics, []); const pl = await Player.start(g.p, r); pl.free(); pl.walk('R1'); pl.face('R'); pl.walk('A'); pl.free(); assert.equal(pl.get('coins'), 5); pl.walk('A'); pl.free(); pl.walk('L2'); pl.face('L'); pl.walk('A'); pl.free(); assert.deepEqual(['coins', 'chest_open', 'chest_open_2'].map((v) => pl.get(v)), [10, 1, 1]); pl.shot('both')
  const got = await replay(pl); assert.equal(pixelDiff(pl.shots[0]!, got[0]!, 1), 0); assert.deepEqual(got[0]!.vars.slice(0, g.p.variables.length), pl.shots[0]!.vars)
})

test('the library keeps templates and pieces, upgrades them, and removes them completely', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-library-')), lib = new Library(nodeFS(dir)), g = fresh()
  try {
    assert.deepEqual(await lib.list(), []); const t = await lib.addProject('My world', g.p, reader(g)); const piece = takePiece(demo, { kind: 'object', map: 'apartment', id: 'door' }, 'Door'); await lib.addPiece('A door', piece, demoFile); const two = await lib.addPiece('A door', piece, demoFile); assert.equal(two.id, 'a_door_2')
    assert.deepEqual((await lib.list()).map((x) => [x.name, x.kind]), [['A door', 'object'], ['A door', 'object'], ['My world', 'project']]); const back = await lib.piece(two); assert.deepEqual([back.kind, back.outside, back.project.maps[0]!.objects], ['object', piece.outside, piece.project.maps[0]!.objects])
    const p = await lib.project(t); assert.deepEqual([p.maps.length, p.scenes.length, p.assets], [g.p.maps.length, g.p.scenes.length, g.p.assets]); for (const a of p.assets) assert.deepEqual(new Uint8Array(await lib.read(t)(a.file)), new Uint8Array(g.files.get(a.file)!))
    const f = join(dir, 'a_door/project.json'), m = JSON.parse(await readFile(f, 'utf8')); m.version = PROJECT_VERSION - 1; await writeFile(f, JSON.stringify(m)); assert.equal((await lib.piece((await lib.list())[0]!)).project.meta.version, PROJECT_VERSION)
    g.files.delete('assets/tiles.png'); await assert.rejects(lib.addProject('Broken', g.p, reader(g)), /Tiles .*cannot be read/); assert.equal((await lib.list()).length, 3); await lib.remove(t); assert.equal((await lib.list()).length, 2)
    assert.deepEqual((await readdir(join(dir, 'my_world'), { recursive: true, withFileTypes: true })).filter((x) => x.isFile()), [])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
