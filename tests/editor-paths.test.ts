/** Drawing the path of a figure on the map. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5334
const present = await access(CHROMIUM).then(() => true, () => false)

test('paths of figures in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const file = async (f: string) => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, 'tram', f), 'utf8')) }
    await p.click('button:text-is("tram")'); await p.click('role=tab[name=/^Maps/]'); await p.locator('.side li', { hasText: 'Hallway' }).click(); await p.click('button:text-is("Objects")')
    const map = p.getByTestId('map'), at = (x: number, y: number) => ({ position: { x: x * 32 + 16, y: y * 32 + 16 } }), hall = JSON.parse(await readFile(join(dir, 'tram/maps/hallway.json'), 'utf8')), mira = hall.objects.find((o: any) => o.pages.some((g: any) => g.sheet === 'walk_mira')), state = async () => (await file('maps/hallway.json')).objects.find((o: any) => o.id === mira.id)
    const free = (x: number, y: number) => hall.collision[y]?.[x] === 0 && !hall.objects.some((o: any) => x >= o.x && x < o.x + o.width && y >= o.y && y < o.y + o.height), X = mira.x, Y = mira.y, row = [Y - 1, Y + 1].find((y) => [1, 2, 3].every((k) => free(X - k, y)) && free(X, y))!
    assert.ok(row !== undefined, 'the test needs room beside the figure'); await map.click(at(X, Y)); const which = await p.locator('.pagetabs .on').textContent(), i = Number(which) - 1
    // Choosing the movement starts the drawing; clicks add points, and the way bends where it has to.
    await p.locator('.row, label', { hasText: 'Movement' }).locator('select').last().selectOption('path'); await p.getByTestId('path').waitFor(); await map.click(at(X, row)); await map.click(at(X - 3, row)); await p.click('button:text-is("Done")')
    let o = await state(), d = row - Y; assert.equal(o.pages[i].movement, 'path'); assert.deepEqual(o.pages[i].path, { mode: 'circle', points: [{ x: 0, y: 0 }, { x: 0, y: d }, { x: -3, y: d }] })
    await p.getByLabel('At the end').selectOption('back'); await p.getByLabel('Wait at point 2').fill('45'); await p.getByLabel('Wait at point 2').blur(); await p.getByLabel('Look at point 3').selectOption('up'); await p.screenshot({ path: join(repo, 'build/path.png') })
    o = await state(); assert.deepEqual(o.pages[i].path, { mode: 'back', points: [{ x: 0, y: 0 }, { x: 0, y: d, wait: 45 }, { x: -3, y: d, face: 'up' }] })
    // A point can be dragged, a click elsewhere no longer adds one, and the figure takes its path along.
    await map.dragTo(map, { sourcePosition: at(X - 3, row).position, targetPosition: at(X - 2, row).position }); o = await state(); assert.deepEqual(o.pages[i].path.points[2], { x: -2, y: d, face: 'up' })
    await map.dragTo(map, { sourcePosition: at(X, Y).position, targetPosition: at(X - 1, Y).position }); o = await state(); assert.equal(o.x, X - 1); assert.equal(o.pages[i].path.points.length, 3)
    await p.click('button[title="Remove point 2"]'); await p.keyboard.press('Control+z'); await p.waitForTimeout(100); o = await state(); assert.equal(o.pages[i].path.points.length, 3, 'undone')
    await p.click('button:text-is("Start over")'); o = await state(); assert.deepEqual(o.pages[i].path.points, [{ x: 0, y: 0 }]); await p.click('role=tab[name=/^Maps/]')
    await p.locator('.side li', { hasText: 'Tram stop' }).click(); await p.click('button:text-is("Objects")'); await map.click(at(21, 6)); await p.getByTestId('path').waitFor(); await p.screenshot({ path: join(repo, 'build/cat-path.png') })
    await p.click('role=tab[name=/^Build/]'); await p.waitForTimeout(600); assert.equal(await p.locator('.note.error').count(), 0); assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
