/** Languages tab: adding one, translating, spreadsheet exchange, and the preview in another language. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5320
const present = await access(CHROMIUM).then(() => true, () => false)

test('languages in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, file = async (f: string) => JSON.parse(await readFile(join(dir, 'tram/languages', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Languages"]')
    // The demo's Swedish: a changed original is found, and can be confirmed.
    await p.getByLabel('Search texts').fill('Practical'); const sv = p.getByLabel('Svenska: Practical. As always.'); assert.equal(await sv.inputValue(), 'Praktisk. Som alltid.'); await p.waitForFunction(() => document.querySelectorAll('.texts tbody tr').length === 1) // the list follows the search a moment later
    await p.locator('.texts .link').first().click(); await p.locator('.cmd.sel', { hasText: 'Practical' }).waitFor(); await p.locator('.inspector textarea').fill('Practical. As ever.')
    await p.click('role=tab[name="Languages"]'); await p.getByLabel('Search texts').fill(''); await p.getByLabel('Show', { exact: true }).selectOption('old'); await p.getByText('Was translated from').waitFor(); await p.click('text=It still fits'); await p.getByText('Was translated from').waitFor({ state: 'detached' })
    // A new language, written here.
    await p.getByLabel('New language').fill('Deutsch'); await p.click('text=+ Add language'); await p.getByLabel('Show', { exact: true }).selectOption('missing'); await p.getByLabel('Search texts').fill('still awake')
    const de = p.getByLabel("Deutsch: You're still awake?"); await de.click(); await de.pressSequentially('Du bist noch wach?'); assert.equal(await de.inputValue(), 'Du bist noch wach?', 'the row stays while it is being written')
    await saved(); assert.deepEqual(Object.values((await file('deutsch.json')).texts), [{ source: "You're still awake?", text: 'Du bist noch wach?' }])
    // Out to a spreadsheet and back in, changed by another program.
    await p.click('text=Export spreadsheet'); await p.locator('[role=status]', { hasText: 'Wrote texts.csv' }).waitFor(); const csv = await readFile(join(dir, 'tram/texts.csv'), 'utf8'); assert.match(csv, /You're still awake\?,Du bist noch wach\?,Är du vaken än\?/)
    await writeFile(join(dir, 'back.csv'), csv.replace('Mind the step.,,', 'Mind the step.,Vorsicht Stufe.,').replace('Board the tram,,', 'Board the tram,Einsteigen {nope},'))
    await p.setInputFiles('input[type=file]', join(dir, 'back.csv')); await p.locator('[role=status]', { hasText: '2 translations changed' }).waitFor(); await saved(); assert.equal(Object.keys((await file('deutsch.json')).texts).length, 3)
    await p.click('button[title^=Undo]'); await saved(); assert.equal(Object.keys((await file('deutsch.json')).texts).length, 1, 'one undo step'); await p.click('button[title^=Redo]')
    await p.getByLabel('Search texts').fill(''); await p.getByLabel('Show', { exact: true }).selectOption('problem'); await p.locator('.texts .note.error', { hasText: 'nope' }).waitFor(); await p.click('role=tab[name=/^Build/]'); await p.locator('.problems button', { hasText: 'nope' }).click(); await p.getByLabel('Deutsch: Board the tram').fill('Einsteigen')
    await p.getByLabel('Show', { exact: true }).selectOption('all'); await p.click('button:text-is("Svenska")'); await p.mouse.move(500, 600); await p.mouse.wheel(0, 20000); await p.waitForTimeout(400); const end = (await p.locator('.texts tbody tr').last().boundingBox())!; assert.ok(end.y + end.height <= 951, 'the wheel reaches the last text'); await p.mouse.wheel(0, -20000); await p.waitForTimeout(300); await p.screenshot({ path: join(repo, 'build/languages.png') })
    // The preview in Swedish differs from the one in English.
    const screen = p.getByTestId('screen'), look = async () => { await p.waitForTimeout(1500); return screen.evaluate((c: HTMLCanvasElement) => c.toDataURL()) }
    await p.click('text=▶ Play in Svenska'); await screen.waitFor(); const swedish = await look(); await p.screenshot({ path: join(repo, 'build/languages-play.png') }); await p.getByLabel('Language of the preview').selectOption('-'); assert.notEqual(await look(), swedish)
    await p.click('button:text-is("Deutsch")'); await p.click('text=Delete language'); await saved(); await assert.rejects(file('deutsch.json')); assert.equal(await p.getByLabel('Name of the language').inputValue(), 'Svenska')
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
