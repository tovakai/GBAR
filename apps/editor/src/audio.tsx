/** Music and sounds: import, settings, listening through the game's own mixer. */
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_TEXT_SOUND, Simulator, convertMusic, convertSound, emptyProject, encodeWav, slug, type Asset, type MusicAsset, type Project, type SoundAsset, type TextSound } from '@reverie/core'
import { Speaker } from './audio.ts'
import { Check, Num, Pick, Row } from './fields.tsx'
import { SideList, makeAsset } from './panels.tsx'
import { loadWasm } from './preview.tsx'
import { compileOther, edit, findAsset, guard, readAsset, select, setAssetFile, takenNames, useProject, useStore } from './store.ts'
import { UsedIn } from './uses.tsx'

type Audio = MusicAsset | SoundAsset
const isAudio = (a: Asset): a is Audio => a.kind === 'music' || a.kind === 'sound'
const time = (s: number) => (s < 10 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`)

async function load(f: File): Promise<{ data: Uint8Array; ext: string; seconds: number }> {
  const data = new Uint8Array(await f.arrayBuffer()), ext = f.name.split('.').pop()!.toLowerCase()
  if (ext === 'mod' || ext === 'xm' || ext === 'rvsong') return { data, ext, seconds: convertMusic(data, false, 100).seconds }
  if (ext === 'wav') try { return { data, ext, seconds: convertSound(data).seconds } } catch { /* an unusual WAV: let the browser try */ }
  if (['it', 's3m'].includes(ext)) convertMusic(data, false, 100) // explains what to do
  const c = new OfflineAudioContext(1, 1, 44100), b = await c.decodeAudioData(data.slice().buffer).catch(() => { throw new Error(`${f.name} is not a sound this computer can read. MOD, XM, WAV and rvsong files always work`) })
  const mono = new Float32Array(b.length); for (let k = 0; k < b.numberOfChannels; k++) b.getChannelData(k).forEach((v, i) => { mono[i]! += v / b.numberOfChannels })
  return { data: encodeWav(mono, b.sampleRate), ext: 'wav', seconds: b.duration }
}
async function importAudio(files: File[], p: Project) {
  const taken = takenNames(p); let last = ''
  for (const f of files) {
    const x = await load(f).catch((e) => { throw new Error(`${f.name}: ${(e as Error).message}`) }), name = f.name.replace(/\.[^.]+$/, ''), id = slug(name, taken), file = `assets/${id}.${x.ext}`
    taken.push(id); await setAssetFile(file, x.data)
    edit((d) => { d.assets.push(makeAsset({ id, name, file }, x.ext !== 'wav' || x.seconds > 12 ? 'music' : 'sound')) }); last = id
  }
  if (last) select({ asset: last })
}

/** Builds a tiny game that only plays this, so it sounds as it will on the console. */
export function Listen({ a, how, label = '▶ Listen' }: { a: Audio; /** As a background sound, or with text. Otherwise once. */ how?: 'background' | TextSound; label?: string }) {
  const [on, setOn] = useState(false), setting = JSON.stringify([a, how])
  useEffect(() => { setOn(false) }, [a.id])
  useEffect(() => {
    if (!on) return
    const speaker = new Speaker(); let stop = false, raf = 0
    const run = async () => {
      const p = emptyProject('Listen'); p.assets = [a]
      if (typeof how === 'object') p.meta.text.sound = how
      p.scenes[0]!.commands = [typeof how === 'object' ? { id: 'a', type: 'narration', text: 'This is how it sounds when somebody has something to say. {pause 20}And then a little more.', noWait: true } : how ? { id: 'a', type: 'backgroundSound', sound: a.id, layer: '1', volume: 100, side: 'center', frames: 0 } : a.kind === 'music' ? { id: 'a', type: 'playMusic', music: a.id, frames: 0 } : { id: 'a', type: 'playSound', sound: a.id, volume: 100, side: 'center' }, { id: 'b', type: 'repeat', mode: 'forever', commands: [{ id: 'c', type: 'wait', frames: 60 }] }]
      const r = await compileOther(p, { overrides: {} }); if (!r.pack) throw new Error(r.diagnostics[0]?.message ?? 'cannot be played')
      const sim = await Simulator.create(await loadWasm(), r.pack), FRAME = 1000 / 59.7275
      let last = 0, acc = 0, silent = 0
      const loop = (now: number) => {
        if (stop) return
        raf = requestAnimationFrame(loop); acc = Math.min(acc + (last ? now - last : FRAME), 100); last = now
        for (; acc >= FRAME; acc -= FRAME) { sim.step(); const s = sim.audio(); silent = s.left.some((v) => v) || s.right.some((v) => v) ? 0 : silent + 1; speaker.push(s) }
        speaker.flush()
        if (silent > 180) setOn(false)
      }
      if (!stop) raf = requestAnimationFrame(loop)
    }
    guard(run)()
    return () => { stop = true; cancelAnimationFrame(raf); speaker.close() }
  }, [on, setting])
  return <button type="button" className={on ? 'on' : 'primary'} onClick={() => setOn(!on)}>{on ? '■ Stop' : label}</button>
}

/** Chooses what is heard while text appears. */
export function TextSoundFields({ value, name, change }: { value: TextSound | undefined; name: string; change(fn: (at: { sound?: TextSound }) => void, key: string): void }) {
  const p = useProject(), sounds = p.assets.filter((a) => a.kind === 'sound'), a = sounds.find((x) => x.id === value?.sound)
  const num = (k: 'volume' | 'pitch' | 'every' | 'vary', label: string, min: number, max: number) => <Row label={label}><Num aria-label={label} min={min} max={max} value={value![k]} onChange={(v) => change((x) => { x.sound![k] = Math.max(min, Math.min(max, v)) }, k)} /></Row>
  return <><Row label={name}><div className="condhead"><Pick aria-label={name} none="Silent" value={value?.sound} options={sounds} onChange={(v) => change((x) => { if (!v) delete x.sound; else if (x.sound) x.sound.sound = v; else x.sound = { sound: v, ...DEFAULT_TEXT_SOUND } }, '')} />{value && a && <Listen a={a} how={value} />}</div></Row>
    {value && <>{num('volume', 'Volume (percent)', 0, 100)}{num('pitch', 'Pitch (percent, 200 = an octave higher)', 25, 400)}{num('every', 'Letters from one sound to the next', 1, 20)}{num('vary', 'Pitch changes by up to (percent)', 0, 50)}</>}
    {!sounds.length && <p className="hint">Import a short recording as a sound effect under Audio first, for example a click or a soft tone.</p>}</>
}

export function AudioTab() {
  const p = useProject(), id = useStore((s) => s.sel.asset), list = p.assets.filter(isAudio), a = list.find((x) => x.id === id), input = useRef<HTMLInputElement>(null)
  const [info, setInfo] = useState<{ text: string; bad: boolean; notes: string[] } | null>(null)
  useEffect(() => {
    let live = true; setInfo(null)
    if (a) readAsset(a.file).then((b) => {
      if (a.kind === 'music') { const s = convertMusic(b, a.loop, 100); const size = s.stream.length + s.samples.reduce((n, x) => n + x.data.length, 0); return { text: `${s.kind === 'Recording' ? 'Recording' : `${s.kind} song, ${s.voices} of 12 channels`} · ${time(s.seconds)}${s.loops ? ' until it repeats' : ''} · ${(size / 1024).toFixed(0)} KiB`, bad: false, notes: s.notes } }
      const s = convertSound(b); return { text: `${time(s.seconds)} · ${(s.sample.data.length / 1024).toFixed(0)} KiB`, bad: false, notes: [] }
    }).catch((e) => ({ text: (e as Error).message, bad: true, notes: [] as string[] })).then((x) => { if (live) setInfo(x) })
    return () => { live = false }
  }, [a?.file, a?.kind, a && 'loop' in a ? a.loop : null])
  const add = guard((f: File[]) => importAudio(f, p)), change = (fn: (x: any) => void, key = '') => edit((d) => { fn(findAsset(d, a!.id)) }, key && `asset.${a!.id}.${key}`)
  const wav = a?.file.endsWith('.wav')
  return <div className="cols" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={(e) => { e.preventDefault(); add([...e.dataTransfer.files]) }}>
    <SideList title="Audio" items={list} selected={a?.id} onSelect={(x) => select({ asset: x })} onDelete={(x) => edit((d) => { d.assets = d.assets.filter((k) => k.id !== x) })} onRename={(x, name) => edit((d) => { findAsset(d, x)!.name = name }, `asset.${x}`)} extra={<button type="button" onClick={() => input.current!.click()}>Import…</button>} />
    <input ref={input} type="file" accept=".mod,.xm,.rvsong,.it,.s3m,audio/*" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
    {a ? <main className="form" key={a.id}>
      <div className="toolbar"><Listen a={a} />{a.kind === 'sound' && <Listen a={a} how="background" label="▶ As background sound" />}</div>
      <UsedIn kind="asset" id={a.id} none="Not used in the game, so it takes no space on the cartridge." />
      {info && <p data-testid="audio-info" className={info.bad ? 'note error' : 'hint'}>{info.text}</p>}{info?.notes.map((n) => <p key={n} className="note warning">{n}</p>)}
      {wav && <Row label="Used as"><Pick value={a.kind} options={[{ id: 'music', name: 'Music' }, { id: 'sound', name: 'Sound effect, background or text sound' }]} onChange={(k) => edit((d) => { const i = d.assets.findIndex((x) => x.id === a.id); d.assets[i] = makeAsset({ id: a.id, name: a.name, file: a.file }, k as Audio['kind']) })} /></Row>}
      <Row label="Volume (percent)"><Num min={0} max={100} value={a.volume} onChange={(v) => change((x) => { x.volume = Math.max(0, Math.min(100, v)) }, 'volume')} /></Row>
      {a.kind === 'music' && <Row label="Start over at the end"><Check value={a.loop} onChange={(v) => change((x) => { x.loop = v })} /></Row>}
      {a.kind === 'sound' && <Row label="As background sound: blend the end into the beginning (milliseconds)"><Num aria-label="Blend (milliseconds)" min={0} max={5000} value={a.blend ?? 0} onChange={(v) => change((x) => { if (v > 0) x.blend = Math.min(5000, v); else delete x.blend }, 'blend')} /></Row>}
      <p className="hint">{a.kind === 'music' ? wav ? 'Recordings take about 1 MiB per minute. Tracker songs are much smaller.' : 'All music is brought to the same loudness; lower the volume here if a song should be quieter.' : 'Up to three sounds play at once; a fourth replaces the oldest. Background sounds have two layers of their own and go on until they are stopped.'} Start it with the command {a.kind === 'music' ? 'Play music' : 'Play sound or Background sound'}.</p>
    </main> : <main className="blank"><p>Drop music (MOD, XM, rvsong) or recordings (WAV, and other formats this computer can play) here, or press Import. ▶ Listen plays them as the console will.</p></main>}
  </div>
}
