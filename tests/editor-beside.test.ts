/** An event beside the story, made in the editor: the option, the shorter palette, and errors that lead to their place. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5324
const present = await access(CHROMIUM).then(() => true, () => false)

test('an event beside the story in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, read = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Maps"]'); await p.locator('.side >> text="Tram stop"').first().click()
    await p.click('.toolbar >> text=Objects'); await p.getByTestId('map').dblclick({ position: { x: 7 * 32 + 16, y: 5 * 32 + 16 } }); await p.locator('.pagetabs').waitFor()
    // Before: every command is offered. After: only what can run beside the story.
    const offered = () => p.locator('.pgroup button').allTextContents(); assert.ok((await offered()).includes('Dialogue'))
    const add = async (name: string) => { await p.fill('#palette-search', name); await p.locator('.pgroup button', { hasText: name }).first().click(); await p.fill('#palette-search', '') }
    await add('Narration'); await p.getByLabel('Runs when').selectOption({ label: 'All the time' })
    const less = await offered(); for (const no of ['Dialogue', 'Narration', 'Choice', 'Fade screen', 'Change map', 'Move camera', 'Save game']) assert.ok(!less.includes(no), no); for (const yes of ['Wait', 'Walk', 'Change tile', 'Play sound', 'Random branch']) assert.ok(less.includes(yes), yes)
    await p.locator('.hint', { hasText: 'starts over whenever it ends' }).waitFor()
    // The line that was there already is an error that leads to its place.
    await p.click('role=tab[name=/^Build/]'); await p.locator('.problems', { hasText: '“Narration” belongs to the story' }).waitFor(); await p.screenshot({ path: join(repo, 'build/beside-error.png') })
    await p.locator('.problems button', { hasText: '“Narration” belongs' }).first().click(); await p.locator('.pagetabs').waitFor()
    await p.locator('.eventlist .cmd').first().click(); await p.keyboard.press('Delete'); await add('Wait'); await p.screenshot({ path: join(repo, 'build/beside.png') }); await saved()
    const made = (await read('maps/street.json')).objects.at(-1).pages[0]; assert.equal(made.trigger, 'beside'); assert.deepEqual(made.commands.map((c: { type: string }) => c.type), ['wait'])
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
