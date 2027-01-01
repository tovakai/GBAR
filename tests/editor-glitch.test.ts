/** Flickering, blackout, glitches and broken off lines in the editor: fields, warnings and what is left unsaid. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5325
const present = await access(CHROMIUM).then(() => true, () => false)

test('flickering, glitches and interrupted lines in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, read = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.locator('.side >> text="Fuse puzzle"').first().click(); await p.click('.segment >> text=Events')
    const add = async (name: string) => { await p.fill('#palette-search', name); await p.locator('.pgroup button', { hasText: name }).first().click() }, note = (t: string) => p.locator('.inspector .note.warning', { hasText: t }), inspect = p.locator('.inspector')
    // Fast flashing is warned about, and the warning goes away again.
    await add('Flickering light'); await inspect.locator('.hint', { hasText: 'Text stays as it is' }).waitFor(); await p.getByLabel('Pace').selectOption('fast'); await note('seizures').waitFor(); await p.getByLabel('Pace').selectOption('slow'); await note('seizures').waitFor({ state: 'detached' }); await p.getByLabel('Darkness (%)').fill('80')
    await add('Glitch'); await p.getByLabel('Glitch').selectOption('torn lines'); await p.getByLabel('Strength').selectOption('heavy'); await p.screenshot({ path: join(repo, 'build/glitch.png') })
    await add('Flickering character'); await p.getByLabel('Flickers').selectOption('between expressions'); await p.getByLabel('Other expression').waitFor()
    await add('Blackout'); await p.getByLabel('Wait until it is back').waitFor({ state: 'detached' }); await p.getByLabel('For (frames, 0 = until it comes back)').fill('40'); await p.getByLabel('Wait until it is back').waitFor()
    await add('Slide apart')
    await add('Narration'); await inspect.locator('textarea').fill('I did not mean {cut}it like that.'); await inspect.locator('.hint', { hasText: '“it like that.”' }).waitFor(); assert.equal(await inspect.locator('.pages pre').first().textContent(), 'I did not mean '); await p.screenshot({ path: join(repo, 'build/glitch-cut.png') })
    await saved(); const made = (await read('scenes/check_fuses.json')).commands.slice(-6); assert.deepEqual(made.map((c: { type: string }) => c.type), ['flicker', 'glitch', 'characterFlicker', 'blackout', 'slide', 'narration']); assert.deepEqual([made[0].pace, made[0].strength, made[1].kind, made[3].frames], ['slow', 80, 'torn lines', 40])
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
