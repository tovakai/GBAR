/** Interface designer: dialogue box, name, menus, colours and the title screen.
 *  The picture is drawn by the game's own runtime; its parts can be dragged. */
import { useMemo, useState, type PointerEvent } from 'react'
import { MAX_ACTORS, menuSize, newTitle, stagePicture, stageProject, textArea, titlePicture, titleProject, type Button, type Command, type Project, type ProjectMeta, type Side, type Stage, convertFrame, encodePng, frameTemplate, slug, newGallery, titleRows, type SettingsMenu } from '@reverie/core'
import { useFace, useImage } from './art.ts'
import { Check, Num, Pick, Row, Text } from './fields.tsx'
import { TextSoundFields } from './audio.tsx'
import { loadWasm } from './preview.tsx'
import { useDrawing } from './stage.tsx'
import { compileOther, edit, endMerge, guard, notify, play, setAssetFile, takenNames, useProject, useStore } from './store.ts'

type View = 'dialogue' | 'menu' | 'title'
interface Part { id: string; x: number; y: number; w: number; h: number; sizable?: boolean; label: string }
const SIDE: { id: Side; name: string }[] = [{ id: 'left', name: 'Left' }, { id: 'center', name: 'Centre' }, { id: 'right', name: 'Right' }]
const BUTTON: { id: Button; name: string }[] = [{ id: 'none', name: 'No button' }, { id: 'l', name: 'L' }, { id: 'r', name: 'R' }, { id: 'select', name: 'SELECT' }]
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Something typical to look at: the first character speaking, and a question. */
function sample(p: Project, menu: boolean, lines: number): Stage {
  const who = p.characters[0]
  const text = menu ? 'What do you say?' : ['This is how dialogue looks.', 'Åäö, {color accent}highlights{color text} and numbers: 123.', 'The third line.', 'The fourth line.', 'The fifth line.', 'The sixth line.'].slice(0, Math.max(1, lines)).join('\n')
  const say: Command = { id: 'sample', type: who ? 'say' : 'narration', speaker: who?.id, text }
  const choice: Command = { id: 'sample_choice', type: 'choice', options: ['Yes', 'Tell me more', 'Not now'].map((t) => ({ text: t })) }
  return { known: true, map: false, picture: p.meta.title?.picture ?? p.assets.find((a) => a.kind === 'picture')?.id ?? '', background: null, slots: Array(MAX_ACTORS).fill(null), box: [say], caption: null, choice: menu ? choice : null, dark: false, unsure: [], tooMany: [] }
}

export function InterfaceTab() {
  const p = useProject(), overrides = useStore((s) => s.overrides), m = p.meta, { ui, title } = m, b = ui.box, face = useFace(), lines = textArea(b, face.data.lineHeight), rows = menuSize(0, titleRows(p), face.data.lineHeight).height
  const [view, setView] = useState<View>('dialogue'), [drag, setDrag] = useState<{ id: string; x: number; y: number; part: Part } | null>(null)
  const change = (fn: (m: ProjectMeta) => void, k = '') => edit((d) => fn(d.meta), k && `ui.${k}`)
  const box = (k: keyof typeof b, v: number) => change((x) => { x.ui.box[k] = v }, `box.${k}`)
  const { canvas, error } = useDrawing(async () => (view === 'title' ? titlePicture(await loadWasm(), await compileOther(titleProject(p), { sampleTitle: true })) : stagePicture(await loadWasm(), await compileOther(stageProject(p, sample(p, view === 'menu', lines.lines))))),
    [p.assets, p.characters, p.variables, m.theme, m.font, lines.lines, ui, title, m.settings, m.gallery, p.languages, m.saves, overrides, view])
  const parts: Part[] = view !== 'title' ? [{ id: 'box', x: b.x, y: b.y, w: b.width, h: b.height, sizable: true, label: 'Dialogue box' }] : !title ? [] : [
    ...(title.heading.trim() ? [{ id: 'heading', x: 0, y: title.headingY, w: 30, h: title.headingSize * 2, label: 'Name of the game' }] : []),
    { id: 'menu', x: 1, y: Math.max(0, Math.min(title.menuY, 20 - rows)), w: 28, h: rows, label: 'Title menu' }]
  const down = (e: PointerEvent<HTMLElement>, part: Part, id: string) => { if (e.button) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); endMerge(); setDrag({ id, x: e.clientX, y: e.clientY, part }) }
  const move = (e: PointerEvent) => {
    if (!drag) return
    const unit = canvas.current!.getBoundingClientRect().width / 30, dx = Math.round((e.clientX - drag.x) / unit), dy = Math.round((e.clientY - drag.y) / unit), o = drag.part
    if (drag.id === 'size') change((x) => { x.ui.box.width = clamp(o.w + dx, 16, 30 - o.x); x.ui.box.height = clamp(o.h + dy, 3, Math.min(10, 20 - o.y)) }, 'drag')
    else if (drag.id === 'box') change((x) => { x.ui.box.x = clamp(o.x + dx, 0, 30 - o.w); x.ui.box.y = clamp(o.y + dy, 0, 20 - o.h) }, 'drag')
    else change((x) => { if (x.title) x.title[drag.id === 'heading' ? 'headingY' : 'menuY'] = clamp(o.y + dy, 0, 20 - o.h) }, 'drag')
  }
  const frames = p.assets.filter((a) => a.kind === 'frame'), frameImage = useImage(ui.frame === 'picture' ? frames.find((a) => a.id === ui.framePicture)?.file : undefined)
  const art = useMemo(() => { try { return frameImage && convertFrame(frameImage, m.theme) } catch { return null } }, [frameImage, m.theme])
  const template = guard(async () => {
    const id = slug('frame', takenNames(p)), file = `assets/${id}.png`; await setAssetFile(file, encodePng(frameTemplate(m.theme)))
    edit((d) => { d.assets.push({ id, name: 'My frame', file, kind: 'frame' }); d.meta.ui.framePicture = id }); notify(`Wrote ${file}. Change it in a paint program, then press Read again under Assets.`)
  })
  const word = (k: Exclude<keyof SettingsMenu, 'title'>, label: string) => <Row key={k} label={label}><Text aria-label={`Settings: ${label}`} value={m.settings[k]} onChange={(v) => change((x) => { x.settings[k] = v }, `settings.${k}`)} /></Row>
  const pictures = p.assets.filter((a) => a.kind === 'picture'), shown = m.gallery?.pictures ?? []
  const up = () => { if (drag) endMerge(); setDrag(null) }
  const pc = (v: number, of: number) => `${(v / of) * 100}%`
  const colour = (k: keyof typeof m.theme, label: string) => <Row key={k} label={label}><input type="color" aria-label={label} value={m.theme[k]} onChange={(e) => { const v = e.target.value; change((x) => { x.theme[k] = v }, `theme.${k}`) }} /></Row>
  return <main className="uitab">
    <div className="form">
      <h3>Font</h3>
      <Row label="Font"><Pick aria-label="Font" value={m.font} none="Built-in" options={p.assets.filter((a) => a.kind === 'font')} onChange={(v) => change((x) => { x.font = v || null })} /></Row>
      <p className="hint">Import fonts under Assets, as a picture or a BDF file. There you can also get the built-in font as a picture to draw on.</p>
      <h3>Dialogue box</h3>
      <Row label="Left, top (8 pixels each)"><span className="condhead"><Num aria-label="Box left" min={0} max={14} value={b.x} onChange={(v) => box('x', v)} /><Num aria-label="Box top" min={0} max={17} value={b.y} onChange={(v) => box('y', v)} /></span></Row>
      <Row label="Width, height (8 pixels each)"><span className="condhead"><Num aria-label="Box width" min={16} max={30} value={b.width} onChange={(v) => box('width', v)} /><Num aria-label="Box height" min={3} max={10} value={b.height} onChange={(v) => box('height', v)} /></span></Row>
      <Row label="Space at the sides, above (pixels)"><span className="condhead"><Num aria-label="Space at the sides" min={4} max={32} value={b.padX} onChange={(v) => box('padX', v)} /><Num aria-label="Space above" min={3} max={16} value={b.padY} onChange={(v) => box('padY', v)} /></span></Row>
      <p className="hint" data-testid="textarea">{Math.max(0, lines.lines)} line{lines.lines === 1 ? '' : 's'} of {lines.width} pixels. Longer text is divided into pages by itself.</p>
      <Row label="Name"><Pick aria-label="Name side" value={ui.name} options={SIDE} onChange={(v) => change((x) => { x.ui.name = v as Side })} /></Row>
      <Row label="Menus"><Pick aria-label="Menu side" value={ui.menu} options={SIDE} onChange={(v) => change((x) => { x.ui.menu = v as Side })} /></Row>
      <Row label="Frame"><Pick aria-label="Frame" value={ui.frame} options={[{ id: 'double', name: 'Double line' }, { id: 'single', name: 'Single line' }, { id: 'rounded', name: 'Rounded corners' }, { id: 'none', name: 'No frame' }, { id: 'picture', name: 'Own picture' }]} onChange={(v) => change((x) => { x.ui.frame = v as typeof ui.frame; if (v === 'picture') x.ui.framePicture ??= frames[0]?.id ?? null })} /></Row>
      {ui.frame === 'picture' && <>
        <Row label="Frame picture"><Pick aria-label="Frame picture" value={ui.framePicture} none="Choose…" options={frames} onChange={(v) => change((x) => { x.ui.framePicture = v || null })} /></Row>
        <div className="toolbar"><button type="button" title="Adds the double line as a picture that you can change in a paint program" onClick={template}>Frame template</button>
          {art?.middle && <button type="button" title="The middle of the picture has another colour than the box" onClick={() => change((x) => { x.theme.box = art.middle! })}>Take the box colour from it</button>}</div>
        {art?.problems.map((m) => <p key={m} className="note">{m}</p>)}
        <p className="hint">24×24 pixels: three by three blocks of 8. Besides the colours below it can have four of its own. Import it under Assets.</p></>}
      <Row label="Frames per character (0 = instant)"><Num min={0} max={60} value={m.text.framesPerChar} onChange={(v) => change((x) => { x.text.framesPerChar = clamp(v, 0, 60) }, 'fpc')} /></Row>
      <TextSoundFields name="Text sound of the narration" value={m.text.sound} change={(fn, k) => change((x) => fn(x.text), k && `text.${k}`)} />
      <h3>Colours</h3>
      {colour('box', 'Box')}{colour('text', 'Text')}{colour('shadow', 'Text shadow')}{colour('border', 'Border')}{colour('outline', 'Outline')}{colour('accent', 'Accent')}{colour('selection', 'Selected choice')}
      <h3>Reading</h3>
      <Row label="Holding B skips"><Pick aria-label="Holding B skips" value={m.reading.skip} options={[{ id: 'all', name: 'All text' }, { id: 'read', name: 'Text the player has read before' }, { id: 'none', name: 'Nothing' }]} onChange={(v) => change((x) => { x.reading.skip = v as typeof m.reading.skip })} /></Row>
      {m.reading.skip === 'read' && <p className="hint">Read text is remembered on the cartridge, also after starting again. That takes 2 KiB from the save slots. Turning this on or off makes existing saved games unusable, and changing any text forgets what was read.</p>}
      <Row label="Dialogue history opens with"><Pick aria-label="History button" value={m.reading.history} options={BUTTON} onChange={(v) => change((x) => { x.reading.history = v as Button })} /></Row>
      <Row label="Auto-advance on and off with"><Pick aria-label="Auto-advance button" value={m.reading.auto} options={BUTTON} onChange={(v) => change((x) => { x.reading.auto = v as Button })} /></Row>
      {m.reading.auto !== 'none' && <Row label="It waits (frames, plus 2 per character)"><Num aria-label="Auto-advance wait" min={0} max={255} value={m.reading.autoDelay} onChange={(v) => change((x) => { x.reading.autoDelay = clamp(v, 0, 255) }, 'autoDelay')} /></Row>}
      <h3>Title screen</h3>
      <Row label="Show a title screen"><Check aria-label="Show a title screen" value={!!title} onChange={(v) => { change((x) => { x.title = v ? newTitle(x.name) : null }); setView(v ? 'title' : 'dialogue') }} /></Row>
      {!title ? <p className="hint">Without one, the game begins with the first scene at once.</p> : <div onFocus={() => setView('title')}>
        <Row label="Picture"><Pick aria-label="Title picture" value={title.picture} none="Black" options={p.assets.filter((a) => a.kind === 'picture')} onChange={(v) => change((x) => { x.title!.picture = v || null })} /></Row>
        <Row label="Music"><Pick aria-label="Title music" value={title.music} none="None" options={p.assets.filter((a) => a.kind === 'music')} onChange={(v) => change((x) => { x.title!.music = v || null })} /></Row>
        <Row label="Name of the game"><Text aria-label="Title text" value={title.heading} onChange={(v) => change((x) => { x.title!.heading = v }, 'heading')} /></Row>
        <Row label="Size"><Pick aria-label="Title size" value={String(title.headingSize)} options={[{ id: '2', name: 'Large' }, { id: '1', name: 'Normal' }]} onChange={(v) => change((x) => { x.title!.headingSize = v === '1' ? 1 : 2 })} /></Row>
        <Row label="Height of name, menu (8 pixels each)"><span className="condhead"><Num aria-label="Title height" min={0} max={18} value={title.headingY} onChange={(v) => change((x) => { x.title!.headingY = v }, 'hy')} /><Num aria-label="Menu height" min={0} max={17} value={title.menuY} onChange={(v) => change((x) => { x.title!.menuY = v }, 'my')} /></span></Row>
        <Row label="New game"><Text aria-label="New game" value={title.newGame} onChange={(v) => change((x) => { x.title!.newGame = v }, 'new')} /></Row>
        <Row label="Continue"><Text aria-label="Continue" value={title.continueGame} onChange={(v) => change((x) => { x.title!.continueGame = v }, 'continue')} /></Row>
        {m.saves.slots > 1 && <><Row label="Name of a save, before its number"><Text aria-label="Name of a save" value={title.slot} onChange={(v) => change((x) => { x.title!.slot = v }, 'slot')} /></Row>
          <Row label="Back"><Text aria-label="Back" value={title.back} onChange={(v) => change((x) => { x.title!.back = v }, 'back')} /></Row></>}
        {p.languages.length > 0 && <Row label="Language"><Text aria-label="Language entry" value={title.language} onChange={(v) => change((x) => { x.title!.language = v }, 'language')} /></Row>}
        <p className="hint">Leave the name empty if the picture already shows it. “{title.continueGame}” appears only when there is a saved game, so the game needs a Save game command somewhere.</p>
      </div>}
      <h3>Settings menu</h3>
      <p className="hint">Players choose the text speed and the volume of music and sounds. The cartridge remembers it. The command <i>Settings menu</i> opens it anywhere, for example in the START menu.</p>
      {title && <Row label="Offer it on the title screen"><Check aria-label="Settings on the title screen" value={m.settings.title} onChange={(v) => { change((x) => { x.settings.title = v }); setView('title') }} /></Row>}
      <details><summary>Words in this menu</summary>
        {word('label', 'Title entry')}{word('textSpeed', 'Text speed')}{word('slow', 'Slow')}{word('normal', 'Normal')}{word('fast', 'Fast')}{word('instant', 'Instant')}{word('music', 'Music')}{word('sound', 'Sound')}{word('back', 'Back')}
        <p className="hint">Empty the name of text speed, music or sound to leave that entry out.</p></details>
      {title && <><h3>Gallery</h3>
        <p className="hint">Pictures that players can look at again from the title screen, once the game has shown them.</p>
        {shown.map((id, i) => <div className="galleryrow" key={id}><span>{i + 1}. {p.assets.find((a) => a.id === id)?.name ?? `Missing: ${id}`}</span>
          <button type="button" className="icon" title="Move up" disabled={!i} onClick={() => change((x) => { const l = x.gallery!.pictures; [l[i - 1], l[i]] = [l[i]!, l[i - 1]!] })}>↑</button>
          <button type="button" className="icon" title="Remove from the gallery" onClick={() => change((x) => { x.gallery!.pictures.splice(i, 1); if (!x.gallery!.pictures.length) x.gallery = null })}>✕</button></div>)}
        {pictures.some((a) => !shown.includes(a.id)) && <Row label="Add a picture"><Pick aria-label="Add to the gallery" value={null} none="Choose…" options={pictures.filter((a) => !shown.includes(a.id))} onChange={(v) => { if (v) { change((x) => { (x.gallery ??= newGallery()).pictures.push(v) }); setView('title') } }} /></Row>}
        {!pictures.length && <p className="hint">Import pictures under Assets first.</p>}
        {m.gallery && <><Row label="Title entry"><Text aria-label="Gallery: Title entry" value={m.gallery.label} onChange={(v) => change((x) => { x.gallery!.label = v }, 'gallery.label')} /></Row>
          <Row label="For pictures not seen yet"><Text aria-label="Gallery: not seen" value={m.gallery.locked} onChange={(v) => change((x) => { x.gallery!.locked = v }, 'gallery.locked')} /></Row></>}</>}
    </div>
    <section className="uiview" aria-label="Interface preview">
      <div className="toolbar segmented" role="group">{([['dialogue', 'Dialogue'], ['menu', 'Menu'], ['title', 'Title screen']] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={view === id} className={view === id ? 'on' : ''} disabled={id === 'title' && !title} onClick={() => setView(id)}>{label}</button>)}</div>
      <div className="stagebox" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <canvas ref={canvas} data-testid="interface" width={240} height={160} aria-label="Interface as the game draws it" />
        {parts.map((q) => <span key={q.id} title={`${q.label}: drag to move`} className={`uipart${drag?.part.id === q.id ? ' on' : ''}`} data-part={q.id} style={{ left: pc(q.x, 30), top: pc(q.y, 20), width: pc(q.w, 30), height: pc(q.h, 20) }} onPointerDown={(e) => down(e, q, q.id)}>
          {q.sizable && <i title="Drag to resize" data-part="size" onPointerDown={(e) => down(e, q, 'size')} />}</span>)}
      </div>
      {error && <p className="note error">{error}</p>}
      <p className="hint">{view === 'title' ? 'Drag the name and the menu up or down.' : 'Drag the box to move it, or its corner to change the size.'} This picture comes from the game’s own code.</p>
      <button type="button" className="primary" onClick={() => play({ kind: 'start' })}>▶ Play from start</button>
    </section>
  </main>
}
