/** Blocks of a tileset that run through several pictures by themselves. */
import type { TileAnimation } from './model.ts'

export const ANIMATION = { pictures: 16, frames: 240, size: 8, /** Different timings and animated 8×8 tiles on one map. */ timings: 8, tiles: 128 }
/** One 16×16 block: it is painted as `blocks[0]`. */
export interface BlockAnimation { blocks: number[]; frames: number }

/** Divides animations that cover several blocks. Throws with what is wrong; `cols` and `count` describe the image. */
export function blockAnimations(list: TileAnimation[], cols: number, count: number): BlockAnimation[] {
  const out: BlockAnimation[] = [], painted = new Map<number, number>()
  list.forEach((a, i) => {
    const what = `animation ${i + 1}`, whole = (v: number, max: number) => Number.isInteger(v) && v >= 1 && v <= max
    if (!whole(a.width, ANIMATION.size) || !whole(a.height, ANIMATION.size)) throw new Error(`${what} must be 1 to ${ANIMATION.size} blocks wide and high`)
    if (!whole(a.frames, ANIMATION.frames)) throw new Error(`${what} must show each picture for 1 to ${ANIMATION.frames} frames`)
    if (a.blocks.length < 2 || a.blocks.length > ANIMATION.pictures) throw new Error(`${what} needs 2 to ${ANIMATION.pictures} pictures`)
    for (const b of a.blocks) if (!Number.isInteger(b) || b < 0 || (b % cols) + a.width > cols || b + (a.height - 1) * cols >= count) throw new Error(`${what} has a picture that reaches beyond the edge of the image`)
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      const blocks = a.blocks.map((b) => b + y * cols + x), before = painted.get(blocks[0]!)
      if (before !== undefined) throw new Error(`animations ${before + 1} and ${i + 1} begin with the same block. Draw the block twice, or remove one of them`)
      painted.set(blocks[0]!, i); out.push({ blocks, frames: a.frames })
    }
  })
  return out
}
