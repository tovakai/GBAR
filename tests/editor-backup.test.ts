/** Backups in the editor: made by themselves and by hand, compared, brought back in part and whole, and after damage. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5326
const present = await access(CHROMIUM).then(() => true, () => false)

test('backups in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }
    const dirOf = join(dir, 'tram'), lists = async () => (await readdir(join(dirOf, '.reverie/backups'))).filter((f) => f.endsWith('.json')), until = async (ok: () => Promise<boolean>) => { for (let i = 0; !(await ok().catch(() => false)); i++) { assert.ok(i < 80, 'gave up waiting'); await p.waitForTimeout(100) } }
    await p.evaluate(() => localStorage.setItem('reverie.backupMinutes', '0.001')) // at every save
    const original = await readFile(join(dirOf, 'scenes/opening.json'), 'utf8'), map = await readFile(join(dirOf, 'maps/street.json'), 'utf8')
    await p.click('button:text-is("tram")'); await until(async () => (await lists()).length === 1)
    // Delete a scene; the change is copied while working, without being asked.
    await p.locator('.side >> text="Opening"').first().click(); await p.click('[title="Delete Opening"]'); await saved(); await until(async () => (await lists()).length === 2); await assert.rejects(readFile(join(dirOf, 'scenes/opening.json')))
    await p.click('role=tab[name="Project Settings"]'); const items = p.locator('.backups > li'); await until(async () => await items.count() === 2)
    await p.getByLabel('Name of the backup').fill('without the opening'); await p.click('text=Back up now'); await items.filter({ hasText: 'without the opening' }).waitFor()
    // One scene comes back, and Ctrl+Z takes it away again.
    await items.last().locator('button').first().click(); const row = p.locator('.details tr', { hasText: 'Scene Opening' }); await row.locator('text=no longer in the project').waitFor(); await p.screenshot({ path: join(repo, 'build/backups.png') })
    await row.locator('text=Bring back').click(); await p.locator('.toast', { hasText: 'Opening is back' }).waitFor(); await saved(); assert.equal(await readFile(join(dirOf, 'scenes/opening.json'), 'utf8'), original); await p.locator('.details', { hasText: 'Nothing has changed since' }).waitFor()
    await p.click('[title="Undo (Ctrl+Z)"]'); await saved(); await assert.rejects(readFile(join(dirOf, 'scenes/opening.json'))); await row.waitFor()
    // The whole project, with a copy of how it was before.
    await p.click('text=Restore everything'); await p.locator('.toast', { hasText: 'The project is as it was' }).waitFor(); assert.equal(await readFile(join(dirOf, 'scenes/opening.json'), 'utf8'), original)
    // Something else has damaged the project: it cannot be opened, but a backup can.
    await p.click('.brand'); await writeFile(join(dirOf, 'maps/street.json'), '{ "id": '); await p.click('button:text-is("tram")'); await p.locator('.rescue', { hasText: 'maps/street.json' }).waitFor(); await p.screenshot({ path: join(repo, 'build/rescue.png') })
    await p.locator('.rescue li button').last().click(); await p.locator('.tabs').waitFor(); assert.equal(await readFile(join(dirOf, 'maps/street.json'), 'utf8'), map); await p.click('role=tab[name="Project Settings"]')
    const n = (await lists()).length; await until(async () => await items.count() === n); await items.last().locator('button').first().click(); await p.click('.details >> text=Delete'); await until(async () => await items.count() === n - 1 && (await lists()).length === n - 1)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
