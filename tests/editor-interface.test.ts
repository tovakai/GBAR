/** Interface designer: numbers, dragging, and a title screen that the preview then shows. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { decodePng, encodePng } from '../packages/core/src/index.ts'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5319
const present = await access(CHROMIUM).then(() => true, () => false)

test('interface designer in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const meta = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, 'tram/project.json'), 'utf8')) }
    const picture = async () => { await p.waitForTimeout(400); return p.getByTestId('interface').evaluate((c: HTMLCanvasElement) => c.toDataURL()) }
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Interface"]')
    const first = await picture(), box = p.locator('[data-part=box]'), grab = async (sel: string, dx: number, dy: number) => {
      const r = (await p.locator(sel).boundingBox())!, unit = (await p.getByTestId('interface').boundingBox())!.width / 30, x = r.x + r.width / 2, y = r.y + r.height / 2
      await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx * unit / 2, y + dy * unit / 2); await p.mouse.move(x + dx * unit, y + dy * unit); await p.mouse.up()
    }
    await p.getByTestId('textarea').filter({ hasText: '3 lines of 220 pixels' }).waitFor()
    // Size by the corner, place by dragging; one undo step each.
    await grab('[data-part=size]', -6, 0); await grab('[data-part=box]', 3, -2); let m = await meta(); assert.deepEqual([m.ui.box.x, m.ui.box.y, m.ui.box.width, m.ui.box.height], [3, 12, 24, 6]); assert.notEqual(await picture(), first)
    await p.click('button[title^=Undo]'); m = await meta(); assert.deepEqual([m.ui.box.x, m.ui.box.y, m.ui.box.width], [0, 14, 24]); await p.click('button[title^=Undo]'); assert.equal(await picture(), first); assert.equal(await box.count(), 1)
    await p.getByLabel('Frame', { exact: true }).selectOption('rounded'); await p.getByLabel('Name side').selectOption('right'); await p.getByLabel('Accent').fill('#40ff40'); assert.notEqual(await picture(), first)
    // The wheel reaches the last setting while the picture stays in view.
    const tab = (await p.locator('.uitab').boundingBox())!; await p.mouse.move(tab.x + 100, tab.y + 300); await p.mouse.wheel(0, 5000); await p.waitForTimeout(400)
    const inside = async (sel: string) => { const r = (await p.locator(sel).last().boundingBox())!; return r.y >= tab.y - 1 && r.y + r.height <= 951 }; assert.ok(await inside('.uitab .form > *')); assert.ok(await inside('.uiview canvas')); await p.mouse.wheel(0, -5000)
    await p.click('button:text-is("Menu")'); await p.waitForTimeout(400); await p.screenshot({ path: join(repo, 'build/interface-menu.png') })
    await p.getByLabel('Title text').fill('Sista vagnen'); await p.getByLabel('New game').fill('Börja'); await p.locator('[data-part=heading]').waitFor(); await grab('[data-part=heading]', 0, 2); await grab('[data-part=menu]', 0, 1); assert.equal((await meta()).title.menuY, 11, 'stays on the screen'); await grab('[data-part=menu]', 0, -2)
    m = await meta(); assert.deepEqual([m.title.heading, m.title.newGame, m.title.headingY, m.title.menuY, m.ui.frame, m.ui.name, m.theme.accent], ['Sista vagnen', 'Börja', 4, 9, 'rounded', 'right', '#40ff40'])
    await picture(); await p.screenshot({ path: join(repo, 'build/interface-title.png') })
    await p.locator('.uiview >> text=Play from start').click(); await p.getByTestId('screen').waitFor(); await p.waitForTimeout(1500); await p.screenshot({ path: join(repo, 'build/interface-play.png') })
    // Reading comforts: the demo offers the history with L, which is A on the keyboard here.
    const game = p.getByTestId('screen'), look = async () => { await p.waitForTimeout(500); return game.evaluate((c: HTMLCanvasElement) => c.toDataURL()) }
    await game.press('KeyZ', { delay: 60 }); await p.waitForTimeout(2500); for (let i = 0; i < 4; i++) { await game.press('KeyZ', { delay: 60 }); await p.waitForTimeout(300) }
    await p.waitForTimeout(2500); await game.press('KeyA', { delay: 60 }); const open = await look(); await p.screenshot({ path: join(repo, 'build/history-screen.png') }); await game.press('KeyA', { delay: 60 }); assert.notEqual(await look(), open)
    await p.getByLabel('Holding B skips').selectOption('all'); await p.getByLabel('Auto-advance button').selectOption('none'); await p.getByLabel('History button').selectOption('r'); assert.deepEqual((await meta()).reading, { skip: 'all', auto: 'none', autoDelay: 60, history: 'r' })
    await p.getByText('S = history').waitFor()
    // A mistake is reported and leads back here.
    await p.getByLabel('Box left').fill('10'); await p.locator('.uiview .note.error').waitFor(); await p.click('role=tab[name=/^Build/]'); await p.locator('.problems button', { hasText: 'beyond the screen' }).first().click(); await p.getByLabel('Box left').fill('0'); await p.locator('.uiview .note.error').waitFor({ state: 'detached' })
    // A frame of one's own: the template, changed by another program, and its box colour taken over.
    await p.click('button:text-is("Dialogue")'); await p.getByLabel('Frame', { exact: true }).selectOption('picture'); await p.locator('.uiview .note.error', { hasText: 'Choose a picture for the frame' }).waitFor(); await p.click('text=Frame template'); await p.locator('.uiview .note.error').waitFor({ state: 'detached' }); const plain = await picture()
    const file = join(dir, 'tram/assets/frame.png'), img = decodePng(new Uint8Array(await readFile(file))); for (let i = 0; i < 576; i++) { const x = i % 24, y = Math.floor(i / 24), d = Math.min(x, y, 23 - x, 23 - y); img.data.set(d > 2 ? [32, 64, 96] : d === 1 ? [248, 200, 220] : [90, 40, 120], i * 4) } await writeFile(file, encodePng(img))
    await p.click('role=tab[name="Assets"]'); await p.locator('.side li', { hasText: 'My frame' }).click(); await p.click('text=Read again'); await p.getByText('2 of 4 own colours').waitFor(); await p.screenshot({ path: join(repo, 'build/frame-asset.png') }); await p.click('role=tab[name="Interface"]'); assert.notEqual(await picture(), plain)
    await p.click('text=Take the box colour from it'); await p.click('text=Take the box colour from it', { trial: true, timeout: 500 }).then(() => assert.fail('the button stays'), () => {}); m = await meta(); assert.deepEqual([m.ui.frame, m.ui.framePicture], ['picture', 'frame']); await p.waitForTimeout(400); await p.screenshot({ path: join(repo, 'build/interface-frame.png') })
    // Settings menu and gallery: words, order, and a menu that stays on the screen when it grows.
    await p.getByText('Words in this menu').click(); await p.getByLabel('Settings: Text speed').fill('Pace'); await p.getByLabel('Settings: Sound').fill(''); await p.getByLabel('Settings on the title screen').uncheck(); await p.getByLabel('Menu height').fill('13'); await p.getByLabel('Settings on the title screen').check()
    await p.locator('.galleryrow').nth(2).getByTitle('Move up').click(); await p.locator('.galleryrow').first().getByTitle('Remove from the gallery').click(); m = await meta(); assert.deepEqual([m.title.menuY, m.settings.title, m.settings.textSpeed, m.settings.sound, m.gallery.pictures], [13, true, 'Pace', '', ['empty_street', 'tram_night']])
    await p.waitForTimeout(400); await p.screenshot({ path: join(repo, 'build/interface-gallery.png') }); await p.getByLabel('Add to the gallery').selectOption({ label: 'Apartment at night' }); await p.getByLabel('Gallery: not seen').fill('Hidden'); m = await meta(); assert.deepEqual(m.gallery, { label: 'Gallery', locked: 'Hidden', pictures: ['empty_street', 'tram_night', 'apartment_night'] })
    for (let i = 0; i < 3; i++) await p.getByTitle('Remove from the gallery').first().click(); assert.equal((await meta()).gallery, null)
    await p.getByLabel('Show a title screen').uncheck(); assert.equal((await meta()).title, null); assert.equal(await p.locator('button:text-is("Title screen")').isDisabled(), true)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
