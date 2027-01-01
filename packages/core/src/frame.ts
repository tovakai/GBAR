/** Frames of windows from a picture of 24×24 pixels: three by three blocks of 8. Corners stay
 *  as they are, edges repeat, and the middle is filled with the box colour. */
import { hex15, rgb15, type Rgba } from './image.ts'
import type { Theme } from './model.ts'

export const FRAME_SIZE = 24
/** Edges may be this thick; names, options and the timer start right behind. */
export const FRAME_EDGE = 4
/** Palette entries free for colours of the picture; mirrors text.c. */
export const FRAME_COLORS = [4, 12, 13, 15]
export interface FrameData {
  /** Palette index per pixel, 24×24. */
  pixels: number[]
  /** 15-bit colours for FRAME_COLORS. */
  colors: number[]
  /** Pixels from the side that corners and edges take up. */
  inset: number
  /** Thickness of the top and bottom edge. */
  edge: number
  problems: string[]
  /** The single colour of the middle, if it is not the box colour. */
  middle: string | null
}
export function convertFrame(img: Rgba, t: Theme): FrameData {
  const N = FRAME_SIZE, problems: string[] = []
  if (img.width !== N || img.height !== N) throw new Error(`A frame must be 24×24 pixels, three by three blocks of 8; this picture is ${img.width}×${img.height}`)
  const at = (i: number) => (img.data[i * 4 + 3]! < 128 ? -1 : rgb15(img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!))
  const px = Array.from({ length: N * N }, (_, i) => at(i)), inner = (i: number) => { const x = i % N, y = Math.floor(i / N); return x >= 8 && x < 16 && y >= 8 && y < 16 }
  const mid = new Set(px.filter((_, i) => inner(i))), center = mid.size === 1 ? [...mid][0]! : null, box = hex15(t.box)
  const middle = center !== null && center >= 0 && center !== box ? `#${[0, 1, 2].map((k) => { const v = (center >> (5 * k)) & 31; return ((v << 3) | (v >> 2)).toString(16).padStart(2, '0') }).join('')}` : null
  if (mid.size > 1) problems.push('The middle of the frame has a pattern; windows are filled with the box colour instead')
  else if (middle) problems.push('The middle of the frame has another colour than the box. Take it over in Interface, or change one of them')
  // The colour of the middle means "box", so that a frame fits its window in any theme.
  const known = new Map([[hex15(t.selection), 7], [hex15(t.accent), 6], [hex15(t.outline), 5], [hex15(t.shadow), 3], [hex15(t.text), 2], [box, 1], ...(center !== null && center >= 0 ? [[center, 1] as [number, number]] : []), [-1, 0]])
  const seen = new Map<number, number>(); px.forEach((c, i) => { if (!inner(i) && !known.has(c)) seen.set(c, (seen.get(c) ?? 0) + 1) })
  const colors = [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, FRAME_COLORS.length).map((c) => c[0])
  if (seen.size > colors.length) problems.push(`The frame has ${seen.size} colours besides those of the interface; ${FRAME_COLORS.length} are possible. The rarest were replaced by similar ones`)
  colors.forEach((c, i) => known.set(c, FRAME_COLORS[i]!))
  const all = [...known].filter(([c]) => c >= 0), dist = (a: number, b: number) => [0, 5, 10].reduce((s, k) => s + (((a >> k) & 31) - ((b >> k) & 31)) ** 2, 0)
  const pixels = px.map((c, i) => (inner(i) ? 1 : known.get(c) ?? all.reduce((a, b) => (dist(b[0], c) < dist(a[0], c) ? b : a))[1]))
  let inset = 0, side = 0, edge = 0
  pixels.forEach((v, i) => {
    if (v === 1) return
    const x = i % N, y = Math.floor(i / N), fromSide = x < 8 ? x + 1 : x >= 16 ? N - x : 0, fromTop = y < 8 ? y + 1 : y >= 16 ? N - y : 0
    if (y >= FRAME_EDGE && y < N - FRAME_EDGE) inset = Math.max(inset, fromSide) // options begin below the top edge
    if (y >= 8 && y < 16) side = Math.max(side, fromSide); if (x >= 8 && x < 16) edge = Math.max(edge, fromTop)
  })
  if (Math.max(side, edge) > FRAME_EDGE) problems.push(`An edge of the frame is ${Math.max(side, edge)} pixels thick; text and menus cover what is more than ${FRAME_EDGE} pixels from the outside`)
  return { pixels, colors, inset, edge, problems, middle }
}
/** The nine blocks as 4-bit tiles, left to right and top to bottom. */
export function frameTiles(f: FrameData): number[] {
  const out: number[] = []
  for (let b = 0; b < 9; b++) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x += 2) { const i = (Math.floor(b / 3) * 8 + y) * FRAME_SIZE + (b % 3) * 8 + x; out.push(f.pixels[i]! | (f.pixels[i + 1]! << 4)) }
  return out
}
/** The double line in the colours of the theme, to draw on. */
export function frameTemplate(t: Theme): Rgba {
  const N = FRAME_SIZE, data = new Uint8Array(N * N * 4)
  for (let i = 0; i < N * N; i++) { const x = i % N, y = Math.floor(i / N), d = Math.min(x, y, N - 1 - x, N - 1 - y), c = d === 0 ? t.outline : d === 1 ? t.border : t.box; data.set([1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)).concat(255), i * 4) }
  return { width: N, height: N, data }
}
/** A window of this many blocks, as the game draws it. */
export function framePicture(f: FrameData, t: Theme, cols: number, rows: number): Rgba {
  const N = FRAME_SIZE, width = cols * 8, height = rows * 8, data = new Uint8Array(width * height * 4), own = new Map(FRAME_COLORS.map((k, i) => [k, f.colors[i] ?? 0])), pal = [0, t.box, t.text, t.shadow, 0, t.outline, t.accent, t.selection]
  const from = (v: number, n: number) => { const b = v >> 3; return (b === 0 ? 0 : b === n - 1 ? 16 : 8) + (v & 7) }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = f.pixels[from(y, rows) * N + from(x, cols)]!; if (!v) continue
    const c = own.get(v) ?? hex15(pal[v] as string); data.set([0, 5, 10].map((k) => { const q = (c >> k) & 31; return (q << 3) | (q >> 2) }).concat(255), (y * width + x) * 4)
  }
  return { width, height, data }
}
