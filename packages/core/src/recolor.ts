/** Colours of a picture that are replaced in the project, while its file stays as it is. */
import { convertPicture, convertSheet, convertSprite, hex15, pixelsToRgba, toPixels, type Pixels, type Rgba } from './image.ts'
import type { Asset, ColorChange, PictureAsset, SheetAsset, SpriteAsset, TilesetAsset } from './model.ts'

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
/** The picture as the GBA has it, before any colours are replaced. The palettes of tiles are made for each map, so a tileset
 *  has its own colours. Sizes may differ: pictures fill the screen. */
export function beforeRecolor(a: Recolorable, img: Rgba): { pixels: Pixels; width: number } {
  if (a.kind === 'picture') return { pixels: convertPicture(img, a.colors, a.dither, cycleColors(a)).preview, width: 240 }
  if (a.kind === 'sheet') return { pixels: convertSheet(img, a.frameWidth, a.frameHeight).preview, width: img.width }
  if (a.kind === 'tileset') return { pixels: toPixels(img, true), width: img.width }
  const c = convertSprite(img, a.dither), pixels = new Int32Array(img.width * img.height) // without the margin to whole tiles
  for (let y = 0; y < img.height; y++) pixels.set(c.preview.subarray(y * c.width, y * c.width + img.width), y * img.width)
  return { pixels, width: img.width }
}
/** The picture with its new colours; the picture itself if none are replaced. */
export function recolored(a: Asset, img: Rgba): Rgba {
  if (!recolorable(a) || !a.recolor?.length) return img
  const { pixels, width } = beforeRecolor(a, img), turn = recoloring(a.recolor)
  return pixelsToRgba(pixels.map((c) => (c < 0 ? c : turn(c))), width)
}
