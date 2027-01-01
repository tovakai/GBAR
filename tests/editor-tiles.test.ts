/** Animated tiles in the editor: picked from the image, moving at once, marked in the map editor, and in the game. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5329
const present = await access(CHROMIUM).then(() => true, () => false)

test('animated tiles in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, asset = async () => JSON.parse(await readFile(join(dir, 'tram/assets.json'), 'utf8')).find((a: { kind: string }) => a.kind === 'tileset'), before = (await asset()).animations?.length ?? 0
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Assets"]'); await p.click('text=Demo tiles'); const original = p.locator('figure', { hasText: 'Original' }).locator('canvas'), size = await original.evaluate((c: HTMLCanvasElement) => [c.width, c.height])
    const pick = async (bx: number, by: number) => { const b = (await original.boundingBox())!; await original.click({ position: { x: ((bx * 16 + 8) * b.width) / size[0]!, y: ((by * 16 + 8) * b.height) / size[1]! } }) }, name = `animation ${before + 1}`
    await p.click('text=+ Animation'); await pick(0, 0); await pick(1, 0); await pick(2, 0); await p.getByLabel(`Frames for each picture of ${name}`).fill('5'); await p.locator('.branch').last().locator('[title^="There and back"]').click(); await p.locator('.branch').last().locator('button:text-is("Done")').click(); await saved()
    assert.deepEqual((await asset()).animations.at(-1), { blocks: [0, 1, 2, 1], frames: 5, width: 1, height: 1 })
    const moving = p.getByTestId('moving'), look = () => moving.evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(0, 0, 16, 16).data].join()), views = new Set<string>(); for (let i = 0; i < 30; i++) { views.add(await look()); await p.waitForTimeout(35) } assert.equal(views.size, 3, 'three pictures'); await p.screenshot({ path: join(repo, 'build/tile-animation.png') })
    // A mistake is said here and in Build and Test; removing a picture, and everything.
    await p.getByLabel(`Width of ${name} in blocks`).fill('8'); await p.locator('.note.error', { hasText: 'reaches beyond the edge of the image' }).waitFor(); await p.locator('.tabs .flag.error').waitFor(); await p.getByLabel(`Width of ${name} in blocks`).fill('1'); await p.locator('.note.error').waitFor({ state: 'detached' })
    await p.getByLabel(`Remove picture 4 of ${name}`).click(); await saved(); assert.deepEqual((await asset()).animations.at(-1).blocks, [0, 1, 2])
    await p.click('role=tab[name="Maps"]'); const mark = () => p.getByTestId('tiles').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(16 + 10, 2, 1, 1).data, ...c.getContext('2d')!.getImageData(10, 2, 1, 1).data].join()); await p.getByTestId('tiles').click({ position: { x: 3 * 32 + 8, y: 8 } }); assert.match(await mark(), /248,200,96,255$/); assert.doesNotMatch(await mark(), /^248,200,96/); await p.screenshot({ path: join(repo, 'build/tile-marks.png') })
    await p.click('role=tab[name="Assets"]'); await p.click('text=Demo tiles'); await p.locator('[title="Remove this animation"]').last().click(); await saved(); assert.equal((await asset()).animations?.length ?? 0, before)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
