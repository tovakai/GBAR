/** Fonts in the editor: the template, changing it in another program, BDF import, and use in the game. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { decodePng, encodePng } from '../packages/core/src/index.ts'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5321
const present = await access(CHROMIUM).then(() => true, () => false)

test('fonts in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, project = async () => JSON.parse(await readFile(join(dir, 'tram/project.json'), 'utf8')), meta = async () => { const j = await project(); return 'font' in j ? j.font : j.meta.font }
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Assets"]'); await p.click('text=Font template')
    const sample = p.getByTestId('fontsample').locator('canvas'), look = async () => { await p.waitForTimeout(400); return sample.evaluate((c: HTMLCanvasElement) => c.toDataURL()) }
    await sample.waitFor(); const before = await look(); await p.click('button:text-is("Use in the game")'); await saved(); assert.equal(await meta(), 'font')
    // Another program draws a line under every letter.
    const file = join(dir, 'tram/assets/font.png'), img = decodePng(new Uint8Array(await readFile(file))); for (let x = 0; x < img.width; x++) if (x % 10 < 5) for (let y = 12; y < img.height; y += 13) img.data.set([0, 0, 0, 255], (y * img.width + x) * 4)
    await writeFile(file, encodePng(img)); await p.click('text=Read again'); await p.locator('[role=status]', { hasText: 'Read again' }).waitFor(); assert.notEqual(await look(), before, 'the change is seen'); await p.screenshot({ path: join(repo, 'build/fonts.png') })
    // A mistake in the list of characters is said at once, here and in Build and Test.
    const chars = p.getByLabel('Characters', { exact: true }), good = await chars.inputValue(); await chars.fill(good + 'A'); await p.locator('.form .note.error', { hasText: '"A" is listed twice' }).waitFor()
    await p.click('role=tab[name=/^Build/]'); await p.locator('.problems button', { hasText: 'listed twice' }).click(); await chars.fill(good); await p.locator('.form .note.error').waitFor({ state: 'detached' })
    // A BDF font with one letter; the rest comes from the built-in font.
    await p.setInputFiles('input[type=file]', { name: 'Tiny.bdf', mimeType: 'text/plain', buffer: Buffer.from('STARTFONT 2.1\nFONTBOUNDINGBOX 8 8 0 0\nFONT_ASCENT 8\nFONT_DESCENT 0\nSTARTCHAR A\nENCODING 65\nDWIDTH 9 0\nBBX 8 8 0 0\nBITMAP\nFF\n81\n81\nFF\n81\n81\n81\nFF\nENDCHAR\nENDFONT\n') })
    await p.getByText('1 character, 8 pixels high').waitFor(); await p.getByText('taken from the built-in one').waitFor()
    await p.setInputFiles('input[type=file]', { name: 'Bad.bdf', mimeType: 'text/plain', buffer: Buffer.from('no font') }); await p.locator('[role=status]', { hasText: 'not a BDF font' }).waitFor()
    // Chosen in the Interface tab; the preview uses it.
    await p.click('role=tab[name="Interface"]'); const pick = p.getByLabel('Font', { exact: true }); assert.equal(await pick.inputValue(), 'font')
    await p.click('text=▶ Play'); const screen = p.getByTestId('screen'), play = async () => { await p.waitForTimeout(1500); return screen.evaluate((c: HTMLCanvasElement) => c.toDataURL()) }
    await screen.waitFor(); const own = await play(); await p.screenshot({ path: join(repo, 'build/fonts-play.png') }); await pick.selectOption({ label: 'Built-in' }); await saved(); assert.equal(await meta(), null); await p.click('button:text-is("Restart")'); assert.notEqual(await play(), own)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
