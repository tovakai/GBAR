/** Shared palettes in the editor: made from a picture, found for several, recoloured in one place, and removed. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { demoDir, repo } from './harness.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5333
const present = await access(CHROMIUM).then(() => true, () => false)

test('shared palettes in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-')); await cp(demoDir, join(dir, 'tram'), { recursive: true })
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000); p.on('dialog', (d) => void d.accept())
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    const saved = async () => { await p.waitForTimeout(1000); await p.locator('.save.saved').waitFor() }, read = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8'))
    await p.click('button:text-is("tram")'); await p.click('role=tab[name="Assets"]'); await p.click('text=mira neutral')
    const shared = async () => (await read('project.json')).palettes as { id: string; name: string; colors: string[]; recolor?: { from: string; to: string }[] }[], users = async () => (await read('assets.json')).filter((a: { palette?: string }) => a.palette).map((a: { id: string }) => a.id) as string[]
    const page = p.getByTestId('palette'), colours = page.locator('.swatches.pick button'), number = p.getByLabel('New colour as a number')
    // From one picture, which then uses it; others join, and the colours are found again for all of them.
    await p.click('button:text-is("Share them")'); await page.waitFor(); await saved(); const [one] = await shared(); assert.equal(one!.name, 'mira neutral colours'); assert.ok(one!.colors.length > 3 && one!.colors.length <= 15); assert.equal(await colours.count(), one!.colors.length); assert.equal((await users()).length, 1)
    for (const name of ['ake neutral', 'walk mira']) await page.getByLabel('Add a picture').selectOption({ label: name }); await page.getByLabel('Number of colours').fill('20'); await page.locator('button:text-is("Find them")').click(); await p.waitForFunction((n) => document.querySelectorAll('[data-testid=palette] .swatches.pick button').length > n, one!.colors.length); await saved()
    const found = (await shared())[0]!; assert.ok(found.colors.length <= 20 && found.colors.length > one!.colors.length); assert.equal((await users()).length, 3); assert.equal(await page.locator('.card canvas').count(), 3)
    // One colour for all: every thumbnail that has it changes.
    const pink = () => page.locator('.card canvas').evaluateAll((l) => l.filter((c) => { const e = c as HTMLCanvasElement, d = e.getContext('2d')!.getImageData(0, 0, e.width, e.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 0 && d[i + 2] === 255) return true; return false }).length)
    assert.equal(await pink(), 0); let most = 0; for (let i = 0; i < found.colors.length && most < 2; i++) { await colours.nth(i).click(); await number.fill('#ff00ff'); await p.waitForTimeout(150); most = await pink(); if (most < 2) await p.click('button:text-is("As before")'); else await p.screenshot({ path: join(repo, 'build/palette.png') }) } assert.ok(most >= 2, 'a colour that two pictures have')
    await saved(); const from = (await shared())[0]!.recolor!; assert.equal(from.length, 1); assert.equal(from[0]!.to, '#ff00ff')
    // A picture shows where its colours come from, and can differ.
    await page.locator('.card .link', { hasText: 'mira neutral' }).click(); assert.equal(await p.getByLabel('Shared palette').inputValue(), one!.id); await p.screenshot({ path: join(repo, 'build/palette-picture.png') }); await p.locator('[data-testid=colors] .swatches.pick button').first().click(); await number.fill('#00ff00'); await saved(); assert.equal((await read('assets.json')).find((a: { name: string }) => a.name === 'mira neutral').recolor.length, 1); await p.click('button:text-is("As before")')
    // Colours are added and removed by hand; without the palette, its pictures have their own colours again.
    await p.locator('button', { hasText: /^Open / }).click(); await page.getByLabel('One more colour').fill('#123456'); await page.locator('button:text-is("Add")').click(); assert.equal(await colours.count(), found.colors.length + 1); await page.locator('button:text-is("Remove")').click(); assert.equal(await colours.count(), found.colors.length)
    await p.locator('.side .side li.sel button').click(); await page.waitFor({ state: 'detached' }); await saved(); assert.deepEqual([await shared(), await users()], [[], []]); await p.click('button[title^=Undo]'); await saved(); assert.equal((await users()).length, 3)
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
