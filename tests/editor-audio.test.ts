/** Audio tab: import, settings, listening and sound in the preview. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { writeSong } from '../examples/tracker.ts'
import { parseModule, perform } from '../packages/core/src/tracker.ts'
import { demoDir, repo } from './harness.ts'
import { writeIt, writeS3m, type Song } from './impulse-files.ts'

const CHROMIUM = process.env.CHROMIUM ?? '/usr/bin/chromium', port = 5314
const present = await access(CHROMIUM).then(() => true, () => false)
const small: Song = { channels: 2, orders: [0], patterns: [Array.from({ length: 64 }, (_, r) => (r % 8 ? [] : [{ n: 60 + r / 8, i: 1 }, { n: 48, i: 1, v: 40 }]))], samples: [{ data: Float32Array.from({ length: 64 }, (_, i) => Math.sin((i / 32) * Math.PI) * 0.8), loop: [0, 64] }] }

test('audio in the editor', { skip: present ? false : 'Chromium not installed', timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reverie-e2e-'))
  await cp(demoDir, join(dir, 'tram'), { recursive: true }); await writeFile(join(dir, 'bad.it'), Buffer.concat([Buffer.from('IMPM'), Buffer.alloc(100)]))
  const server = spawn(join(repo, 'node_modules/.bin/vite'), ['apps/editor', '-c', 'apps/editor/vite.config.ts'], { cwd: repo, env: { ...process.env, REVERIE_PROJECTS: dir, REVERIE_PORT: String(port) }, stdio: 'ignore' })
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--autoplay-policy=no-user-gesture-required'] })
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 950 } }); p.setDefaultTimeout(8000)
    const problems: string[] = []; p.on('pageerror', (e) => problems.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
    // Records what reaches the sound card: loudness and whether buffers join without gaps.
    await p.addInitScript(() => {
      const w = window as any; w.played = []
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, t?: number) { const d = this.buffer!.getChannelData(0); let e = 0; for (const v of d) e = Math.max(e, Math.abs(v)); w.played.push([t, this.buffer!.duration, e]); return start.call(this, t) }
    })
    for (let i = 0; ; i++) { try { await p.goto(`http://127.0.0.1:${port}`); break } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) } }
    await p.click('button:text-is("tram")'); await p.click('role=tab[name=/^Audio/]')
    assert.equal(await p.locator('.side li').count(), 8)
    await p.click('.side li:has-text("Five past three")'); await p.locator('[data-testid=audio-info]', { hasText: 'XM song, 6 of 12 channels' }).waitFor()
    const loud = () => p.waitForFunction(() => (window as any).played.filter((x: number[]) => x[2]! > 0.05).length > 20)
    await p.click('text=▶ Listen'); await loud(); await p.screenshot({ path: join(repo, 'build/audio.png') }); await p.click('text=■ Stop')
    const joins = await p.evaluate(() => { const l = (window as any).played as number[][]; return l.slice(1).map((x, i) => Math.abs(x[0]! - l[i]![0]! - l[i]![1]!)) })
    assert.ok(joins.filter((x) => x > 1e-4).length <= joins.length * 0.1, `${joins.filter((x) => x > 1e-4).length} of ${joins.length} buffers do not join`)
    // Background sounds go on, and the seam can be blended; characters and the narration get a sound for their text.
    const saved = async (f: string) => JSON.parse(await readFile(join(dir, 'tram', f), 'utf8')), fresh = () => p.evaluate(() => { (window as any).played = [] })
    await p.click('.side li:has-text("Switch")'); await fresh(); await p.click('text=▶ As background sound'); await p.waitForFunction(() => { const l = (window as any).played as number[][]; return l.length > 120 && l.slice(-30).some((x) => x[2]! > 0.05) }); await p.click('text=■ Stop')
    await p.getByLabel('Blend (milliseconds)').fill('20'); await p.getByLabel('Blend (milliseconds)').blur()
    await p.click('role=tab[name=/^Characters/]'); await p.click('.side li:has-text("Mira")'); assert.equal(await p.getByLabel('Text sound', { exact: true }).inputValue(), 'letter')
    await p.getByLabel('Text sound', { exact: true }).selectOption('switch'); await p.getByLabel('Pitch (percent, 200 = an octave higher)').fill('150'); await p.getByLabel('Pitch (percent, 200 = an octave higher)').blur(); await fresh(); await p.click('text=▶ Listen'); await loud(); await p.screenshot({ path: join(repo, 'build/text-sound.png') })
    await p.click('.side li:has-text("Åke")'); await p.getByLabel('Text sound', { exact: true }).selectOption(''); assert.equal(await p.getByLabel('Volume (percent)').count(), 0)
    await p.click('role=tab[name=/^Interface/]'); await p.getByLabel('Text sound of the narration').selectOption('letter'); await p.getByLabel('Letters from one sound to the next').fill('4'); await p.getByLabel('Letters from one sound to the next').blur(); await p.screenshot({ path: join(repo, 'build/narration-sound.png') })
    await p.waitForTimeout(1000); const who = (await Promise.all(['mira', 'ake'].map((c) => saved(`characters/${c}.json`)))) as { textSound?: object }[]
    assert.deepEqual(who.map((c) => c.textSound), [{ sound: 'switch', volume: 45, pitch: 150, every: 2, vary: 5 }, undefined]); assert.deepEqual((await saved('project.json')).text.sound, { sound: 'letter', volume: 60, pitch: 100, every: 4, vary: 4 }); assert.equal((await saved('assets.json')).find((a: { id: string }) => a.id === 'switch').blend, 20)
    await p.click('role=tab[name=/^Audio/]')
    // Sounds end by themselves; imports are recognised and written; unsupported files explain themselves.
    await p.click('.side li:has-text("Switch")'); await p.click('text=▶ Listen'); await p.locator('text=▶ Listen').waitFor({ timeout: 9000 })
    await p.setInputFiles('input[type=file]', [join(demoDir, 'assets/stop.xm'), join(demoDir, 'assets/bell.wav')]); await p.locator('.side li').nth(9).waitFor()
    await writeFile(join(dir, 'made.rvsong'), writeSong(perform(parseModule(await readFile(join(demoDir, 'assets/stop.xm'))))))
    await p.setInputFiles('input[type=file]', join(dir, 'made.rvsong')); await p.locator('[data-testid=audio-info]', { hasText: 'Reverie song, 6 of 12 channels' }).waitFor()
    await p.evaluate(() => { (window as any).played = [] }); await p.click('text=▶ Listen'); await loud(); await p.click('text=■ Stop')
    await p.setInputFiles('input[type=file]', join(dir, 'bad.it')); await p.locator('.toast', { hasText: 'bad.it: the song is empty' }).waitFor()
    await writeFile(join(dir, 'made.it'), writeIt(small)); await writeFile(join(dir, 'made.s3m'), writeS3m(small))
    for (const kind of ['IT', 'S3M']) { await p.setInputFiles('input[type=file]', join(dir, `made.${kind.toLowerCase()}`)); await p.locator('[data-testid=audio-info]', { hasText: `${kind} song, 2 of 12 channels` }).waitFor(); await p.evaluate(() => { (window as any).played = [] }); await p.click('text=▶ Listen'); await loud(); await p.click('text=■ Stop') }
    await p.waitForTimeout(1000); const assets = JSON.parse(await readFile(join(dir, 'tram/assets.json'), 'utf8')) as { id: string; kind: string; file: string }[]
    assert.deepEqual(assets.slice(-5).map((a) => a.kind), ['music', 'sound', 'music', 'music', 'music']); assert.deepEqual(assets.slice(-3).map((a) => a.file.split('.').pop()), ['rvsong', 'it', 's3m'])
    assert.deepEqual(await readFile(join(dir, 'tram', assets.at(-5)!.file)), await readFile(join(demoDir, 'assets/stop.xm')))
    // The story preview is heard, and can be muted.
    await p.evaluate(() => { (window as any).played = [] }); await p.click('button:text-is("▶ Play")'); await p.getByTestId('screen').waitFor(); await p.waitForTimeout(900); await p.getByTestId('screen').press('KeyZ', { delay: 60 }); await loud(); await p.click('button:text-is("Mute")')
    await p.click('role=tab[name=/^Story/]'); await p.locator('.palette').getByRole('button', { name: 'Play music', exact: true }).click(); await p.locator('.inspector select').first().waitFor()
    assert.equal(await p.locator('.inspector select').first().inputValue(), 'night')
    assert.deepEqual(problems, [])
  } finally { await browser.close(); server.kill(); await rm(dir, { recursive: true, force: true }) }
})
