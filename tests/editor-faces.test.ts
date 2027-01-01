/** Layers of expressions in the editor: eyes that blink, mouths that talk, placed with the mouse. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5330
const present = await access(CHROMIUM).then(() => true, () => false)

test('layers of expressions in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }
    const face = async (i: number) => JSON.parse(await readFile(join(dir, 'tram/characters/mira.json'), 'utf8')).expressions[i], view = p.getByTestId('face')
    const looks = async (x: number, y: number, n: number) => { const all = new Set<string>(); for (let i = 0; i < n; i++) { all.add(await view.evaluate((c: HTMLCanvasElement, [x, y]) => [...c.getContext('2d')!.getImageData(x!, y!, 14, 8).data].join(), [x, y])); await p.waitForTimeout(30) } return all.size }
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Characters"]'); await p.locator('nav.side').getByText('Mira').click()
    // This character has a face already: it blinks, and talks when asked to.
    await p.locator('.card').first().getByText('Layers (2)').click(); await view.waitFor(); assert.equal(await looks(34, 57, 20), 1); await p.getByLabel('Show talking').check(); assert.equal(await looks(34, 57, 40), 3); assert.ok(await looks(26, 41, 110) >= 2, 'blinks')
    if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT })
    // Dragging moves the mouth, pixel by pixel of the picture, as one step to undo.
    const b = (await view.boundingBox())!, z = b.width / 80; await p.mouse.move(b.x + 40 * z, b.y + 61 * z); await p.mouse.down(); await p.mouse.move(b.x + 43 * z, b.y + 63 * z, { steps: 4 }); await p.mouse.move(b.x + 45 * z, b.y + 65 * z, { steps: 4 }); await p.mouse.up()
    await saved(); assert.deepEqual([(await face(0)).layers[1].x, (await face(0)).layers[1].y], [39, 61]); assert.equal(await p.getByLabel('x of layer 2').inputValue(), '39')
    await p.keyboard.press('Control+z'); await saved(); assert.deepEqual([(await face(0)).layers[1].x, (await face(0)).layers[1].y], [34, 57])
    // A new layer, its pictures, its order; then for all expressions.
    await p.click('text=+ Layer that stays'); await p.getByLabel('Picture of layer 3').selectOption('ake_eyes_closed'); await p.getByLabel('x of layer 3').fill('12'); await p.click('[title="Put layer 3 behind the one before it"]')
    await p.click('text=+ Eyes that blink'); await p.getByLabel('Picture 1 layer 4 changes to').selectOption('ake_eyes_half'); await p.locator('fieldset').nth(3).getByText('+ Picture').click(); await p.getByLabel('Picture 2 layer 4 changes to').selectOption('ake_eyes_closed'); await saved()
    const now = (await face(0)).layers; assert.deepEqual(now.map((l: { moves: string }) => l.moves), ['blinks', 'no', 'talks', 'blinks']); assert.deepEqual(now[1], { asset: 'ake_eyes_closed', x: 12, y: 0, moves: 'no', others: [] }); assert.deepEqual(now[3].others, ['ake_eyes_half', 'ake_eyes_closed'])
    await p.click('text=Use these layers for all 2 other expressions too'); await saved(); assert.deepEqual((await face(2)).layers, now)
    for (let i = 0; i < 4; i++) await p.click('[title="Remove layer 1"]'); await saved(); assert.equal((await face(0)).layers, undefined); await p.locator('.card').first().getByText('Layers', { exact: true }).waitFor()
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
