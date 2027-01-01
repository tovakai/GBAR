/** Decoded and converted images for display, cached per file content. */
import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_THEME, convertFrame, framePicture, type Theme, BUILTIN, Face, convertFont, type FontAsset, type FontData, convertPicture, convertSheet, convertSprite, decodePng, encodePng, hex15, pixelsToRgba, toPixels, type Asset, type Rgba } from '@reverie/core'
import { readAsset, useProject, useStore } from './store.ts'

/** Colours of an image that have to stay exactly as they are. */
export const cycleColors = (a: Asset): number[] => ((a.kind === 'picture' || a.kind === 'tileset') && a.cycles ? a.cycles.flatMap((g) => g.colors.map(hex15)) : [])
export interface Converted { image: Rgba; info: string; palette: number[] }
export function convertAsset(a: Asset, img: Rgba, theme: Theme = DEFAULT_THEME): Converted {
  if (a.kind === 'frame') { const f = convertFrame(img, theme); return { image: framePicture(f, theme, 12, 5), palette: f.colors, info: `${f.colors.length} of 4 own colours` } }
  if (a.kind === 'picture') { const c = convertPicture(img, a.colors, a.dither, cycleColors(a)); return { image: pixelsToRgba(c.preview, 240), palette: c.palette.slice(1), info: `${c.palette.length - 1} colours · ${c.nTiles} unique tiles · ${((c.tiles.length + 1200 + 480) / 1024).toFixed(1)} KiB` } }
  if (a.kind === 'sprite') { const c = convertSprite(img, a.dither); return { image: pixelsToRgba(c.preview, c.width), palette: c.palette.slice(1), info: `${c.palette.length - 1} of 15 colours · ${c.nTiles} of 192 tiles · ${c.pieces.length} hardware objects · ${(c.tiles.length / 1024).toFixed(1)} KiB` } }
  if (a.kind === 'sheet') { const c = convertSheet(img, a.frameWidth, a.frameHeight); return { image: pixelsToRgba(c.preview, img.width), palette: c.palette.slice(1), info: `${c.palette.length - 1} of 15 colours · ${c.frames} frames × ${c.directions} directions · ${(c.tiles.length / 1024).toFixed(1)} KiB` } }
  return { image: pixelsToRgba(toPixels(img, true), img.width), palette: [], info: `${Math.floor(img.width / 16) * Math.floor(img.height / 16)} blocks of 16×16 · palettes are assigned per map` }
}
export function useImage(file: string | undefined): Rgba | null {
  const [img, setImg] = useState<Rgba | null>(null), result = useStore((s) => s.result)
  useEffect(() => { let live = true; setImg((x) => (file ? x : null)); if (file) readAsset(file).then((b) => { const d = decodePng(b); if (live) setImg(d) }).catch(() => { if (live) setImg(null) }); return () => { live = false } }, [file, result])
  return img
}
export function toCanvas(img: Rgba): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0)
  return c
}
/** The font of an asset, or why it cannot be used. Null while it loads. */
export function useFont(a: FontAsset | undefined): FontData | string | null {
  const [font, setFont] = useState<FontData | string | null>(null), result = useStore((s) => s.result)
  useEffect(() => { let live = true; if (a) readAsset(a.file).then((b) => convertFont(a, b)).catch((e: Error) => e.message).then((f) => { if (live) setFont(f) }); return () => { live = false } }, [a, result])
  return a ? font : BUILTIN
}
/** The game's font, for working out line breaks; the built-in one until it has loaded. */
export function useFace(): Face {
  const p = useProject(), a = p.assets.find((x) => x.id === p.meta.font), f = useFont(a?.kind === 'font' ? a : undefined)
  return useMemo(() => new Face(f && typeof f !== 'string' ? f : BUILTIN), [f])
}
/** Canvases for several files at once, keyed by file; fills in as they load. */
export function useCanvases(files: string[]): Map<string, HTMLCanvasElement> {
  const [map, setMap] = useState(new Map<string, HTMLCanvasElement>()), key = files.join('|')
  useEffect(() => {
    let live = true
    void Promise.all(key.split('|').filter(Boolean).map(async (f) => { try { return [f, toCanvas(decodePng(await readAsset(f)))] as const } catch { return null } }))
      .then((l) => { if (live) setMap(new Map(l.filter((x) => x !== null))) })
    return () => { live = false }
  }, [key])
  return map
}
/** Accepts whatever the browser can decode; stores PNG. */
export async function importFile(f: File): Promise<{ png: Uint8Array; img: Rgba }> {
  const bytes = new Uint8Array(await f.arrayBuffer())
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { png: bytes, img: decodePng(bytes) }
  const bmp = await createImageBitmap(f).catch(() => { throw new Error(`${f.name} is not an image this computer can read`) })
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
  const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0)
  const img = { width: c.width, height: c.height, data: new Uint8Array(g.getImageData(0, 0, c.width, c.height).data) }
  return { png: encodePng(img), img }
}
