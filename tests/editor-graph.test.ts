/** Story graph and saving in the editor, on a copy of the demo. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium'
const present = await access(CHROMIUM).then(() => true, () => false)

test('story graph, START menu and saving in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')), port = 5313
  await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []
    p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) }); p.on('dialog', (d) => void d.accept())
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const file = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8')), saved = () => p.locator('.save.saved').waitFor()
    await p.click('button:text-is("tram")'); await p.click('.segment >> text=Graph')
    const node = (id: string) => p.locator(`.react-flow__node[data-id="${id}"]`)
    await node('scene/ending_tram').waitFor(); await p.locator('.react-flow__edge').first().waitFor({ state: 'attached' }); await p.waitForTimeout(300)
    assert.equal(await p.locator('.react-flow__node').count(), 10)
    await p.screenshot({ path: join(repo, 'build/graph.png') })
    // Moving a box stores its position; arranging forgets it again.
    const middle = async (id: string) => { const b = (await node(id).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const }
    const [x, y] = await middle('scene/ending_tram')
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x - 40, y + 30, { steps: 5 }); await p.mouse.up()
    await saved(); await p.waitForFunction(() => document.querySelector('.save')?.textContent === 'Saved'); assert.deepEqual(Object.keys(await file('story-graph.json')), ['scene/ending_tram'])
    await p.click('text=Arrange automatically'); await p.waitForTimeout(1000); assert.deepEqual(await file('story-graph.json'), {})
    // Dragging from one scene to another adds the command, and the arrow leads to it.
    const from = (await node('scene/check_fuses').locator('.react-flow__handle.source').boundingBox())!, to = (await node('scene/ending_tram').locator('.react-flow__handle.target').boundingBox())!
    await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await p.mouse.down(); await p.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 }); await p.mouse.up()
    await p.locator('.links button').click(); await p.locator('.cmd.sel', { hasText: 'Go to scene' }).waitFor()
    await p.waitForTimeout(1000); const added = (await file('scenes/check_fuses.json')).commands.at(-1); assert.deepEqual([added.type, added.scene], ['gotoScene', 'ending_tram'])
    await p.keyboard.press('Control+z')
    // A game saved in the preview is offered again after a restart, until it is erased.
    await p.click('role=tab[name=/^Variables/]'); assert.equal(await p.locator('tr', { hasText: 'been_here' }).getByLabel('Keep after restart').isChecked(), true)
    await p.click('role=tab[name=/^Story/]'); await p.click('.side li:has-text("START menu")'); await p.click('.segment >> text=Events'); await p.click('text=▶ Play scene')
    const live = p.locator('.live tr', { hasText: 'A saved game exists' }).locator('input'), screen = p.getByTestId('screen')
    await screen.waitFor(); await p.waitForTimeout(400); await screen.press('ArrowDown', { delay: 60 }); await screen.press('KeyZ', { delay: 60 }); await p.waitForTimeout(600)
    await p.click('button:text-is("▶ Play")'); await p.waitForFunction(() => [...document.querySelectorAll('.live tr')].some((r) => r.textContent!.includes('A saved game exists') && r.querySelector('input')!.value === '1'))
    await p.click('text=Erase saves'); await p.waitForTimeout(700); assert.equal(await live.inputValue(), '0')
    await p.click('role=tab[name=/^Project Settings/]'); await p.screenshot({ path: join(repo, 'build/settings.png') })
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
