/** Paths of figures on maps. Points are relative to the place of the object, so a path moves along with it. */
import type { MapObject, ObjectPath, PathPoint } from './model.ts'

/** The points, with a corner wherever the next one is not straight ahead: first sideways, then up or down. */
export function cornersOf(path: ObjectPath): PathPoint[] {
  const out: PathPoint[] = [], n = path.points.length
  path.points.forEach((a, i) => {
    out.push(a); const b = i + 1 < n ? path.points[i + 1]! : path.mode === 'circle' ? path.points[0]! : a
    if (a.x !== b.x && a.y !== b.y) out.push({ x: b.x, y: a.y })
  })
  return out
}
/** Every cell of the map the figure walks over, in order. A circle ends where it began. */
export function cellsOf(o: Pick<MapObject, 'x' | 'y'>, path: ObjectPath): [number, number][] {
  const l = cornersOf(path), out: [number, number][] = []; if (path.mode === 'circle' && l.length > 1) l.push(l[0]!)
  l.forEach((b, i) => {
    const a = l[i - 1]; if (!a) { out.push([o.x + b.x, o.y + b.y]); return }
    const n = Math.abs(b.x - a.x) + Math.abs(b.y - a.y), dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y)
    for (let k = 1; k <= n; k++) out.push([o.x + a.x + dx * k, o.y + a.y + dy * k])
  })
  return out
}
/** The corners of a shortest way between two cells, without the first cell. Straight on if there is no way around the walls. */
export function wayBetween(from: [number, number], to: [number, number], width: number, height: number, wall: (x: number, y: number) => boolean): [number, number][] {
  const came = new Map<number, number>(), key = (x: number, y: number) => y * width + x, goal = key(...to), start = key(...from), queue = [start]; came.set(start, start)
  for (let i = 0; i < queue.length && !came.has(goal); i++) {
    const k = queue[i]!, x = k % width, y = Math.floor(k / width), d = k - came.get(k)!, steps: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    steps.sort((a, b) => Number(key(b[0], b[1]) === d) - Number(key(a[0], a[1]) === d)) // rather straight on than around a corner
    for (const [dx, dy] of steps) { const nx = x + dx, ny = y + dy, n = key(nx, ny); if (nx < 0 || ny < 0 || nx >= width || ny >= height || came.has(n) || (wall(nx, ny) && n !== goal)) continue; came.set(n, k); queue.push(n) }
  }
  if (!came.has(goal)) return from[0] !== to[0] && from[1] !== to[1] ? [[to[0], from[1]], to] : [to]
  const cells: [number, number][] = []; for (let k = goal; ; k = came.get(k)!) { cells.unshift([k % width, Math.floor(k / width)]); if (k === start) break }
  return cells.slice(1).filter((c, i, l) => { const a = i ? l[i - 1]! : cells[0]!, b = l[i + 1]; return !b || b[0] - c[0] !== c[0] - a[0] || b[1] - c[1] !== c[1] - a[1] })
}
