/** A part of a long list, drawn only while it is near the visible area. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export const CHUNK = 40
/** `height`: what it takes up, as well as can be told beforehand. `keep`: drawn wherever it is. `busy`: nothing may disappear now. */
export function Chunk({ height, keep, busy, children }: { height: number; keep: boolean; busy(): boolean; children(): ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), [near, setNear] = useState(false), seen = useRef<{ height: number; real: number } | null>(null), shown = near || keep
  useEffect(() => {
    const e = ref.current!, watch = new IntersectionObserver((l) => { const now = l.at(-1)!.isIntersecting; if (now || !busy()) setNear(now) }, { root: e.closest('.eventlist'), rootMargin: '800px 0px' })
    watch.observe(e); return () => watch.disconnect()
  }, [])
  useLayoutEffect(() => { if (shown) seen.current = { height, real: ref.current!.getBoundingClientRect().height } })
  return <div ref={ref} className="chunk" style={shown ? undefined : { height: seen.current?.height === height ? seen.current.real : height }}>{shown && children()}</div>
}
