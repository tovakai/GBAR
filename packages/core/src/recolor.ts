/** Colours of a picture that are replaced in the project, while its file stays as it is. */
import { buildShared, convertPicture, convertSheet, convertSprite, cover, hex15, mapToPalette, pixelsToRgba, toPixels, type Pixels, type Rgba } from './image.ts'
import type { Asset, ColorChange, PictureAsset, SharedPalette, SheetAsset, SpriteAsset, TilesetAsset } from './model.ts'

export type Recolorable = PictureAsset | SpriteAsset | SheetAsset | TilesetAsset
export const recolorable = (a: Asset): a is Recolorable => a.kind === 'picture' || a.kind === 'sprite' || a.kind === 'sheet' || a.kind === 'tileset'
/** A colour of the GBA the way it is written in the project. */
export const hexOf15 = (c: number): string => `#${[c, c >> 5, c >> 10].map((v) => (((v & 31) << 3) | ((v & 31) >> 2)).toString(16).padStart(2, '0')).join('')}`
/** The colours that have to stay exactly as they are. */
export const cycleColors = (a: Asset): number[] => ((a.kind === 'picture' || a.kind === 'tileset') && a.cycles ? a.cycles.flatMap((g) => g.colors.map(hex15)) : [])

/** What every colour turns into. */
export function recoloring(list: ColorChange[] | undefined): (c: number) => number {
  const to = new Map((list ?? []).map((x) => [hex15(x.from), hex15(x.to)]))
  return to.size ? (c) => to.get(c) ?? c : (c) => c
}
/** The most colours a shared palette can have, as many as a picture. */
export const PALETTE_COLORS = 239
/** What an asset may use, if it shares a palette that has colours, and what its colours turn into. Its own changes come first. */
export interface ColorLook { only?: number[]; turn(c: number): number }
export function lookOf(a: Recolorable, palettes: SharedPalette[]): ColorLook {
  const s = a.palette ? palettes.find((x) => x.id === a.palette) : undefined
  return { ...(s?.colors.length && { only: [...new Set(s.colors.map(hex15))] }), turn: recoloring([...(s?.recolor ?? []), ...(a.recolor ?? [])]) }
}
/** The picture as the GBA has it, before any colours are replaced. The palettes of tiles are made for each map, so a tileset
 *  has its own colours. Sizes may differ: pictures fill the screen. */
export function beforeRecolor(a: Recolorable, img: Rgba, only?: number[]): { pixels: Pixels; width: number } {
  if (a.kind === 'picture') return { pixels: convertPicture(img, a.colors, a.dither, cycleColors(a), only).preview, width: 240 }
  if (a.kind === 'sheet') return { pixels: convertSheet(img, a.frameWidth, a.frameHeight, only).preview, width: img.width }
  if (a.kind === 'tileset') {
    const px = toPixels(img, true); if (!only) return { pixels: px, width: img.width }
    const keep = new Set(cycleColors(a)), pal = [...only].sort((x, y) => x - y), near = mapToPalette(px, img.width, pal, false)
    return { pixels: px.map((c, i) => (c < 0 || keep.has(c) ? c : pal[near[i]! - 1]!)), width: img.width }
  }
  const c = convertSprite(img, a.dither, only), pixels = new Int32Array(img.width * img.height) // without the margin to whole tiles
  for (let y = 0; y < img.height; y++) pixels.set(c.preview.subarray(y * c.width, y * c.width + img.width), y * img.width)
  return { pixels, width: img.width }
}
/** Whether the colours in the game depend on more than the picture. */
export const isRecolored = (a: Asset, palettes: SharedPalette[]): a is Recolorable => recolorable(a) && (!!a.recolor?.length || !!palettes.find((s) => s.id === a.palette)?.colors.length)
/** The picture with its colours in the game; the picture itself if none are changed. */
export function recolored(a: Asset, img: Rgba, palettes: SharedPalette[]): Rgba {
  if (!isRecolored(a, palettes)) return img
  const { only, turn } = lookOf(a, palettes), { pixels, width } = beforeRecolor(a, img, only)
  return pixelsToRgba(pixels.map((c) => (c < 0 ? c : turn(c))), width)
}
/** The colours that suit several pictures best. */
export function sharedColors(list: { asset: Recolorable; img: Rgba }[], max: number): string[] {
  const pictures = list.map(({ asset: a, img }) => { const keep = new Set(cycleColors(a)); return (a.kind === 'picture' ? toPixels(cover(img, 240, 160), false) : toPixels(img, true)).map((c) => (keep.has(c) ? -1 : c)) })
  return buildShared(pictures, Math.max(1, Math.min(PALETTE_COLORS, max))).map(hexOf15)
}
