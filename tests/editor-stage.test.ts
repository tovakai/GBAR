/** Scene composer: what is drawn, dragging, and which commands change. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5316
const present = await access(CHROMIUM).then(() => true, () => false)

test('scene composer in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-'))
  await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const disk = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor(); return JSON.parse(await readFile(join(dir, 'tram/scenes/mira_talk.json'), 'utf8')).commands as any[] }
    const stage = p.getByTestId('stage'), at = async (x: number, y: number) => { const b = (await stage.boundingBox())!; return [b.x + (x / 240) * b.width, b.y + (y / 160) * b.height] as const }
    const pixels = () => stage.evaluate((c: HTMLCanvasElement) => { let h = 7; for (const v of c.getContext('2d')!.getImageData(0, 0, 240, 160).data) h = (Math.imul(h, 31) + v) | 0; return h })
    await p.click('button:text-is("tram")'); await p.locator('.side li', { hasText: 'Mira in the hallway' }).click()
    const before = await disk(), show = before.find((c) => c.type === 'showCharacter'), index = before.indexOf(show)
    await p.locator(`.cmd[data-id="${before.find((c) => c.type === 'say').id}"]`).click(); await p.waitForTimeout(300)
    assert.ok(await stage.evaluate((c: HTMLCanvasElement) => new Set(c.getContext('2d')!.getImageData(0, 0, 240, 160).data).size) > 8, 'something is drawn')
    // Dragging shows the result at once, but stores it only when let go, in the command that placed her.
    const still = await pixels(), from = await at(64, 110); await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(...(await at(100, 104)), { steps: 6 }); await p.waitForTimeout(150)
    assert.notEqual(await pixels(), still); await p.screenshot({ path: join(repo, 'build/composer.png') }); assert.deepEqual(await disk(), before); await p.mouse.up()
    const moved = (await disk())[index]; assert.deepEqual([moved.id, moved.position, moved.x, moved.y], [show.id, 'custom', 100, 154])
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Shift+ArrowDown'); const nudged = (await disk())[index]; assert.deepEqual([nudged.x, nudged.y], [101, 162])
    // Near a named position it snaps and is stored by name; one undo per action.
    await p.mouse.move(...(await at(101, 112))); await p.mouse.down(); await p.mouse.move(...(await at(118, 109)), { steps: 4 }); await p.mouse.up(); const snapped = (await disk())[index]; assert.deepEqual([snapped.position, snapped.y], ['center', 160])
    for (let i = 0; i < 3; i++) await p.keyboard.press('Control+z'); assert.deepEqual(await disk(), before); await p.waitForTimeout(200); assert.equal(await pixels(), still)
    // Expression: edits the line that set it. Adding people and moves inserts commands after the selected one.
    const say = before.findIndex((c) => c.type === 'say'); await p.getByLabel('Expression on stage').selectOption('smile'); assert.equal((await disk())[say].expression, 'smile')
    await p.locator('.stage').getByRole('button', { name: 'Move', exact: true }).click(); const added = (await disk())[say + 1]; assert.deepEqual([added.type, added.character, added.position], ['moveCharacter', 'mira', 'left'])
    await stage.press('ArrowLeft'); const after = await disk(); assert.deepEqual([after[say + 1].position, after[say + 1].x, after[index].position], ['custom', 63, 'left'], 'the new command moved, not the first')
    await p.getByLabel('Add a character').selectOption('ake'); const ake = (await disk())[say + 2]; assert.deepEqual([ake.type, ake.character, ake.position], ['showCharacter', 'ake', 'far right'])
    await p.getByLabel('Background', { exact: true }).selectOption('tram_night'); assert.equal((await disk())[1].picture, 'tram_night')
    // Playing takes the place of the stage and gives it back.
    await p.click('text=▶ Play scene'); await p.getByTestId('screen').waitFor(); assert.equal(await stage.count(), 0); await p.click('.preview button:text-is("Stop")'); await stage.waitFor()
    await p.click('role=tab[name=/^Maps/]'); assert.equal(await stage.count(), 0)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
