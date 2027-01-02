/** Map commands in the editor: defaults in scenes and on maps, and the tile picker. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5317
const present = await access(CHROMIUM).then(() => true, () => false)

test('map commands in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const file = async (f: string) => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, 'tram', f), 'utf8')) }
    const add = (name: string) => p.locator('.palette').getByRole('button', { name, exact: true }).click()
    await p.click('button:text-is("tram")'); await p.locator('.side li', { hasText: 'Mira in the hallway' }).click()
    const count = (await file('scenes/mira_talk.json')).commands.length
    await add('Change tile'); const tiles = p.locator('.inspector').getByTestId('tiles'); await tiles.waitFor(); const b = (await tiles.boundingBox())!, side = b.width / await tiles.evaluate((c: HTMLCanvasElement) => c.width / 16)
    await tiles.click({ position: { x: side * 2.5, y: side * 0.5 } }); await p.screenshot({ path: join(repo, 'build/tile-command.png') })
    await add('Show or hide object'); await add('Camera follows'); const c = (await file('scenes/mira_talk.json')).commands; assert.equal(c.length, count + 3)
    const [tile, show, follow] = c.slice(-3); assert.deepEqual([tile.type, tile.tile, show.object, follow.object], ['changeTile', 2, 'player', 'player']); assert.ok(tile.map)
    await p.click('role=tab[name=/^Build/]'); await p.waitForTimeout(600); assert.equal(await p.locator('.note.error').count(), 0)
    // Playing a scene that returns to a map no longer stops with an error.
    await p.click('role=tab[name=/^Story/]'); await p.click('text=▶ Play scene'); await p.getByTestId('status').waitFor(); await p.waitForTimeout(500); assert.equal(await p.locator('.preview .note.error').count(), 0)
    await p.click('role=tab[name=/^Project Settings/]'); await p.getByLabel('Walks', { exact: true }).selectOption('free'); assert.equal((await file('project.json')).player.walking, 'free')
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
