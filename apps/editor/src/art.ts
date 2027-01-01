/** Decoded and converted images for display, cached per file content. */
import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_THEME, beforeRecolor, convertFrame, framePicture, type Theme, BUILTIN, Face, convertFont, type FontAsset, type FontData, convertPicture, convertSheet, convertSprite, cycleColors, decodePng, encodePng, pixelsToRgba, recolored, squeeze, toPixels, type Asset, type Pixels, type Rgba } from '@reverie/core'
import { readAsset, useProject, useStore } from './store.ts'

/** What an image becomes. `before` has the colours from before any are replaced, and `palette` lists them. */
export interface Converted { before: { pixels: Pixels; width: number } | null; image: Rgba; info: string; palette: number[] }
export function convertAsset(a: Asset, img: Rgba, theme: Theme = DEFAULT_THEME, only?: number[]): Converted {
  const made = (pixels: Pixels, width: number, palette: number[], info: string): Converted => ({ before: { pixels, width }, image: pixelsToRgba(pixels, width), palette, info })
  if (a.kind === 'frame') { const f = convertFrame(img, theme); return { before: null, image: framePicture(f, theme, 12, 5), palette: f.colors, info: `${f.colors.length} of 4 own colours` } }
  if (a.kind === 'picture') { const c = convertPicture(img, a.colors, a.dither, cycleColors(a), only); return made(c.preview, 240, c.palette.slice(1), `${c.palette.length - 1} colours · ${c.nTiles} unique tiles · ${((Math.min(c.tiles.length, squeeze(c.tiles).length) + 1200 + 480) / 1024).toFixed(1)} KiB`) }
  if (a.kind === 'sprite') { const c = convertSprite(img, a.dither, only); return made(c.preview, c.width, c.palette.slice(1), `${c.palette.length - 1} of 15 colours · ${c.nTiles} of 192 tiles · ${c.pieces.length} hardware objects · ${(c.tiles.length / 1024).toFixed(1)} KiB`) }
  if (a.kind === 'sheet') { const c = convertSheet(img, a.frameWidth, a.frameHeight, only); return made(c.preview, img.width, c.palette.slice(1), `${c.palette.length - 1} of 15 colours · ${c.frames} frames × ${c.directions} directions · ${(c.tiles.length / 1024).toFixed(1)} KiB`) }
  const pixels = a.kind === 'tileset' ? beforeRecolor(a, img, only).pixels : toPixels(img, true), count = new Map<number, number>(); for (const c of pixels) if (c >= 0) count.set(c, (count.get(c) ?? 0) + 1)
  return made(pixels, img.width, [...count].sort((x, y) => y[1] - x[1] || x[0] - y[0]).map((x) => x[0]), `${Math.floor(img.width / 16) * Math.floor(img.height / 16)} blocks of 16×16 · palettes are assigned per map`)
}
/** The image of an asset with the colours it has in the game. */
export function useArt(a: Asset | undefined): Rgba | null {
  const img = useImage(a?.file), palettes = useProject().meta.palettes
  return useMemo(() => { if (!a || !img) return null; try { return recolored(a, img, palettes) } catch { return img } }, [a, img, palettes])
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
/** Canvases for several assets at once, keyed by id, with the colours they have in the game; fills in as they load. */
export function useCanvases(assets: (Asset | undefined)[]): Map<string, HTMLCanvasElement> {
  const palettes = useProject().meta.palettes, list = assets.filter((a) => a !== undefined), [map, setMap] = useState(new Map<string, HTMLCanvasElement>()), key = JSON.stringify(list.map((a) => [{ ...a, name: '' }, 'palette' in a && palettes.find((x) => x.id === a.palette)]))
  useEffect(() => {
    let live = true
    void Promise.all(list.map(async (a) => { try { const img = decodePng(await readAsset(a.file)); let now = img; try { now = recolored(a, img, palettes) } catch { /* the compiler says why */ } return [a.id, toCanvas(now)] as const } catch { return null } }))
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
