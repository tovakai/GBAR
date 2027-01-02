import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ANIMATION, blockAnimations, type BlockAnimation, type TileAnimation, Face, TEMPLATE, convertFont, encodePng, hex15, hexOf15, pixelsToRgba, recolorable, recoloring, sharedColors, decodePng, PALETTE_COLORS, type Recolorable, type SharedPalette, type ColorChange, type ColorCycle, fontTemplate, layoutDialogue, type FontAsset, SHEET_SIZES, slug, walkCommands, SCREEN, usesOf, type ScreenUse, type Asset, type AssetKind, type Project, type Rgba, type Variable } from '@reverie/core'
import { convertAsset, importFile, toCanvas, useArt, useImage, type Converted, useFont } from './art.ts'
import { EventEditor } from './events.tsx'
import { ScriptEditor } from './script.tsx'
import { GraphTools, StoryGraphView } from './graph.tsx'
import { Check, Num, Pick, Row, Text } from './fields.tsx'
import { TemplateForm } from './pieces.tsx'
import { UsedIn, UseList, useUses } from './uses.tsx'
import { Face as FaceView, Layers } from './faces.tsx'
import { TextSoundFields } from './audio.tsx'
import { BackupList } from './backups.tsx'
import { buildGame, edit, errorsOf, findAsset, goTo, guard, notify, play, playSetup, readAsset, reloadAsset, select, set, setAssetFile, takenNames, useProject, useStore } from './store.ts'

export function SideList({ title, items, selected, onSelect, onAdd, onDelete, onRename, extra, below }: { title: string; items: { id: string; name: string }[]; selected?: string; onSelect(id: string): void; onAdd?(): void; onDelete(id: string): void; onRename(id: string, name: string): void; extra?: ReactNode; below?: ReactNode }) {
  const [q, setQ] = useState(''), [editing, setEditing] = useState('')
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase()) || i.id.includes(q.toLowerCase()))
  return <nav className="side">
    <header><h2>{title}</h2>{onAdd && <button type="button" title={`Add to ${title}`} onClick={onAdd}>+</button>}{extra}</header>
    {items.length > 8 && <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
    <ul>{shown.map((i) => <li key={i.id} className={i.id === selected ? 'sel' : ''} onClick={() => onSelect(i.id)} onDoubleClick={() => setEditing(i.id)}>
      {editing === i.id ? <input autoFocus value={i.name} onChange={(e) => onRename(i.id, e.target.value)} onBlur={() => setEditing('')} onKeyDown={(e) => e.key === 'Enter' && setEditing('')} /> : <span title={`${i.name} (id: ${i.id}). Double-click to rename.`}>{i.name || i.id}</span>}
      {i.id === selected && <button type="button" className="icon" title={`Delete ${i.name}`} onClick={(e) => { e.stopPropagation(); if (confirm(`Delete “${i.name}”? You can undo this.`)) onDelete(i.id) }}>✕</button>}
    </li>)}</ul>
    {below}
  </nav>
}

export function StoryTab() {
  const p = useProject(), id = useStore((s) => s.sel.scene), scene = p.scenes.find((s) => s.id === id)
  const add = () => { const n = slug('Scene', p.scenes.map((s) => s.id)); edit((d) => { d.scenes.push({ id: n, name: `Scene ${p.scenes.length + 1}`, commands: [] }) }); select({ scene: n, command: undefined }) }
  const view = useStore((s) => s.storyView), tabs = <div className="segment">{(['list', 'nodes', 'script', 'graph'] as const).map((v) => <button type="button" key={v} className={view === v ? 'on' : ''} onClick={() => set({ storyView: v })}>{{ list: 'Events', nodes: 'Nodes', script: 'Screenplay', graph: 'Graph' }[v]}</button>)}</div>
  return <div className="cols">
    <SideList title="Scenes" items={p.scenes} selected={id} onSelect={(x) => select({ scene: x, command: undefined })} onAdd={add} onDelete={(x) => edit((d) => { d.scenes = d.scenes.filter((s) => s.id !== x); delete d.graph[`scene/${x}`] })} extra={<button type="button" title="Insert a scene saved from another game" onClick={() => set({ piece: { mode: 'insert', kind: 'scene', objects: p.maps.flatMap((m) => m.objects), place: (r) => select({ scene: r.scene, command: undefined }) } })}>Insert…</button>} onRename={(x, name) => edit((d) => { d.scenes.find((s) => s.id === x)!.name = name }, `scene.${x}.name`)} />
    {view === 'graph' ? <main className="story"><div className="toolbar">{tabs}<span className="push" /><GraphTools /></div><StoryGraphView /></main> : scene ? <main className="story">
      <div className="toolbar">{tabs}<b>{scene.name}</b>{p.meta.startScene === scene.id ? <span className="pill">Game starts here</span> : <button type="button" onClick={() => edit((d) => { d.meta.startScene = scene.id })}>Start the game here</button>}<button type="button" className="push" title="Saves this scene with what it needs, to insert it in other games" onClick={() => set({ piece: { mode: 'save', from: { kind: 'scene', id: scene.id }, name: scene.name } })}>Save for other games…</button><button type="button" onClick={() => play({ kind: 'scene', id: scene.id })}>▶ Play scene</button></div>
      {view === 'script' ? <ScriptEditor key={scene.id} scene={scene} /> : <EventEditor key={scene.id} nodes={view === 'nodes'} list={scene.commands} empty="This scene is empty. Pick Dialogue or Narration on the right to start writing." mutate={(fn, merge) => edit((d) => { const s = d.scenes.find((x) => x.id === scene.id); if (s) fn(s.commands) }, merge)} />}
    </main> : <main className="story"><div className="toolbar">{tabs}</div><div className="blank"><p>Select or create a scene.</p></div></main>}
  </div>
}

export function CharactersTab() {
  const p = useProject(), id = useStore((s) => s.sel.character), i = p.characters.findIndex((c) => c.id === id), c = p.characters[i]
  const add = () => { const n = slug('Character', p.characters.map((x) => x.id)); edit((d) => { d.characters.push({ id: n, name: `Character ${p.characters.length + 1}`, displayName: `Character ${p.characters.length + 1}`, color: '#f8c860', expressions: [] }) }); select({ character: n }) }
  const sprites = p.assets.filter((a) => a.kind === 'sprite'), [open, setOpen] = useState(''), shown = c?.expressions.find((x) => `${c.id}/${x.id}` === open)
  return <div className="cols">
    <SideList title="Characters" items={p.characters} selected={id} onSelect={(x) => select({ character: x })} onAdd={add} onDelete={(x) => edit((d) => { d.characters = d.characters.filter((k) => k.id !== x) })} onRename={(x, name) => edit((d) => { d.characters.find((k) => k.id === x)!.name = name }, `char.${x}`)} />
    {c ? <main className="form">
      <Row label="Name in the editor"><Text value={c.name} onChange={(v) => edit((d) => { d.characters[i]!.name = v }, `char.${c.id}`)} /></Row>
      <Row label="Name shown in the game"><Text value={c.displayName} onChange={(v) => edit((d) => { d.characters[i]!.displayName = v }, `char.${c.id}.dn`)} /></Row>
      <Row label="Name colour"><input type="color" value={c.color} onChange={(e) => { const v = e.target.value; edit((d) => { d.characters[i]!.color = v }, `char.${c.id}.col`) }} /></Row>
      <TextSoundFields key={c.id} name="Text sound" value={c.textSound} change={(fn, k) => edit((d) => { const x = d.characters[i]!, at = { ...(x.textSound && { sound: x.textSound }) }; fn(at); if (at.sound) x.textSound = at.sound; else delete x.textSound }, k && `char.${c.id}.ts.${k}`)} />
      <h3>Expressions</h3>
      <div className="cards">{c.expressions.map((x, k) => <div className="card" key={x.id}>
        {x.layers?.length ? <div className="thumb"><FaceView x={x} max={110} /></div> : <Thumb asset={findAsset(p, x.asset)} />}
        <Text aria-label="Expression name" value={x.name} onChange={(v) => edit((d) => { d.characters[i]!.expressions[k]!.name = v }, `expr.${c.id}.${x.id}`)} />
        <Pick aria-label="Expression image" value={x.asset} options={sprites} onChange={(v) => edit((d) => { d.characters[i]!.expressions[k]!.asset = v })} />
        <button type="button" className={x === shown ? 'on' : ''} title="Eyes that blink, a mouth that talks" onClick={() => setOpen(x === shown ? '' : `${c.id}/${x.id}`)}>{x.layers?.length ? `Layers (${x.layers.length})` : 'Layers'}</button>
        <button type="button" onClick={() => edit((d) => { d.characters[i]!.expressions.splice(k, 1) })}>Remove</button>
      </div>)}
        <button type="button" className="card add" disabled={!sprites.length} title={sprites.length ? '' : 'Import a character sprite in Assets first'} onClick={() => edit((d) => { const x = d.characters[i]!; const used = new Set(x.expressions.map((e) => e.asset)); x.expressions.push({ id: slug('expression', x.expressions.map((e) => e.id)), name: 'New expression', asset: (sprites.find((s) => !used.has(s.id)) ?? sprites[0]!).id }) })}>+ Add expression</button>
      </div>
      {shown && <><h3>Layers of “{shown.name}”</h3><Layers key={open} c={c} x={shown} sprites={sprites} /></>}
      <h3>Where</h3><UsedIn kind="character" id={c.id} none="Not used in any scene or map yet." />
      {!sprites.length && <p className="hint">Import character images as “Character sprite” in the Assets tab, then add them here as expressions.</p>}
    </main> : <main className="blank"><p>Create a character to give your story a voice.</p></main>}
  </div>
}

function Pixels({ img, max = 480, onPick }: { img: Rgba; max?: number; onPick?(x: number, y: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const c = ref.current!; c.width = img.width; c.height = img.height; c.getContext('2d')!.drawImage(toCanvas(img), 0, 0) }, [img])
  const z = Math.max(1, Math.floor(max / img.width)), w = img.width * z > max ? max : img.width * z
  return <canvas ref={ref} className="pixels" style={{ width: w, cursor: onPick ? 'crosshair' : undefined }} onClick={onPick && ((e) => onPick(...pixelAt(e, img)))} />
}
const pixelAt = (e: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }, img: Rgba): [number, number] => { const r = e.currentTarget.getBoundingClientRect(); return [Math.min(img.width - 1, Math.floor(((e.clientX - r.left) / r.width) * img.width)), Math.min(img.height - 1, Math.floor(((e.clientY - r.top) / r.height) * img.height))] }
/** The converted image with its colours and blocks moving, as in the game. */
function Moving({ img, cycles, blocks, onPick }: { img: Rgba; cycles: ColorCycle[]; blocks: BlockAnimation[]; onPick?(x: number, y: number): void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')!; c.width = img.width; c.height = img.height
    const groups = cycles.filter((k) => k.colors.length > 1).map((k) => ({ frames: Math.max(1, k.frames), colors: k.colors.map((h) => { const v = hex15(h); return [v & 31, (v >> 5) & 31, (v >> 10) & 31].map((x) => (x << 3) | (x >> 2)) }), at: [] as [number, number][] }))
    for (let i = 0; i < img.data.length; i += 4) for (const k of groups) { const n = k.colors.findIndex((x) => x[0] === img.data[i] && x[1] === img.data[i + 1] && x[2] === img.data[i + 2]); if (n >= 0 && img.data[i + 3]) { k.at.push([i, n]); break } }
    const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), cols = Math.floor(img.width / 16), begin = performance.now(); let id = 0, last = ''
    const draw = () => {
      const t = (performance.now() - begin) * 0.0597275, now = groups.map((k) => Math.floor(t / k.frames) % k.colors.length), steps = blocks.map((b) => b.blocks[Math.floor(t / b.frames) % b.blocks.length]!), key = [...now, ...steps].join()
      if (key !== last) { last = key; groups.forEach((k, n) => { for (const [i, from] of k.at) out.data.set(k.colors[(from - now[n]! + k.colors.length) % k.colors.length]!, i) }); g.putImageData(out, 0, 0)
        const place = (b: number): [number, number] => [(b % cols) * 16, Math.floor(b / cols) * 16], drawn = steps.map((b) => g.getImageData(...place(b), 16, 16)); drawn.forEach((d, i) => g.putImageData(d, ...place(blocks[i]!.blocks[0]!))) }
      id = requestAnimationFrame(draw)
    }
    draw(); return () => cancelAnimationFrame(id)
  }, [img, cycles, blocks])
  const z = Math.max(1, Math.floor(480 / img.width))
  return <canvas ref={ref} data-testid="moving" className="pixels" style={{ width: Math.min(480, img.width * z), cursor: onPick ? 'crosshair' : undefined }} onClick={onPick && ((e) => onPick(...pixelAt(e, img)))} />
}
/** Groups of cycling colours, picked from the image. */
function Cycles({ list, open, setOpen, change }: { list: ColorCycle[]; open: number; setOpen(i: number): void; change(fn: (l: ColorCycle[]) => void): void }) {
  return <div className="stack"><span>Cycling colours</span>
    {list.map((g, i) => <div className={`branch${open === i ? ' picking' : ''}`} key={i}>
      <div className="condhead">
        <span className="swatches big">{g.colors.map((c, k) => <button type="button" key={k} aria-label={`Remove colour ${c}`} title={`${c}: click to remove`} style={{ background: c }} onClick={() => change((l) => { l[i]!.colors.splice(k, 1) })} />)}{!g.colors.length && <span className="hint">no colours yet</span>}</span>
        <span>every <Num aria-label={`Frames between steps of cycle ${i + 1}`} min={1} max={240} value={g.frames} onChange={(v) => change((l) => { l[i]!.frames = Math.max(1, Math.min(240, v)) })} /> frames</span>
        <button type="button" className={open === i ? 'on' : ''} aria-pressed={open === i} disabled={g.colors.length >= 16 && open !== i} onClick={() => setOpen(open === i ? -1 : i)}>{open === i ? 'Done' : 'Pick colours'}</button>
        <button type="button" title="The other way round" disabled={g.colors.length < 3} onClick={() => change((l) => { l[i]!.colors.reverse() })}>⇄</button>
        <button type="button" className="icon" title="Remove this cycle" onClick={() => { setOpen(-1); change((l) => { l.splice(i, 1) }) }}>✕</button>
      </div></div>)}
    {list.length < 4 && <button type="button" onClick={() => { change((l) => { l.push({ colors: [], frames: 8 }) }); setOpen(list.length) }}>+ Cycle</button>}
    <p className="hint">{open >= 0 ? 'Click the colours in the original picture, in the order in which they move.' : 'For water, lights and fire: every colour moves on to the place of the next one. Works best with clearly drawn areas of one colour each.'}</p>
  </div>
}
/** Blocks that run through several pictures, picked from the image. */
function Animations({ img, list, open, setOpen, change }: { img: Rgba; list: TileAnimation[]; open: number; setOpen(i: number): void; change(fn: (l: TileAnimation[]) => void): void }) {
  const sheet = useMemo(() => toCanvas(img), [img]), cols = Math.floor(img.width / 16)
  return <div className="stack"><span>Animated tiles</span>
    {list.map((a, i) => <div className={`branch${open === i ? ' picking' : ''}`} key={i}>
      <div className="condhead">
        <span className="pictures">{a.blocks.map((b, k) => <button type="button" key={k} aria-label={`Remove picture ${k + 1} of animation ${i + 1}`} title={k ? 'Click to remove' : 'The picture you paint with. Click to remove'} onClick={() => change((l) => { l[i]!.blocks.splice(k, 1) })}><BlockPicture sheet={sheet} x={b % cols} y={Math.floor(b / cols)} w={a.width} h={a.height} /></button>)}{!a.blocks.length && <span className="hint">no pictures yet</span>}</span>
        <span>each <Num aria-label={`Frames for each picture of animation ${i + 1}`} min={1} max={ANIMATION.frames} value={a.frames} onChange={(v) => change((l) => { l[i]!.frames = Math.max(1, Math.min(ANIMATION.frames, v)) })} /> frames</span>
        <span><Num aria-label={`Width of animation ${i + 1} in blocks`} min={1} max={ANIMATION.size} value={a.width} onChange={(v) => change((l) => { l[i]!.width = Math.max(1, Math.min(ANIMATION.size, v)) })} /> × <Num aria-label={`Height of animation ${i + 1} in blocks`} min={1} max={ANIMATION.size} value={a.height} onChange={(v) => change((l) => { l[i]!.height = Math.max(1, Math.min(ANIMATION.size, v)) })} /> blocks</span>
        <button type="button" className={open === i ? 'on' : ''} aria-pressed={open === i} disabled={a.blocks.length >= ANIMATION.pictures && open !== i} onClick={() => setOpen(open === i ? -1 : i)}>{open === i ? 'Done' : 'Pick pictures'}</button>
        <button type="button" title="There and back: adds the pictures in between once more, in reverse" disabled={a.blocks.length < 3 || a.blocks.length * 2 - 2 > ANIMATION.pictures} onClick={() => change((l) => { const b = l[i]!.blocks; b.push(...b.slice(1, -1).reverse()) })}>⇄</button>
        <button type="button" className="icon" title="Remove this animation" onClick={() => { setOpen(-1); change((l) => { l.splice(i, 1) }) }}>✕</button>
      </div></div>)}
    <button type="button" onClick={() => { change((l) => { l.push({ blocks: [], frames: 12, width: 1, height: 1 }) }); setOpen(list.length) }}>+ Animation</button>
    <p className="hint">{open >= 0 ? 'Click the pictures in the original image, in the order in which they are shown. For animations of several blocks, click the top left one. You can use a picture more than once.' : 'For water, flames, lamps and leaves. Paint maps with the first picture; it moves wherever it is used.'}</p>
  </div>
}
function BlockPicture({ sheet, x, y, w, h }: { sheet: HTMLCanvasElement; x: number; y: number; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const c = ref.current!; c.width = w * 16; c.height = h * 16; c.getContext('2d')!.drawImage(sheet, -x * 16, -y * 16) }, [sheet, x, y, w, h])
  return <canvas ref={ref} className="pixels" style={{ width: w * 32 }} />
}
function Thumb({ asset }: { asset?: Asset }) { const img = useArt(asset); return <div className="thumb">{img ? <Pixels img={img} max={110} /> : <span className="hint">no image</span>}</div> }

const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('').replace(/(.{16})/g, '$1\n')
const isAudio = (a: Asset) => a.kind === 'music' || a.kind === 'sound'
const NO_COLORS: ColorChange[] = []
/** The palette, where every colour can be replaced. */
function Colors({ palette, list, under, picked, pick, share, limit, hint, children, change }: { palette: number[]; list: ColorChange[]; /** What a shared palette does already. */ under?: ColorChange[]; picked: number; pick(c: number): void; share?: number; limit: number; hint: string; children?: ReactNode; change(fn: (l: ColorChange[]) => void, key: string): void }) {
  const turn = recoloring([...(under ?? []), ...list]), plain = recoloring(under)(picked), own = list.some((x) => hex15(x.from) === picked), [all, setAll] = useState(false), shown = all ? palette : palette.slice(0, limit), gone = list.filter((x) => !palette.includes(hex15(x.from))), now = turn(picked), there = palette.includes(picked), [typed, setTyped] = useState<string | null>(null)
  useEffect(() => setTyped(null), [picked])
  const put = (hex: string) => { const to = hexOf15(hex15(hex)), from = hexOf15(picked); change((l) => { const i = l.findIndex((x) => hex15(x.from) === picked); if (to === hexOf15(plain)) { if (i >= 0) l.splice(i, 1) } else if (i >= 0) l[i]!.to = to; else l.push({ from, to }) }, from) }
  return <div className="stack" data-testid="colors">
    {there ? <div className="branch picking"><div className="condhead">
      <span className="swatches big"><i title="As in the picture" style={{ background: hexOf15(picked) }} /></span><span>→</span>
      <input type="color" aria-label="New colour" value={hexOf15(now)} onChange={(e) => { setTyped(null); put(e.target.value) }} />
      <input type="text" className="mono" aria-label="New colour as a number" style={{ flex: 'none', width: 90 }} maxLength={7} spellCheck={false} value={typed ?? hexOf15(now)} onChange={(e) => { const v = e.target.value; setTyped(v); if (/^#[0-9a-f]{6}$/i.test(v)) put(v) }} onBlur={() => setTyped(null)} />
      <button type="button" disabled={!own} onClick={() => { setTyped(null); put(hexOf15(plain)) }}>As before</button>
      {children}{share !== undefined && <span className="hint">{share < 0.001 ? 'less than 0.1' : (share * 100).toFixed(1)} % of the picture</span>}</div></div>
      : <p className="hint">{hint}</p>}
    <div className="swatches pick">{shown.map((c) => { const t = turn(c), hex = hexOf15(t), mine = list.some((x) => hex15(x.from) === c); return <button type="button" key={c} aria-label={`Colour ${hexOf15(c)}`} aria-pressed={c === picked} className={mine ? 'changed' : ''} title={t === c ? hex : `${hex}, was ${hexOf15(c)}`} style={{ background: hex }} onClick={() => pick(c === picked ? -1 : c)} /> })}</div>
    {palette.length > limit && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${palette.length} colours`}</button>}
    {gone.length > 0 && <p className="note warning">{gone.length === 1 ? 'A replaced colour is' : `${gone.length} replaced colours are`} no longer there: {gone.map((x) => x.from).join(', ')} <button type="button" onClick={() => change((l) => { for (const x of gone) { const i = l.findIndex((y) => y.from === x.from); if (i >= 0) l.splice(i, 1) } }, '')}>Remove</button></p>}
    {list.length > 0 && <div><button type="button" onClick={() => change((l) => { l.length = 0 }, '')}>All colours as before</button></div>}
  </div>
}
/** Colours that several pictures have in common. */
function PaletteView({ s }: { s: SharedPalette }) {
  const p = useProject(), users = p.assets.filter((a): a is Recolorable => recolorable(a) && a.palette === s.id), others = p.assets.filter((a) => recolorable(a) && a.palette !== s.id), [picked, pick] = useState(-1), [more, setMore] = useState('#808080'), [count, setCount] = useState(0)
  const palette = useMemo(() => [...new Set(s.colors.map(hex15))], [s.colors]), list = s.recolor ?? NO_COLORS, want = count || Math.max(2, s.colors.length || 64), full = palette.length >= PALETTE_COLORS
  const change = (fn: (x: SharedPalette) => void, k = '') => edit((d) => { const x = d.meta.palettes.find((y) => y.id === s.id); if (x) fn(x) }, k && `palette.${s.id}.${k}`)
  const setColors = (fn: (l: ColorChange[]) => void, k: string) => change((x) => { fn((x.recolor ??= [])); if (!x.recolor.length) delete x.recolor }, k)
  const use = (id: string, on: boolean) => edit((d) => { const a = findAsset(d, id); if (a && recolorable(a)) { if (on) a.palette = s.id; else delete a.palette } })
  const fit = guard(async () => {
    const colors = sharedColors(await Promise.all(users.map(async (asset) => ({ asset, img: decodePng(await readAsset(asset.file)) }))), want)
    change((x) => { x.colors = colors }); pick(-1); notify(`${colors.length} colours from ${users.length} picture${users.length === 1 ? '' : 's'}`)
  })
  return <main className="form" data-testid="palette">
    <p className="hint">The pictures below use only these colours. A colour that is replaced here changes in all of them.</p>
    <Colors palette={palette} list={list} picked={picked} pick={pick} limit={PALETTE_COLORS} hint={palette.length ? 'Choose a colour to replace or remove it.' : 'No colours yet. Add pictures below, then take the colours from them.'} change={setColors}>
      <button type="button" title="The pictures use the nearest of the other colours instead" onClick={() => { change((x) => { x.colors = x.colors.filter((c) => hex15(c) !== picked); x.recolor = x.recolor?.filter((c) => hex15(c.from) !== picked); if (!x.recolor?.length) delete x.recolor }); pick(-1) }}>Remove</button></Colors>
    <Row label="One more colour"><div className="condhead"><input type="color" aria-label="One more colour" value={more} onChange={(e) => setMore(e.target.value)} /><button type="button" disabled={full || palette.includes(hex15(more))} onClick={() => { change((x) => { x.colors.push(hexOf15(hex15(more))) }); pick(hex15(more)) }}>Add</button></div></Row>
    <Row label="Take from the pictures"><div className="condhead"><Num aria-label="Number of colours" min={1} max={PALETTE_COLORS} value={want} onChange={(v) => setCount(Math.max(1, Math.min(PALETTE_COLORS, v)))} /> colours <button type="button" disabled={!users.length} title="Finds the colours that suit all pictures below best, each counting the same. Replaces the colours above" onClick={fit}>Find them</button></div></Row>
    <h3>Pictures</h3>
    <div className="cards">{users.map((a) => <div className="card" key={a.id}><Thumb asset={a} /><button type="button" className="link" onClick={() => select({ asset: a.id, palette: undefined })}>{a.name}</button><button type="button" aria-label={`Let ${a.name} have its own colours`} onClick={() => use(a.id, false)}>Own colours</button></div>)}</div>
    {!users.length && <p className="hint">No picture uses this palette yet.</p>}
    {others.length > 0 && <Row label="Add a picture"><Pick aria-label="Add a picture" none="Choose…" value="" options={others} onChange={(id) => { if (id) use(id, true) }} /></Row>}
  </main>
}
const KINDS: { id: AssetKind; name: string }[] = [{ id: 'picture', name: 'Picture (full screen)' }, { id: 'sprite', name: 'Character sprite' }, { id: 'sheet', name: 'Walking sheet' }, { id: 'tileset', name: 'Tileset (16×16)' }, { id: 'font', name: 'Font' }, { id: 'frame', name: 'Frame (24×24)' }]
const guess = (n: string, w: number, h: number): AssetKind => /font/i.test(n) ? 'font' : w === 24 && h === 24 ? 'frame' : /tile/i.test(n) ? 'tileset' : /walk|sheet|overworld/i.test(n) ? 'sheet' : (w >= 240 && h >= 160) ? 'picture' : w === 48 && h === 128 ? 'sheet' : 'sprite'
export function makeAsset(base: { id: string; name: string; file: string }, kind: AssetKind, w = 48): Asset {
  if (kind === 'picture') return { ...base, kind, dither: true, colors: 239 }
  if (kind === 'sprite') return { ...base, kind, dither: false }
  if (kind === 'sheet') return { ...base, kind, frameWidth: w % 16 || w < 32 ? 8 : 16, frameHeight: 32, stride: 8 }
  if (kind === 'music') return { ...base, kind, loop: true, volume: 100 }
  if (kind === 'sound') return { ...base, kind, volume: 100 }
  if (kind === 'font') return { ...base, kind, cellWidth: w % 16 ? 8 : w / 16, cellHeight: 16, characters: ASCII, proportional: true, spacing: 1, spaceWidth: 4, lineGap: 1 }
  return { ...base, kind }
}
async function importFiles(files: Iterable<File>, p: Project) {
  const taken = takenNames(p); let last = ''
  for (const f of files) {
    if (/\.bdf$/i.test(f.name)) {
      const name = f.name.replace(/\.[^.]+$/, ''), id = slug(name, taken), file = `assets/${id}.bdf`, a = makeAsset({ id, name, file }, 'font') as FontAsset, data = new Uint8Array(await f.arrayBuffer())
      convertFont(a, data) // says what is wrong before anything is added
      taken.push(id); await setAssetFile(file, data); edit((d) => { d.assets.push(a) }); last = id; continue
    }
    const { png, img } = await importFile(f), name = f.name.replace(/\.[^.]+$/, ''), id = slug(name, taken), file = `assets/${id}.png`
    taken.push(id); await setAssetFile(file, png)
    edit((d) => { d.assets.push(makeAsset({ id, name, file }, guess(name, img.width, img.height), img.width)) }); last = id
  }
  if (last) select({ asset: last, palette: undefined })
}

export function AssetsTab() {
  const p = useProject(), id = useStore((s) => s.sel.asset), i = p.assets.findIndex((a) => a.id === id && !isAudio(a)), a = p.assets[i], input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), shown = useStore((s) => s.sel.palette), shared = p.meta.palettes.find((x) => x.id === shown)
  const load = guard((f: Iterable<File>) => importFiles([...f], p))
  const template = guard(async () => {
    const id = slug('font', takenNames(p)), file = `assets/${id}.png`; await setAssetFile(file, encodePng(fontTemplate()))
    edit((d) => { d.assets.push({ ...makeAsset({ id, name: 'My font', file }, 'font') as FontAsset, ...TEMPLATE }) }); select({ asset: id, palette: undefined }); notify(`Wrote ${file}. Change it in a paint program, then press Read again.`)
  })
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); load(e.dataTransfer.files) }
  return <div className={`cols${over ? ' dropping' : ''}`} onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)} onDrop={drop}>
    <SideList title="Graphics" items={p.assets.filter((a) => !isAudio(a))} selected={shared ? undefined : id} onSelect={(x) => select({ asset: x, palette: undefined })} onDelete={(x) => edit((d) => { d.assets = d.assets.filter((k) => k.id !== x) })} onRename={(x, name) => edit((d) => { findAsset(d, x)!.name = name }, `asset.${x}`)}
      extra={<><button type="button" onClick={() => input.current!.click()}>Import…</button><button type="button" title="Adds the built-in font as a picture that you can change in a paint program" onClick={template}>Font template</button></>}
      below={<SideList title="Shared palettes" items={p.meta.palettes} selected={shared?.id} onSelect={(x) => select({ palette: x })} onAdd={() => { const n = slug('Palette', p.meta.palettes.map((x) => x.id)); edit((d) => { d.meta.palettes.push({ id: n, name: `Palette ${d.meta.palettes.length + 1}`, colors: [] }) }); select({ palette: n }) }}
        onDelete={(x) => edit((d) => { d.meta.palettes = d.meta.palettes.filter((k) => k.id !== x); for (const k of d.assets) if (recolorable(k) && k.palette === x) delete k.palette })} onRename={(x, name) => edit((d) => { d.meta.palettes.find((k) => k.id === x)!.name = name }, `palette.${x}.name`)} />} />
    <input ref={input} type="file" accept="image/*,.bdf" multiple hidden onChange={(e) => { load(e.target.files ?? []); e.target.value = '' }} />
    {shared ? <PaletteView key={shared.id} s={shared} /> : a?.kind === 'font' ? <FontView key={a.id} a={a} change={(fn, k) => edit((d) => { fn(d.assets[i] as FontAsset) }, `asset.${a.id}.${k}`)} replace={(x) => edit((d) => { d.assets[i] = x })} /> : a ? <AssetView key={a.id} a={a} change={(fn, k = 'opt') => edit((d) => { fn(d.assets[i]!) }, k && `asset.${a.id}.${k}`)} copy={() => { const id = slug(a.name, p.assets.map((x) => x.id)); edit((d) => { d.assets.splice(i + 1, 0, { ...structuredClone(a), id, name: `${a.name} (copy)` }) }); select({ asset: id }) }} replace={(x) => edit((d) => { d.assets[i] = x })} /> : <main className="blank"><p>Drop images here, or press Import. They are converted for the GBA automatically; your originals stay untouched.</p></main>}
  </div>
}
function FontView({ a, change, replace }: { a: FontAsset; change(fn: (a: FontAsset) => void, key: string): void; replace(a: Asset): void }) {
  const p = useProject(), bdf = /\.bdf$/i.test(a.file), img = useImage(bdf ? undefined : a.file), font = useFont(a), [text, setText] = useState('The quick brown fox jumps over the lazy dog. 0123456789 ÅÄÖ åäö!'), used = p.meta.font === a.id
  const num = (k: 'cellWidth' | 'cellHeight' | 'spacing' | 'spaceWidth' | 'lineGap', label: string, min: number, max: number) => <Row label={label}><Num aria-label={label} min={min} max={max} value={a[k]} onChange={(v) => change((x) => { x[k] = Math.max(min, Math.min(max, v)) }, k)} /></Row>
  const drawn = useMemo(() => {
    if (!font || typeof font === 'string') return null
    const face = new Face(font), lay = layoutDialogue(text, () => undefined, undefined, { width: 220, lines: 99 }, face), lines = lay.pages[0] ?? [], width = 232, height = Math.max(1, lines.length) * font.lineHeight + 8, data = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) data.set([24, 24, 40, 255], i * 4)
    lines.forEach((l, n) => { let x = 6; for (const c of l) { const g = face.find(c); if (g === undefined) continue; face.glyphs[g]!.rows.forEach((r, y) => { for (let b = 0; b < 16; b++) if (r >> b & 1) data.set([240, 240, 232, 255], ((4 + n * font.lineHeight + y) * width + x + b) * 4) }); x += face.width(g) } })
    return { img: { width, height, data }, borrowed: [...face.borrowed], problems: lay.problems }
  }, [font, text])
  return <main className="form">
    {!bdf && <Row label="Used as"><Pick value={a.kind} options={KINDS} onChange={(k) => replace(makeAsset({ id: a.id, name: a.name, file: a.file }, k as AssetKind, img?.width))} /></Row>}
    <div className="toolbar"><button type="button" className={used ? 'on' : 'primary'} onClick={() => edit((d) => { d.meta.font = used ? null : a.id })}>{used ? '✓ Used in the game' : 'Use in the game'}</button>
      {!bdf && <button type="button" title={`Reads ${a.file} again after it was changed`} onClick={guard(async () => { await reloadAsset(a.file); notify('Read again') })}>Read again</button>}</div>
    {!bdf && <>{num('cellWidth', 'Width of a cell', 1, 32)}{num('cellHeight', 'Height of a cell', 1, 32)}
      <div className="stack"><span>Characters, in the order of the picture</span><textarea aria-label="Characters" rows={8} spellCheck={false} className="mono" value={a.characters} onChange={(e) => { const v = e.target.value; change((x) => { x.characters = v }, 'characters') }} /></div>
      <Row label="Each as wide as it is drawn"><Check aria-label="Proportional" value={a.proportional} onChange={(v) => change((x) => { x.proportional = v }, '')} /></Row>
      {a.proportional && num('spacing', 'Space between characters', 0, 8)}{num('spaceWidth', 'Width of an empty cell (space)', 1, 16)}</>}
    {num('lineGap', 'Space between lines', 0, 8)}
    {typeof font === 'string' ? <p className="note error">{font}</p> : font && <p className="hint">{font.glyphs.size} character{font.glyphs.size === 1 ? '' : 's'}, {font.height} pixels high. Only characters the game uses are stored in it, besides the 95 basic ones.</p>}
    <Row label="Try it"><Text aria-label="Sample text" value={text} onChange={setText} /></Row>
    {drawn && <><div data-testid="fontsample"><Pixels img={drawn.img} max={696} /></div>{drawn.borrowed.length > 0 && <p className="note">Not in this font, so taken from the built-in one: {drawn.borrowed.join(' ')}</p>}{drawn.problems.map((m) => <p key={m} className="note error">{m}</p>)}</>}
    {!bdf && img && <figure><figcaption>{a.file}, {img.width}×{img.height}</figcaption><Pixels img={img} /></figure>}
  </main>
}
const NO_CYCLES: ColorCycle[] = [], NO_RUNS: TileAnimation[] = []
/** Makes a palette from the colours of one asset, which then uses it. */
function shareColors(a: Asset, p: Project, colors: number[]) {
  const name = `${a.name} colours`, id = slug(name, p.meta.palettes.map((x) => x.id))
  edit((d) => { d.meta.palettes.push({ id, name, colors: colors.slice(0, PALETTE_COLORS).map(hexOf15) }); const x = findAsset(d, a.id); if (x && recolorable(x)) x.palette = id }); select({ palette: id })
}
function AssetView({ a, change, replace, copy }: { a: Asset; change(fn: (a: any) => void, key?: string): void; replace(a: Asset): void; copy(): void }) {
  const p = useProject(), img = useImage(a.file), theme = p.meta.theme, shared = recolorable(a) ? p.meta.palettes.find((x) => x.id === a.palette) : undefined, under = shared?.recolor ?? NO_COLORS, looks = a.kind === 'frame' ? theme : undefined
  const cycles = (a.kind === 'picture' || a.kind === 'tileset') ? a.cycles ?? NO_CYCLES : NO_CYCLES, [open, setOpen] = useState(-1), cycling = open >= 0 && open < cycles.length
  const setCycles = (fn: (l: ColorCycle[]) => void) => change((x) => { fn((x.cycles ??= [])); if (!x.cycles.length) delete x.cycles })
  const runs = a.kind === 'tileset' ? a.animations ?? NO_RUNS : NO_RUNS, [run, setRun] = useState(-1), running = run >= 0 && run < runs.length
  const setRuns = (fn: (l: TileAnimation[]) => void) => change((x) => { fn((x.animations ??= [])); if (!x.animations.length) delete x.animations })
  // What is not finished yet does not move; what is wrong is said.
  const blocks = useMemo((): BlockAnimation[] | string => { if (!img) return []; try { return blockAnimations(runs.filter((r) => r.blocks.length > 1), Math.floor(img.width / 16), Math.floor(img.width / 16) * Math.floor(img.height / 16)) } catch (e) { return (e as Error).message } }, [img, runs])
  const pickBlock = (x: number, y: number) => { const cols = Math.floor(img!.width / 16), [bx, by] = [x >> 4, y >> 4]; if (bx < cols && by < Math.floor(img!.height / 16) && runs[run]!.blocks.length < ANIMATION.pictures) setRuns((l) => { l[run]!.blocks.push(by * cols + bx) }) }
  const pick = (x: number, y: number) => {
    const o = (y * img!.width + x) * 4, d = img!.data, hex = `#${[0, 1, 2].map((k) => d[o + k]!.toString(16).padStart(2, '0')).join('')}`
    if (d[o + 3]! < 128 || cycles[open]!.colors.length >= 16 || cycles.some((g) => g.colors.some((c) => hex15(c) === hex15(hex)))) return
    setCycles((l) => { l[open]!.colors.push(hex) })
  }
  // Replacing a colour does not convert the picture again.
  const how = JSON.stringify([{ ...a, name: '', recolor: 0 }, shared?.colors]), conv = useMemo<Converted | string | null>(() => { if (!img) return null; try { return convertAsset(a, img, looks, shared?.colors.length ? shared.colors.map(hex15) : undefined) } catch (e) { return (e as Error).message } }, [img, how, looks])
  const recolor = recolorable(a) ? a.recolor ?? NO_COLORS : NO_COLORS, [color, setColor] = useState(-1), before = conv && typeof conv !== 'string' ? conv.before : null
  const shown = useMemo(() => { if (!conv || typeof conv === 'string') return null; if (!before || !recolor.length && !under.length) return conv.image; const turn = recoloring([...under, ...recolor]); return pixelsToRgba(before.pixels.map((c) => (c < 0 ? c : turn(c))), before.width) }, [conv, before, recolor, under])
  const turned = useMemo(() => { const turn = recoloring([...under, ...recolor]); return recolor.length || under.length ? cycles.map((g) => ({ ...g, colors: g.colors.map((c) => hexOf15(turn(hex15(c)))) })) : cycles }, [cycles, recolor, under])
  const share = useMemo(() => { let n = 0, all = 0; if (before && color >= 0) for (const c of before.pixels) { if (c >= 0) all++; if (c === color) n++ } return n / Math.max(1, all) }, [before, color])
  const pickColor = before ? (x: number, y: number) => { const c = before.pixels[y * before.width + x]!; if (c >= 0) setColor(c) } : undefined
  return <main className="form">
    <UsedIn kind="asset" id={a.id} none="Not used in the game, so it takes no space on the cartridge." />
    <Row label="Used as"><Pick value={a.kind} options={KINDS} onChange={(k) => replace(makeAsset({ id: a.id, name: a.name, file: a.file }, k as AssetKind, img?.width))} /></Row>
    {(a.kind === 'picture' || a.kind === 'sprite') && <Row label="Dithering"><Check value={a.dither} onChange={(v) => change((x) => { x.dither = v })} /></Row>}
    {a.kind === 'picture' && <Row label="Colours (2–239)"><Num min={2} max={239} value={a.colors} onChange={(v) => change((x) => { x.colors = Math.max(2, Math.min(239, v)) })} /></Row>}
    {recolorable(a) && <Row label="Colours"><div className="condhead"><Pick aria-label="Shared palette" none="Its own" value={a.palette ?? ''} options={[...p.meta.palettes, ...(a.palette && !shared ? [{ id: a.palette, name: `${a.palette} (missing)` }] : [])]} onChange={(v) => change((x) => { if (v) x.palette = v; else delete x.palette }, '')} />
      {shared ? <button type="button" onClick={() => select({ palette: shared.id })} title={`Shows ${shared.name}`}>Open palette</button> : before && <button type="button" title="Makes a palette from the colours of this picture, for others to share" onClick={() => shareColors(a, p, (conv as Converted).palette)}>Share them</button>}</div></Row>}
    {(a.kind === 'picture' || a.kind === 'tileset') && img && <Cycles list={cycles} open={cycling ? open : -1} setOpen={(i) => { setOpen(i); setRun(-1) }} change={setCycles} />}
    {a.kind === 'tileset' && img && <Animations img={img} list={runs} open={running ? run : -1} setOpen={(i) => { setRun(i); setOpen(-1) }} change={setRuns} />}
    {typeof blocks === 'string' && <p className="note error">{blocks[0]!.toUpperCase() + blocks.slice(1)}</p>}
    {a.kind === 'sheet' && <>
      <Row label="Frame size"><Pick value={`${a.frameWidth}x${a.frameHeight}`} options={SHEET_SIZES} onChange={(v) => { const [w, h] = v.split('x').map(Number); change((x) => { x.frameWidth = w; x.frameHeight = h }) }} /></Row>
      <Row label="Pixels per picture"><Num min={1} max={60} value={a.stride} onChange={(v) => change((x) => { x.stride = Math.max(1, Math.min(60, v)) })} /></Row>
      <p className="hint">Columns are frames: standing, step A, step B. Rows are directions: down, left, right, up. With 8 pixels per picture there is one step for every cell, at any walking speed; fewer make quicker, shorter steps.</p></>}
    <div className="toolbar"><button type="button" title={`Reads ${a.file} again after it was changed`} onClick={guard(async () => { await reloadAsset(a.file); notify('Read again') })}>Read again</button>
      {recolorable(a) && <button type="button" title="Uses the same file once more, for example with other colours. The same picture takes its place on the cartridge only once" onClick={copy}>Make a copy</button>}</div>
    {a.kind === 'frame' && <p className="hint">Three by three blocks of 8×8 pixels: corners stay as drawn, edges repeat. Choose it under Interface, Frame.</p>}
    {!img && <p className="note error">The file {a.file} cannot be read.</p>}
    {typeof conv === 'string' && <p className="note error">{conv}</p>}
    <div className="compare">
      {img && <figure><figcaption>Original, {img.width}×{img.height}</figcaption><Pixels img={img} onPick={cycling ? pick : running ? pickBlock : undefined} /></figure>}
      {conv && typeof conv !== 'string' && <figure><figcaption>On the GBA: {conv.info}</figcaption>{cycles.some((g) => g.colors.length > 1) || (typeof blocks !== 'string' && blocks.length) ? <Moving img={shown!} cycles={turned} blocks={typeof blocks === 'string' ? [] : blocks} onPick={pickColor} /> : <Pixels img={shown!} onPick={pickColor} />}
        {before ? <Colors palette={conv.palette} list={recolor} under={under} hint="Choose a colour here, or click it in the converted picture, to replace it. The file stays as it is." picked={color} pick={setColor} share={share} limit={256} change={(fn, k) => change((x) => { fn((x.recolor ??= [])); if (!x.recolor.length) delete x.recolor }, k && `color.${k}`)} /> : <div className="swatches">{conv.palette.map((c, i) => <i key={i} style={{ background: hexOf15(c) }} />)}</div>}</figure>}
    </div>
  </main>
}

export function VariablesTab() {
  const p = useProject(), overrides = useStore((s) => s.overrides), uses = useUses(), [open, setOpen] = useState('')
  const add = (kind: Variable['kind']) => edit((d) => { const name = kind === 'flag' ? 'New flag' : 'New number'; d.variables.push({ id: slug(name, d.variables.map((v) => v.id)), name, kind, initial: 0 }) })
  const force = (id: string, v: number | null) => { const o = { ...overrides }; if (v === null) delete o[id]; else o[id] = v; set({ overrides: o }) }
  return <main className="form wide">
    <div className="toolbar"><button type="button" onClick={() => add('flag')}>+ Flag</button><button type="button" onClick={() => add('number')}>+ Number</button>{Object.keys(overrides).length > 0 && <button type="button" className="push" onClick={() => set({ overrides: {} })}>Clear test values</button>}</div>
    <table><thead><tr><th>Name</th><th>Id (use in text as {'{id}'})</th><th>Type</th><th>Starts as</th><th title="Shared by all save slots and kept when the game restarts, for example for endings found">Keep after restart</th><th>Read</th><th>Changed</th><th title="Used by the preview and by map views, never saved">Test value</th><th /></tr></thead><tbody>
      {p.variables.map((v, i) => { const l = usesOf(uses, 'variable', v.id), u = { read: l.filter((x) => x.how === 'read').length, write: l.filter((x) => x.how === 'write').length }, f = overrides[v.id], count = (k: 'read' | 'write', none: string) => <td><button type="button" className="link" aria-label={`${k === 'read' ? 'Read' : 'Changed'} in ${u[k]} places: ${v.name}`} aria-expanded={open === v.id} disabled={!l.length} title={u[k] ? 'Show where' : none} onClick={() => setOpen(open === v.id ? '' : v.id)}>{u[k] || <span className="flag warning">0</span>}</button></td>; return <Fragment key={v.id}><tr>
        <td><Text aria-label="Name" value={v.name} onChange={(x) => edit((d) => { d.variables[i]!.name = x }, `var.${v.id}`)} /></td><td><code>{v.id}</code></td><td>{v.kind}</td>
        <td>{v.kind === 'flag' ? <Check value={!!v.initial} onChange={(x) => edit((d) => { d.variables[i]!.initial = +x })} /> : <Num aria-label="Starts as" value={v.initial} onChange={(x) => edit((d) => { d.variables[i]!.initial = x }, `var.${v.id}.i`)} />}</td>
        <td><Check aria-label="Keep after restart" value={!!v.persistent} onChange={(x) => edit((d) => { d.variables[i]!.persistent = x || undefined })} /></td>
        {count('read', 'Nothing reads this variable')}{count('write', 'Nothing changes this variable')}
        <td><Check value={f !== undefined} onChange={(x) => force(v.id, x ? (v.kind === 'flag' ? 1 : v.initial) : null)} />{f !== undefined && <Num aria-label="Test value" value={f} onChange={(x) => force(v.id, x)} />}</td>
        <td><button type="button" className="icon" title="Delete variable" onClick={() => { if (!(u.read + u.write) || confirm(`${v.name} is used in ${u.read + u.write} places, which will show errors. Delete it?`)) { force(v.id, null); edit((d) => { d.variables.splice(i, 1); d.tests.forEach((t) => { delete t.values[v.id] }) }) } }}>✕</button></td>
      </tr>{open === v.id && l.length > 0 && <tr><td colSpan={9}><UseList uses={l} variable /></td></tr>}</Fragment> })}</tbody></table>
    {!p.variables.length && <p className="hint">Variables remember what happened: flags for yes/no, numbers for counting.</p>}
  </main>
}

export function SettingsTab() {
  const p = useProject(), m = p.meta
  const change = (fn: (m: Project['meta']) => void, k = '') => edit((d) => fn(d.meta), k && `meta.${k}`)
  return <main className="form">
    <h3>Game</h3>
    <Row label="Project name"><Text value={m.name} onChange={(v) => change((x) => { x.name = v }, 'name')} /></Row>
    <Row label="Cartridge title (12 characters)"><Text maxLength={12} value={m.romTitle} onChange={(v) => change((x) => { x.romTitle = v.toUpperCase().replace(/[^A-Z0-9 ]/g, '') }, 'title')} /></Row>
    <Row label="Game code (4 characters)"><Text maxLength={4} value={m.gameCode} onChange={(v) => change((x) => { x.gameCode = v.toUpperCase().replace(/[^A-Z0-9]/g, '') }, 'code')} /></Row>
    <Row label="First scene"><Pick value={m.startScene} options={p.scenes} onChange={(v) => change((x) => { x.startScene = v })} /></Row>
    <h3>Player on maps</h3>
    <Row label="Walking sheet"><Pick value={m.player.sheet} none="Invisible" options={p.assets.filter((a) => a.kind === 'sheet')} onChange={(v) => change((x) => { x.player.sheet = v || null })} /></Row>
    <Row label="Walking speed"><Pick value={String(m.player.speed)} options={[{ id: '1', name: 'Slow' }, { id: '2', name: 'Normal' }, { id: '4', name: 'Fast' }]} onChange={(v) => change((x) => { x.player.speed = Number(v) })} /></Row>
    <Row label="Walks"><Pick aria-label="Walks" value={m.player.walking} options={[{ id: 'grid', name: 'Cell by cell' }, { id: 'diagonal', name: 'Cell by cell, also diagonally' }, { id: 'free', name: 'Freely' }]} onChange={(v) => change((x) => { x.player.walking = v as typeof m.player.walking })} /></Row>
    <p className="hint">{m.player.walking === 'free' ? 'The player stops anywhere and fits through gaps one cell wide. Events still go by the cell under the player’s feet, and a script that moves the player returns them to the cells first.' : m.player.walking === 'diagonal' ? 'With two directions held the player crosses to the diagonal cell, unless a wall or somebody is beside the way.' : 'Every step leads to the next cell, which suits puzzles and exact places.'}</p>
    <h3>START menu</h3>
    <Row label="Scene when START is pressed"><Pick value={m.menuScene} none="Nothing happens" options={p.scenes} onChange={(v) => change((x) => { x.menuScene = v || null })} /></Row>
    <p className="hint">Opens on maps and during dialogue and untimed choices. When the scene ends, the game continues where it was.</p>
    <h3>Saving</h3>
    <Row label="Save slots (1–6)"><Num min={1} max={6} value={m.saves.slots} onChange={(v) => change((x) => { x.saves.slots = Math.max(1, Math.min(6, v)) }, 'slots')} /></Row>
    <p className="hint">Use the commands Save game, Load game and Check save in a scene. A common setup is a START scene with a choice that saves, and a first scene that offers to continue.</p>
    <TemplateForm />
    <BackupList />
  </main>
}

function TestSetups() {
  const p = useProject(), overrides = useStore((s) => s.overrides)
  const change = (i: number, fn: (t: Project['tests'][number]) => void, k = '') => edit((d) => fn(d.tests[i]!), k && `test.${i}.${k}`)
  const places = [{ id: 'start', name: 'Start of the game' }, ...p.scenes.map((s) => ({ id: `scene/${s.id}`, name: `Scene: ${s.name}` })), ...p.maps.map((m) => ({ id: `map/${m.id}`, name: `Map: ${m.name}` }))]
  return <><h3>Test setups</h3>
    <p className="hint">Prepared starts for trying the game: a place and the values variables should have. They are saved with the project but are not part of the game. While playing, “Keep as setup” stores the current moment.</p>
    {p.tests.map((t, i) => <div className="branch setup" key={t.id}>
      <div className="condhead"><button type="button" className="primary" onClick={() => playSetup(t)}>▶ Play</button><Text aria-label="Setup name" value={t.name} onChange={(v) => change(i, (x) => { x.name = v }, 'name')} /><button type="button" className="icon" title={`Delete ${t.name}`} onClick={() => edit((d) => { d.tests.splice(i, 1) })}>✕</button></div>
      <Row label="Begin at"><span className="condhead"><Pick aria-label="Begin at" value={t.place.kind === 'start' ? 'start' : `${t.place.kind}/${t.place.id}`} options={places} onChange={(v) => change(i, (x) => { const [kind, id = ''] = v.split('/'); x.place = kind === 'start' ? { kind } : kind === 'scene' ? { kind, id } : { kind: 'map', id, x: 0, y: 0 } })} />
        {t.place.kind === 'map' && <><Num aria-label="Cell X" min={0} max={511} value={t.place.x} onChange={(v) => change(i, (x) => { if (x.place.kind === 'map') x.place.x = Math.max(0, v) }, 'x')} /><Num aria-label="Cell Y" min={0} max={511} value={t.place.y} onChange={(v) => change(i, (x) => { if (x.place.kind === 'map') x.place.y = Math.max(0, v) }, 'y')} /></>}</span></Row>
      {Object.entries(t.values).map(([id, value]) => <Row key={id} label={p.variables.find((v) => v.id === id)?.name ?? `${id} (missing)`}><span className="condhead"><Num aria-label={`Value of ${id}`} value={value} onChange={(v) => change(i, (x) => { x.values[id] = v }, id)} /><button type="button" className="icon" title="Use the normal value" onClick={() => change(i, (x) => { delete x.values[id] })}>✕</button></span></Row>)}
      <Row label="Set a variable"><Pick aria-label="Set a variable" value="" none="Add…" options={p.variables.filter((v) => !(v.id in t.values))} onChange={(v) => v && change(i, (x) => { x.values[v] = 1 })} /></Row>
      <Row label="Without saved games"><Check value={t.emptySaves} onChange={(v) => change(i, (x) => { x.emptySaves = v })} /></Row>
    </div>)}
    <button type="button" onClick={() => edit((d) => { d.tests.push({ id: slug('Setup', d.tests.map((t) => t.id)), name: `Setup ${d.tests.length + 1}`, place: { kind: 'start' }, values: { ...overrides }, emptySaves: false }) })}>+ New setup{Object.keys(overrides).length ? ' from the test values' : ''}</button></>
}
/** What the preview has and has not executed in this session. */
function Coverage() {
  const p = useProject(), ran = useStore((s) => s.ran)
  const rows = [...p.scenes.map((s) => ({ kind: 'scene' as const, id: s.id, name: s.name, lists: [{ at: {}, list: s.commands }] })), ...p.maps.map((m) => ({ kind: 'map' as const, id: m.id, name: m.name, lists: [{ at: {}, list: m.onEnter }, ...m.objects.flatMap((o) => o.pages.map((g) => ({ at: { object: o.id, page: g.id }, list: g.commands })))] }))]
  return <><h3>Tried in the preview</h3><table><tbody>{rows.map((r) => {
    let all = 0, done = 0, next: { at: object; command: string } | null = null
    for (const l of r.lists) walkCommands(l.list, (c) => { if (c.type === 'comment' || c.type === 'label') return; all++; if (ran.has(c.id)) done++; else next ??= { at: l.at, command: c.id } })
    const to = next as { at: object; command: string } | null
    return all > 0 && <tr key={`${r.kind}/${r.id}`}><td>{r.name}</td><td className="num">{done} of {all} commands</td><td>{done > 0 && to && <button type="button" className="link" onClick={() => goTo({ kind: r.kind, id: r.id, ...to.at, command: to.command })}>first one not run</button>}</td></tr>
  })}</tbody></table><p className="hint">Counted since the project was opened. Commands that have run are marked ✓ in the event list.</p></>
}

/** The fullest moments the game can have. */
function OnScreen({ s }: { s: ScreenUse }) {
  const rows = [['Characters', s.characters, SCREEN.characters, 'Standing characters'], ['Sprites', s.objects, SCREEN.objects, 'Pieces of characters, figures on maps, and weather'], ['Widest line', s.line, SCREEN.line, 'Width of all pieces that share a line, in pixels']] as const
  return <><h3>At once on the screen</h3><table><tbody>{rows.map(([name, x, max, text]) => <tr key={name}><td title={text}>{name}</td><td className="num">{x.value} of {max}</td><td><meter aria-label={name} min={0} max={max} high={max * 0.9} value={Math.min(x.value, max)} /></td><td>{x.value > 0 && x.at.id && <button type="button" className="link" onClick={() => goTo(x.at)}>Show where</button>}</td></tr>)}</tbody></table>
    <p className="hint">{s.complete ? 'The most that any way through the game can show, whatever the conditions.' : `This game has too many ways through it to follow them all. These are the highest found, and a fuller moment may have been missed. Nowhere can it need more than ${s.bound.objects} sprites or ${s.bound.line} pixels in a line.`}</p></>
}
export function BuildTab() {
  const r = useStore((s) => s.result), building = useStore((s) => s.building), rep = r?.report, kib = (n: number) => `${(n / 1024).toFixed(1)} KiB`
  return <main className="form wide">
    <div className="toolbar"><button type="button" className="primary" disabled={building} onClick={guard(() => buildGame(true))}>Build and open in mGBA</button><button type="button" disabled={building} onClick={guard(() => buildGame(false))}>Build ROM only</button><button type="button" onClick={() => play({ kind: 'start' })}>▶ Quick preview</button></div>
    <p className="hint">The preview runs the game’s real event code with simulated graphics. mGBA emulates the actual console: check there, and on hardware, before you release.</p>
    <h3>Problems</h3>
    {!r ? <p className="hint">Checking…</p> : !r.diagnostics.length ? <p className="note good">No problems found.</p> : <ul className="problems">{r.diagnostics.map((d, i) => <li key={i}><button type="button" className={`note ${d.severity}`} onClick={() => goTo(d.at)}><b>{d.severity === 'error' ? 'Error' : 'Warning'}</b> {d.message} <span className="hint">{d.at.kind} {d.at.id}{d.at.object ? ` / ${d.at.object}` : ''}</span></button></li>)}</ul>}
    <TestSetups /><Coverage />
    {rep && !errorsOf(r?.diagnostics) && <OnScreen s={rep.screen} />}
    {rep && !errorsOf(r?.diagnostics) && <><h3>Space on the cartridge</h3>
      <table><tbody>{Object.entries(rep.sections).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{kib(v)}</td></tr>)}<tr><th>Game data</th><th className="num">{kib(rep.packBytes)} of 32 MiB</th></tr>{rep.save && <tr><td>Largest possible save</td><td className="num">{kib(rep.save.need)} of {kib(rep.save.room)}</td></tr>}</tbody></table>
      <h3>Maps</h3><table><thead><tr><th>Map</th><th>Tiles (max 1024)</th><th>Palettes (max 15)</th><th>Objects (max 64)</th><th>Visible (max 16)</th></tr></thead><tbody>{rep.maps.map((m) => <tr key={m.map}><td>{m.map}</td><td className="num">{m.tiles}</td><td className="num">{m.palettes}</td><td className="num">{m.objects}</td><td className="num">{m.sprites}</td></tr>)}</tbody></table>
      <h3>Graphics in use</h3><table><thead><tr><th>Asset</th><th>Kind</th><th>Tiles</th><th>Colours</th><th>Size</th></tr></thead><tbody>{rep.assets.filter((a) => a.tiles).map((a) => <tr key={a.id}><td>{a.name ?? a.id}</td><td>{a.kind}</td><td className="num">{a.tiles}</td><td className="num">{a.colors}</td><td className="num">{kib(a.bytes)}</td></tr>)}</tbody></table></>}
  </main>
}
