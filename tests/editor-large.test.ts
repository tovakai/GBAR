/** A long scene in the editor: only what is near is drawn, and compiling runs beside it with the same result. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { buildRom, compile, loadProject, saveProject, type Command } from '../packages/core/src/index.ts'
import { nodeFS, runtimeBin } from '../packages/core/src/node.ts'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5331
const present = await access(CHROMIUM).then(() => true, () => false)
const line = (i: number): Command => ({ id: `n${i}`, type: 'narration', text: `Line number ${i}.`, append: false, noWait: false }) as Command
/** Every 30th command is a choice; its first answer leads to a long list as well once. */
const lines = (n: number): Command[] => Array.from({ length: n }, (_, i) => (i % 30 !== 29 ? line(i) : { id: `n${i}`, type: 'choice', timeout: 0, timeoutOption: 0, options: [{ text: 'Yes', condition: null, commands: i === 299 ? Array.from({ length: 200 }, (_, k) => line(10000 + k)) : [line(20000 + i)] }, { text: 'No', condition: null, commands: [] }] } as unknown as Command))

test('a long scene in the editor', { skip: present ? false : 'Chromium not installed', timeout: 90000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')), at = join(dir, 'tram'); await cp(demoDir, at, { recursive: true })
  const start = await loadProject(nodeFS(at)); start.scenes.push({ id: 'zz_long', name: 'The long one', commands: lines(900) }); start.scenes.find((s) => s.id === start.meta.startScene)!.commands.unshift({ id: 'there', type: 'callScene', scene: 'zz_long' } as Command); await saveProject(nodeFS(at), start)
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, drawn = () => p.locator('.eventlist .cmd').count(), row = (i: number) => p.locator(`.cmd[data-id="n${i}"]`)
    const inView = async (i: number) => { const b = await row(i).boundingBox(), l = (await p.locator('.eventlist').boundingBox())!; assert.ok(b && b.y >= l.y - 1 && b.y + b.height <= l.y + l.height + 1, `line ${i} at ${b?.y}`) }
    const scroll = async (y: number) => { await p.locator('.eventlist').evaluate((e, y) => { e.scrollTop = y }, y); await p.waitForTimeout(150) }
    await p.click('button:text-is("tram")'); await p.locator('.side >> text="The long one"').click(); await row(0).waitFor(); await p.waitForTimeout(300); assert.ok(await drawn() < 250, `${await drawn()} drawn`)
    // The places kept for what is not drawn fit: the list does not change its height when all of it has been seen.
    const tall = () => p.locator('.eventlist').evaluate((e) => e.scrollHeight), before = await tall()
    for (let y = 0; y < before; y += 700) await scroll(y)
    const after = await tall(); assert.ok(Math.abs(after - before) < before * 0.01, `${before} became ${after}`); await scroll(1e6); await row(898).waitFor(); await inView(898); assert.equal(await row(0).count(), 0); assert.ok(await drawn() < 400)
    // Arrow keys go on across parts that are not drawn, in and out of answers.
    await row(898).click(); for (let i = 0; i < 66; i++) await p.keyboard.press('ArrowUp'); await p.waitForTimeout(200); assert.equal(await p.locator('.cmd.sel').getAttribute('data-id'), 'n834'); await inView(834)
    // Moving, writing and undoing far down; then the game built here is the one built from the saved files.
    await p.keyboard.press('Alt+ArrowUp'); await p.locator('.inspector textarea').fill('Written far down.'); await saved()
    const scene = async () => JSON.parse(await readFile(join(at, 'scenes/zz_long.json'), 'utf8')).commands as Command[]; let now = await scene(); assert.deepEqual([now[833]!.id, now[833]!.text, now[834]!.id], ['n834', 'Written far down.', 'n833'])
    await scroll(0); await row(2).click(); await p.keyboard.press('Delete'); await row(4).click(); await p.keyboard.press('Control+d'); await row(5).click(); await p.keyboard.press('Delete'); await p.keyboard.press('Control+z'); await saved(); now = await scene(); assert.equal(now.length, 900); assert.equal(now[4]!.text, 'Line number 4.')
    await p.click('role=tab[name=/^Build/]'); await p.locator('main button:has-text("Build")').first().click(); await p.locator('.toast', { hasText: 'Built build/game.gba' }).waitFor()
    const q = await loadProject(nodeFS(at)), own = await compile(q, { readAsset: (f) => nodeFS(at).read(f) }); assert.ok(Buffer.from(buildRom(await runtimeBin(), own.pack!, q.meta.romTitle, q.meta.gameCode)).equals(await readFile(join(at, 'build/game.gba'))), 'the same game'); assert.equal(p.workers().length, 1)
    // A picture changed by another program is read again there too.
    await cp(join(at, 'assets/mira_smile.png'), join(at, 'assets/ake_neutral.png')); await p.click('role=tab[name="Assets"]'); await p.locator('.side li', { hasText: 'ake neutral' }).click(); await p.click('text=Read again'); await p.locator('.toast', { hasText: 'Read again' }).waitFor()
    await p.click('role=tab[name=/^Build/]'); await p.locator('main button:has-text("Build")').first().click(); await p.locator('.toast', { hasText: 'Built build/game.gba' }).waitFor()
    const changed = await compile(q, { readAsset: (f) => nodeFS(at).read(f) }); assert.ok(!Buffer.from(changed.pack!).equals(Buffer.from(own.pack!))); assert.ok(Buffer.from(buildRom(await runtimeBin(), changed.pack!, q.meta.romTitle, q.meta.gameCode)).equals(await readFile(join(at, 'build/game.gba'))), 'with the new picture')
    // A problem far down is reported and leads there; so does a text in Languages, with only some rows around it.
    await p.click('role=tab[name="Story"]'); await p.waitForTimeout(200); await scroll(1e6); await row(895).click(); await p.locator('.inspector textarea').fill('What is {nothing}?'); await p.locator('.tabs .flag.error').waitFor(); await scroll(0); await p.locator('.cmd').first().click()
    await p.click('role=tab[name=/^Build/]'); await p.locator('main button', { hasText: 'nothing' }).first().click(); await p.locator('.cmd.sel[data-id="n895"]').waitFor(); await p.waitForTimeout(150); await inView(895)
    await p.click('role=tab[name="Languages"]'); await p.locator('tr.sel', { hasText: 'What is {nothing}?' }).waitFor(); const rows = await p.locator('.texts tbody tr').count(); assert.ok(rows < 400, `${rows} rows`); await p.click('text=/^Show earlier/'); assert.ok(await p.locator('.texts tbody tr').count() > rows)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
