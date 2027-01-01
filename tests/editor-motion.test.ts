/** Cycling colours in the editor: picking them from the picture, the moving preview, and what the warnings say. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5323
const present = await access(CHROMIUM).then(() => true, () => false)

test('effects in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, read = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Assets"]'); await p.click('text=Apartment at night')
    const asset = async () => (await read('assets.json')).find((a: { id: string }) => a.id === 'apartment_night'), picture = p.locator('figure', { hasText: 'Original' }).locator('canvas')
    // Three different colours, picked with the mouse; a colour that is there already is not taken twice.
    await p.click('text=+ Cycle'); for (const [x, y] of [[190, 38], [45, 60], [60, 130], [190, 38]] as const) { const b = (await picture.boundingBox())!; await picture.click({ position: { x: ((x + 0.5) * b.width) / 240, y: ((y + 0.5) * b.height) / 160 } }) }
    await p.getByLabel('Frames between steps of cycle 1').fill('5'); await p.click('button:text-is("Done")'); await saved()
    const a = await asset(); assert.equal(a.cycles.length, 1); assert.equal(a.cycles[0].colors.length, 3); assert.equal(a.cycles[0].colors[0], '#f0ecd8'); assert.equal(a.cycles[0].frames, 5)
    const moving = p.getByTestId('moving'), look = () => moving.evaluate((c: HTMLCanvasElement) => c.toDataURL()), views = new Set<string>(); for (let i = 0; i < 24; i++) { views.add(await look()); await p.waitForTimeout(40) } assert.equal(views.size, 3, 'three colours, three views'); await p.screenshot({ path: join(repo, 'build/cycles.png') })
    await p.locator('.swatches button').nth(1).click(); await p.click('[title="Remove this cycle"]'); await moving.waitFor({ state: 'detached' }); await saved(); assert.equal((await asset()).cycles, undefined, 'no traces')
    // Commands: added from the palette, with the warning where the two meet.
    await p.click('role=tab[name=/^Story/]'); await p.locator('.side >> text="Fuse puzzle"').first().click(); await p.click('.segment >> text=Events')
    const add = async (name: string) => { await p.fill('#palette-search', name); await p.locator('.pgroup button', { hasText: name }).first().click() }
    await add('Distortion'); await p.locator('.inspector .hint', { hasText: 'Characters and text stay straight' }).waitFor(); await p.getByLabel('Strength (pixels)').fill('7'); await add('Shake'); await p.locator('.inspector .note.warning', { hasText: 'Waves of 7 and shaking of 2 pixels' }).waitFor()
    await p.screenshot({ path: join(repo, 'build/motion.png') }); await saved(); const scene = (await read('scenes/check_fuses.json')).commands; assert.deepEqual([scene.at(-2).type, scene.at(-1).type, scene.at(-1).target], ['waves', 'shake', 'picture'])
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
