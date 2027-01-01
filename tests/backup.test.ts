/** Backups: what is copied, what is stored once, what is thinned out, and that going back is exact and safe. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Backups, PROJECT_VERSION, bringBack, compareProjects, loadProject, outdated, rawFormat, rawView, readRaw, saveProject, type Backup, type ProjectFS } from '../packages/core/src/index.ts'
import { nodeFS } from '../packages/core/src/node.ts'
import { demoDir } from './harness.ts'

const HOUR = 3600_000, DAY = 24 * HOUR, START = Date.UTC(2027, 0, 4, 12)
async function copy<T>(fn: (dir: string, fs: ProjectFS, b: Backups, clock: { t: number }) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-backup-')), clock = { t: START }
  try { await cp(demoDir, dir, { recursive: true }); const fs = nodeFS(dir); await fn(dir, fs, new Backups(fs, () => clock.t), clock) } finally { await rm(dir, { recursive: true, force: true }) } }
const objects = (dir: string) => readdir(join(dir, '.reverie/backups/objects'))
/** Every file of the project, without the backups. */
async function all(dir: string) { const out = new Map<string, string>(); for (const f of await readdir(dir, { recursive: true, withFileTypes: true })) { const p = join(f.parentPath, f.name).slice(dir.length + 1); if (f.isFile() && !p.startsWith('.reverie') && !p.startsWith('build')) out.set(p, (await readFile(join(dir, p))).toString('base64')) } return out }
const make = async (fs: ProjectFS, b: Backups, reason: Backup['reason'] = 'work', note = '') => b.make(await readRaw(fs), reason, note)

test('a copy holds every file, stores each version once, and is not made twice', () => copy(async (dir, fs, b, clock) => {
  const before = await all(dir), first = (await make(fs, b, 'open'))!; assert.deepEqual(Object.keys(first.files).sort(), [...before.keys()].sort()); assert.equal(first.format, PROJECT_VERSION); assert.deepEqual(await all(dir), before, 'the project itself is untouched')
  const n = (await objects(dir)).length; assert.equal(await make(fs, b), null, 'nothing has changed'); const p = await loadProject(fs); p.scenes[0]!.name = 'Changed'; await saveProject(fs, p); clock.t += 60_000
  const second = (await make(fs, b))!; assert.equal((await objects(dir)).length, n + 1, 'one file more'); assert.deepEqual((await b.list()).map((x) => x.id), [second.id, first.id]); assert.ok(Backups.size([first, second]) < Backups.size([first]) * 1.5)
  assert.equal(await readFile(join(dir, '.reverie/.gitignore'), 'utf8'), '*\n'); assert.equal((await b.load(first)).scenes[0]!.name === 'Changed', false); assert.equal((await b.load(second)).scenes[0]!.name, 'Changed')
  assert.equal(await make(fs, b, 'own', 'Chapter one'), null); const named = (await b.list())[0]!; assert.deepEqual([named.keep, named.note], [true, 'Chapter one'], 'a copy that is there already gets the name')
}))

test('going back restores every byte, removes what was added, and can be undone', () => copy(async (dir, fs, b, clock) => {
  const before = await all(dir), first = (await make(fs, b))!, p = await loadProject(fs); p.scenes.push({ id: 'extra', name: 'Extra', commands: [] }); p.maps.pop(); p.meta.name = 'Else'; const snap = await saveProject(fs, await loadProject(fs)); await saveProject(fs, p, snap)
  await writeFile(join(dir, 'assets/tiles.png'), 'drawn over'); b.forget('assets/tiles.png'); const changed = await all(dir); clock.t += HOUR
  await b.restore(first); assert.deepEqual(await all(dir), before); const undo = (await b.list())[0]!; assert.equal(undo.reason, 'restore'); clock.t += 1000; await b.restore(undo); assert.deepEqual(await all(dir), changed)
}))

test('a damaged copy changes nothing; a damaged project can be brought back, its remains are kept', () => copy(async (dir, fs, b, clock) => {
  const before = await all(dir), good = (await make(fs, b))!; await writeFile(join(dir, 'scenes', (await readdir(join(dir, 'scenes')))[0]!), '{ broken'); await writeFile(join(dir, 'assets.json'), 'x'); clock.t += 1000
  await assert.rejects(loadProject(rawView(await readRaw(fs))), /assets\.json/); await b.restore(good); assert.deepEqual(await all(dir), before); const remains = (await b.list())[0]!; assert.equal(new TextDecoder().decode(await b.file(remains, 'assets.json')), 'x'); assert.ok(remains.files['assets/tiles.png'], 'without a readable list, all of assets/ is kept')
  const [hash] = good.files['variables.json']!, p = await loadProject(fs); p.meta.name = 'Now'; await saveProject(fs, p); const now = await all(dir), file = join(dir, '.reverie/backups/objects', hash), data = await readFile(file)
  await writeFile(file, 'bad'); await assert.rejects(b.restore(good), /damaged: variables\.json has changed/); await rm(file); await assert.rejects(b.restore(good), /damaged: variables\.json is missing/); assert.deepEqual(await all(dir), now, 'nothing was written')
  await writeFile(file, data); const list = join(dir, `.reverie/backups/${good.id}.json`), evil = JSON.parse(await readFile(list, 'utf8')); evil.files['../outside'] = evil.files['variables.json']; await assert.rejects(b.restore(evil), /unexpected file/)
  await writeFile(list, '{'); const count = (await objects(dir)).length; await b.remove([remains.id]); assert.equal((await objects(dir)).length, count, 'no file is cleared away while a list cannot be read')
}))

test('removing a copy clears away only what no other copy needs', () => copy(async (dir, fs, b, clock) => {
  const first = (await make(fs, b))!, n = (await objects(dir)).length, p = await loadProject(fs); p.scenes[0]!.name = 'Second'; await saveProject(fs, p); clock.t += 1000; const second = (await make(fs, b))!
  await b.remove([first.id]); assert.equal((await objects(dir)).length, n); assert.equal((await b.load(second)).scenes[0]!.name, 'Second'); await b.remove([second.id]); assert.equal((await objects(dir)).length, 0)
  assert.ok(await make(fs, b), 'and the files come back when they are needed again'); assert.ok((await objects(dir)).length >= n - 1)
}))

test('thinning: two hours complete, then by hour, day and week; kept ones and the newest always', () => {
  const at = (age: number, more: Partial<Backup> = {}): Backup => ({ id: `${age}`, time: START - age, reason: 'work', note: '', keep: false, format: 1, files: {}, ...more }), M = 60_000
  const gone = (l: Backup[]) => outdated(l, START).map((b) => Number(b.id)); assert.deepEqual(gone([at(0), at(10 * M), at(20 * M), at(119 * M)]), [])
  assert.deepEqual(gone([at(0), at(5 * HOUR + 10 * M), at(5 * HOUR + 20 * M), at(5 * HOUR + 30 * M, { keep: true })]), [5 * HOUR + 20 * M]); assert.deepEqual(gone([at(0), at(10 * DAY + HOUR), at(10 * DAY + 2 * HOUR), at(10 * DAY + 3 * HOUR, { reason: 'restore' })]), [10 * DAY + 2 * HOUR])
  const year = Array.from({ length: 365 * 8 }, (_, i) => at(i * 3 * HOUR)), left = year.length - outdated(year, START).length; assert.ok(left > 90 && left < 130, `${left} of ${year.length}`)
  let l: Backup[] = []; for (let t = 0; t < 200 * DAY; t += HOUR) { l.push({ ...at(0), id: `${t}`, time: START + t }); const o = new Set(outdated(l, START + t)); l = l.filter((b) => !o.has(b)) } assert.ok(l.length > 60 && l.length < 140, `${l.length} after 200 days`); assert.ok(l.some((b) => b.time < START + 14 * DAY), 'the early weeks are still there')
})

test('an older format is copied as it was, before the upgrade', () => copy(async (dir, fs, b) => {
  const m = JSON.parse(await readFile(join(dir, 'project.json'), 'utf8')); m.version = PROJECT_VERSION - 1; await writeFile(join(dir, 'project.json'), JSON.stringify(m)); const raw = await readRaw(fs); assert.equal(rawFormat(raw), PROJECT_VERSION - 1)
  const c = (await b.make(raw, 'upgrade'))!; await saveProject(fs, await loadProject(fs)); assert.equal(rawFormat(await readRaw(fs)), PROJECT_VERSION); assert.ok(c.keep); assert.equal(JSON.parse(new TextDecoder().decode(await b.file(c, 'project.json'))).version, PROJECT_VERSION - 1); assert.equal((await b.load(c)).meta.version, PROJECT_VERSION)
}))

test('differences are named; one scene comes back with its translations and leaves the rest alone', async () => {
  const old = await loadProject(nodeFS(demoDir)), now = structuredClone(old), s = old.scenes[0]!, other = now.scenes[1]!; assert.deepEqual(compareProjects(old, now), [])
  now.scenes.shift(); other.name = 'Renamed'; now.scenes.push({ id: 'zz', name: 'New one', commands: [] }); now.variables[0]!.initial = 5; now.meta.romTitle = 'X'; const text = Object.keys(old.languages[0]!.texts).find((k) => JSON.stringify(s).includes(`"${k}"`))!; delete now.languages[0]!.texts[text]
  const kinds = compareProjects(old, now, new Set([old.assets[0]!.file])).map((c) => `${c.kind} ${c.id} ${c.how}`); for (const k of [`scene ${s.id} gone`, `scene ${other.id} changed`, 'scene zz new', `variable ${old.variables[0]!.id} changed`, `asset ${old.assets[0]!.id} changed`, 'language sv changed', 'settings  changed']) assert.ok(kinds.includes(k), `${k} in ${kinds}`); assert.equal(kinds.length, 7)
  bringBack(now, old, 'scene', s.id); assert.deepEqual(now.scenes[0], s); assert.deepEqual(now.languages[0]!.texts[text], old.languages[0]!.texts[text]); assert.equal(now.scenes[1]!.name, 'Renamed'); assert.ok(now.scenes.some((x) => x.id === 'zz')); bringBack(now, old, 'scene', other.id); assert.deepEqual(now.scenes[1], old.scenes[1]); assert.equal(now.scenes.length, old.scenes.length + 1)
  assert.throws(() => bringBack(now, old, 'map', 'nowhere'), /no map/)
})
