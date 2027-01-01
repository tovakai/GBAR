/** The node view in the editor: adding, connecting and removing, on a copy of the demo. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5322
const present = await access(CHROMIUM).then(() => true, () => false)

test('node view: the same commands as boxes and arrows', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-nodes-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' }), browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) }); p.on('dialog', (d) => void d.accept())
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const scene = async (id: string): Promise<any[]> => { await p.waitForTimeout(700); await p.waitForFunction(() => document.querySelector('.save')?.textContent === 'Saved'); return JSON.parse(await readFile(join(dir, `tram/scenes/${id}.json`), 'utf8')).commands }
    const mid = async (l: Locator) => { const b = (await l.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const }
    const drag = async (from: Locator, to: readonly [number, number]) => { const a = await mid(from); await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(a[0] + 8, a[1] + 8); await p.mouse.move(...to, { steps: 8 }); await p.mouse.up() }
    await p.click('button:text-is("tram")'); await p.locator('.side li').nth(1).waitFor()
    const titles = new Map<string, string>(); for (const id of ['mira_talk', 'ake_talk', 'opening']) titles.set(id, JSON.parse(await readFile(join(dir, `tram/scenes/${id}.json`), 'utf8')).name)
    const go = (id: string) => p.locator('.side li', { hasText: titles.get(id)! }).first().click()
    await go('mira_talk'); await p.click('.segment >> text=Nodes'); await p.locator('.lbox.branch').first().waitFor(); const original = await scene('mira_talk'); await p.waitForTimeout(300); await p.screenshot({ path: join(repo, 'build/nodes.png') })
    // A command in a box is selected and edited as in the list.
    await p.locator('.lbox .cmd', { hasText: 'Choice' }).first().click(); await p.locator('.inspector h3', { hasText: 'Choice' }).waitFor(); await p.click('.inspector >> text=+ Add'); await p.locator('.lbox.empty').first().waitFor()
    // A click on an empty box marks it; the palette adds there.
    const fresh = p.locator('.lbox.empty').last(); await fresh.click(); await p.locator('.lbox .gap.active').waitFor(); await p.fill('#palette-search', 'Wait'); await p.click('.palette button:text-is("Wait")')
    let now = await scene('mira_talk'); const choice = now.find((c) => c.type === 'choice'); assert.deepEqual(choice.options.at(-1).commands.map((c: any) => c.type), ['wait'])
    // An arrow to an earlier box is a jump there; Delete takes back both halves.
    await p.click('.react-flow__controls-fitview'); await p.waitForTimeout(300); const waitBox = p.locator('.react-flow__node', { has: p.locator('.cmd.sel') }), source = waitBox.locator('.react-flow__handle.source'), first = p.locator('.react-flow__node').first()
    await drag(source, await mid(first)); await p.locator('.inspector h3', { hasText: 'Jump to label' }).waitFor(); await p.locator('.react-flow__edge.jump.selected').waitFor({ state: 'attached' }); await p.screenshot({ path: join(repo, 'build/nodes-jump.png') })
    now = await scene('mira_talk'); assert.deepEqual([now[0].type, now[0].name], ['label', 'place_1']); assert.deepEqual(now.find((c) => c.type === 'choice').options.at(-1).commands.map((c: any) => [c.type, c.name]), [['wait', undefined], ['jump', 'place_1']])
    await p.locator('.eventlist').focus(); await p.keyboard.press('Delete'); now = await scene('mira_talk'); assert.equal(now[0].id, original[0].id); await p.locator('.react-flow__edge.jump').waitFor({ state: 'detached' })
    // Dropped on an empty place, the next command goes behind the box.
    await p.locator('.lbox .cmd', { hasText: 'Wait' }).last().click(); await p.waitForTimeout(200); const at = (await p.locator('.lpane').boundingBox())!; await drag(source, [at.x + at.width - 30, at.y + at.height - 60]); await p.getByText('Now pick a command').waitFor(); await p.keyboard.type('Shake'); await p.keyboard.press('Enter')
    now = await scene('mira_talk'); assert.deepEqual(now.find((c) => c.type === 'choice').options.at(-1).commands.map((c: any) => c.type), ['wait', 'shake'])
    for (let i = 0; i < 5; i++) { await p.locator('.eventlist').focus(); await p.keyboard.press('Control+z') }; now = await scene('mira_talk'); assert.deepEqual(now, original)
    // Arrow keys walk through the boxes and bring them into view.
    await p.locator('.lbox .cmd').first().click(); for (let i = 0; i < 14; i++) await p.keyboard.press('ArrowDown'); await p.waitForTimeout(200); const sel = (await p.locator('.cmd.sel').boundingBox())!; assert.ok(sel.y > at.y && sel.y < at.y + at.height)
    assert.equal(await p.evaluate(() => document.querySelector('.eventlist')!.scrollTop + document.querySelector('.react-flow')!.scrollTop), 0)
    // The running command is marked while the preview plays.
    await go('opening'); await p.click('text=▶ Play scene'); await p.locator('.lbox .cmd.running').waitFor(); await p.locator('.lbox .ran').first().waitFor(); await p.screenshot({ path: join(repo, 'build/nodes-run.png') })
    // Events on maps have a switch of their own.
    await p.click('role=tab[name="Maps"]'); await p.locator('.enter summary').click(); await p.click('.segment.small >> text=Nodes'); const lone = p.locator('.enter .lpane .lbox').first(); await lone.waitFor(); await p.waitForTimeout(300); const [lx, ly] = await mid(lone), pane = (await p.locator('.enter .lpane').boundingBox())!; assert.ok(Math.abs(lx - pane.x - pane.width / 2) < 3 && ly > pane.y + 16, 'centred although another script is running'); const zoom = (await p.locator('.enter .react-flow__controls').boundingBox())!; assert.ok(zoom.y + zoom.height <= 950, 'the zoom buttons are on screen'); await p.screenshot({ path: join(repo, 'build/nodes-map.png') }); await p.click('.segment.small >> text=Events'); await p.locator('.lpane').waitFor({ state: 'detached' })
    // Effects: the colour is only asked for when the look needs one.
    await p.click('role=tab[name=/^Story/]'); await go('ake_talk'); await p.click('.segment >> text=Events'); await p.fill('#palette-search', 'filter'); await p.keyboard.press('Enter'); await p.locator('.inspector h3', { hasText: 'Colour filter' }).waitFor()
    const row = (l: string) => p.locator('.inspector .row', { hasText: l }).locator('input,select').first(); assert.equal(await p.locator('.inspector input[type=color]').count(), 0); await row('Look').selectOption('colour'); await p.locator('.inspector input[type=color]').fill('#40c0ff'); await row('Strength').fill('60')
    const filter = (await scene('ake_talk')).find((c) => c.type === 'filter'); assert.deepEqual([filter.look, filter.color, filter.strength, filter.target], ['colour', '#40c0ff', 60, 'everything']); await p.locator('.cmd.sel', { hasText: '#40c0ff 60% on everything' }).waitFor()
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
