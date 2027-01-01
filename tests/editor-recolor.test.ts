/** Replacing colours in the editor: choosing, undoing, copies, and the same colours in every view. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5332
const present = await access(CHROMIUM).then(() => true, () => false)

test('colours in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, read = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Assets"]'); await p.click('text=Apartment at night')
    const list = async () => await read('assets.json') as { id: string; file: string; recolor?: { from: string; to: string }[] }[], asset = async (id: string) => (await list()).find((a) => a.id === id)!
    const view = p.locator('figure', { hasText: 'On the GBA' }).locator('canvas'), pixel = (x: number, y: number, c = view) => c.evaluate((e: HTMLCanvasElement, [x, y]) => '#' + [...e.getContext('2d')!.getImageData(x!, y!, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join(''), [x, y])
    const click = async (x: number, y: number) => { const b = (await view.boundingBox())!, w = await view.evaluate((e: HTMLCanvasElement) => e.width); await view.click({ position: { x: ((x + 0.5) * b.width) / w, y: ((y + 0.5) * b.width) / w } }) }, number = p.getByLabel('New colour as a number'), colour = p.getByLabel('New colour', { exact: true })
    // Picked in the picture, replaced, and rounded to what the GBA can show.
    const first = await pixel(190, 38), other = await pixel(5, 5); assert.notEqual(first, other); await click(190, 38); assert.equal(await number.inputValue(), first); await number.fill('#ff2010'); assert.equal(await pixel(190, 38), '#ff2110'); assert.equal(await pixel(5, 5), other)
    await saved(); assert.deepEqual((await asset('apartment_night')).recolor, [{ from: first, to: '#ff2110' }]); await p.screenshot({ path: join(repo, 'build/colors.png') })
    // The thumbnail on the left of the same colour; undone and done again; back to the file's colours leaves nothing behind.
    await colour.fill('#00ff00'); assert.equal(await pixel(190, 38), '#00ff00'); await p.click('button[title^=Undo]'); assert.notEqual(await pixel(190, 38), '#00ff00'); await p.click('button[title^=Redo]'); assert.equal(await pixel(190, 38), '#00ff00')
    await p.click('button:text-is("As before")'); assert.equal(await pixel(190, 38), first); await saved(); assert.equal('recolor' in await asset('apartment_night'), false)
    // A change whose colour goes away is pointed out and can be removed.
    await number.fill('#ff2010'); await p.getByLabel('Colours (2–239)').or(p.locator('label', { hasText: 'Colours (2–239)' }).locator('input')).first().fill('2'); await p.locator('[data-testid=colors] .note.warning', { hasText: 'no longer in the picture' }).locator('button').click(); await saved(); assert.equal('recolor' in await asset('apartment_night'), false)
    // A copy of a tileset: same file, own colours; the map that uses it is drawn with them.
    const map = await read('maps/street.json'), names = new Map((await list()).map((a) => [a.id, (a as unknown as { name: string }).name])); await p.locator('.side li').filter({ hasText: names.get(map.tileset)! }).first().click(); await view.waitFor(); await click(3, 3); await number.fill('#ff00ff'); await saved(); const changed = (await asset(map.tileset)).recolor!; assert.equal(changed.length, 1); assert.equal(changed[0]!.to, '#ff00ff')
    await p.click('button:text-is("Make a copy")'); await p.locator('.side li.sel', { hasText: '(copy)' }).waitFor(); await p.click('button:text-is("All colours as before")'); await saved(); const all = await list(), twin = all[all.findIndex((a) => a.id === map.tileset) + 1]!; assert.equal(twin.file, (await asset(map.tileset)).file); assert.equal(twin.recolor, undefined); assert.equal((await asset(map.tileset)).recolor!.length, 1)
    const pink = () => p.locator('canvas').evaluateAll((l) => l.some((c) => { const d = (c as HTMLCanvasElement).getContext('2d')?.getImageData(0, 0, (c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height).data; if (!d) return false; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 255) return true; return false }))
    await p.click('role=tab[name="Maps"]'); await p.locator('.side li', { hasText: map.name }).first().click(); await p.waitForTimeout(500); assert.ok(await pink(), 'the map shows the new colour'); await p.screenshot({ path: join(repo, 'build/colors-map.png') })
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
