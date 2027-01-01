/** New projects from templates, and pieces carried from one game to another. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5327
const present = await access(CHROMIUM).then(() => true, () => false)

test('templates and pieces in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }
    const read = async (f: string) => JSON.parse(await readFile(join(dir, f), 'utf8')), field = p.getByLabel('Name of the piece'), dialog = p.getByRole('dialog')
    const make = async (name: string, from: string) => { await p.fill('[aria-label="Project name"]', name); await p.locator('.origin', { hasText: from }).locator('input').check(); await p.click('text=New project'); await p.locator('.tabs').waitFor() }, leave = async () => { await saved(); await p.click('.brand'); await p.locator('.origins').waitFor() }
    await p.screenshot({ path: join(repo, 'build/welcome.png') }); await make('World One', 'Map to walk around in'); await p.waitForFunction(() => !document.querySelector('.tabs .flag.error')); assert.equal((await read('world-one/project.json')).name, 'World One'); assert.ok((await readdir(join(dir, 'world-one/assets'))).includes('tiles.png'))
    // Save the chest, and this whole project.
    await p.click('role=tab[name="Maps"]'); await p.locator('.side >> text="Garden"').click(); await p.click('button:text-is("Objects")'); const box = (await p.getByTestId('map').boundingBox())!, z = box.width / (20 * 16); await p.mouse.click(box.x + 16.5 * 16 * z, box.y + 10.5 * 16 * z); await p.click('.mapside >> text=Save for other games'); await dialog.locator('text=Coins').waitFor(); await field.fill('Treasure chest'); await p.click('.dialog >> text="Save"'); await dialog.waitFor({ state: 'detached' })
    await p.click('role=tab[name="Project Settings"]'); await p.getByLabel('Name of the template').fill('My world'); await p.click('text=Save as template'); await p.locator('.toast', { hasText: 'My world can now' }).waitFor(); await leave()
    // A project from the author's own template.
    await make('World Two', 'My world'); assert.deepEqual([(await read('world-two/project.json')).name, (await read('world-two/project.json')).title.heading], ['World Two', 'World Two']); await leave()
    // From the demo: a scene, and a choice with the command after it.
    await p.click('button:text-is("tram")'); await p.locator('.side >> text="Mira in the hallway"').click(); await p.click('.toolbar >> text=Save for other games'); await dialog.locator('text=Mira').first().waitFor(); await p.click('.dialog >> text="Save"'); await dialog.waitFor({ state: 'detached' })
    await p.locator('.cmd', { hasText: 'Choice' }).first().click(); await p.click('.inspector >> text=Save for other games'); await field.fill('Three answers'); await p.getByLabel('Number of commands').fill('2'); await p.click('.dialog >> text="Save"'); await dialog.waitFor({ state: 'detached' }); await leave()
    // Into a visual novel: the scene with its pictures, in one step of undo.
    await make('Story', 'Visual novel'); await p.click('text=Insert…'); await p.click('.pieces >> text=Mira in the hallway'); await p.getByLabel(/^Variable .*rust/).waitFor(); await p.screenshot({ path: join(repo, 'build/insert.png') }); await p.click('.dialog >> text="Insert"'); await dialog.waitFor({ state: 'detached' }); await saved()
    const scenes = async () => (await readdir(join(dir, 'story/scenes'))).sort(), before = ['ending_home.json', 'ending_light.json', 'hill.json', 'menu.json', 'opening.json']; assert.ok((await scenes()).includes('mira_talk.json')); assert.ok((await readdir(join(dir, 'story/characters'))).includes('mira.json')); await p.waitForFunction(() => !document.querySelector('.tabs .flag.error'))
    await p.click('[title="Undo (Ctrl+Z)"]'); await saved(); assert.deepEqual(await scenes(), before); assert.deepEqual(await readdir(join(dir, 'story/characters')), ['robin.json', 'sam.json'])
    // Commands after the selected one, with a character chosen by hand.
    await p.locator('.side >> text="On the hill"').click(); await p.locator('.cmd', { hasText: 'longer than it looks' }).click(); await p.click('text=Insert saved'); await p.click('.pieces >> text=Three answers'); await p.getByLabel('Character Mira').selectOption({ label: 'Robin' }); await p.click('.dialog >> text="Insert"'); await dialog.waitFor({ state: 'detached' }); await saved()
    const hill = (await read('story/scenes/hill.json')).commands; assert.deepEqual(hill.slice(1, 4).map((c: any) => c.type), ['narration', 'choice', 'say']); assert.equal(hill[3].speaker, 'robin'); await p.click('[title="Undo (Ctrl+Z)"]'); await saved(); assert.equal((await read('story/scenes/hill.json')).commands.length, hill.length - 2); assert.ok(!(await read('story/variables.json')).some((v: any) => v.id === 'trust')); await leave()
    // An object, into the second world, where the same variable is used or a new one is made.
    await p.click('button:text-is("world-two")'); await p.click('role=tab[name="Maps"]'); await p.locator('.side >> text="House"').click(); await p.click('button:text-is("Objects")'); await p.click('text=Insert object'); await p.click('.pieces >> text=Treasure chest'); await p.getByLabel('Variable Chest is open').selectOption({ label: 'Add it as a new one' }); await p.click('.dialog >> text="Insert"'); await dialog.waitFor({ state: 'detached' }); await saved()
    const chest = (await read('world-two/maps/house.json')).objects.at(-1); assert.equal(chest.id, 'chest'); await p.locator('.toast', { hasText: 'paint what it should look like' }).waitFor(); assert.ok(JSON.stringify(chest).includes('"chest_open_2"') && JSON.stringify(chest).includes('"coins"')); await p.waitForFunction(() => !document.querySelector('.tabs .flag.error')); await p.screenshot({ path: join(repo, 'build/object.png') })
    // Pieces and templates can be deleted.
    await p.click('text=Insert object'); await p.click('[title="Delete Treasure chest"]'); await dialog.locator('text=Nothing is saved yet').waitFor(); await p.keyboard.press('Escape'); await p.click('.dialog >> text=Cancel').catch(() => {}); await leave(); await p.click('[title="Delete the template My world"]'); await p.locator('.origin', { hasText: 'My world' }).waitFor({ state: 'detached' })
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
