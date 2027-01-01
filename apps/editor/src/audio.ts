/** Plays what the simulator has mixed. One short buffer per animation frame,
 *  joined on exact sample positions so that no seam is heard. */
const RATE = 18157, DELAY = 0.06
let ctx: AudioContext | null = null
function context(): AudioContext | null {
  try { ctx ??= new AudioContext({ sampleRate: RATE }) } catch { return null }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return ctx
}
export class Speaker {
  private parts: { left: Int8Array; right: Int8Array }[] = []
  private next = 0
  private out: GainNode | null = null
  private volume: () => number
  constructor(volume: () => number = () => 1) { this.volume = volume }
  push(a: { left: Int8Array; right: Int8Array }) { if (a.left.length) this.parts.push(a) }
  flush() {
    const n = this.parts.reduce((k, a) => k + a.left.length, 0), parts = this.parts
    if (!n) return
    this.parts = []
    const c = context(); if (!c || c.state !== 'running') return
    if (!this.out) { this.out = c.createGain(); this.out.connect(c.destination) }
    this.out.gain.value = this.volume()
    const now = c.currentTime
    if (this.next > now + 0.25) return // the preview runs ahead of the sound card: skip a little
    if (this.next < now + 0.005) this.next = Math.ceil((now + DELAY) * c.sampleRate) / c.sampleRate
    const b = c.createBuffer(2, n, RATE); let at = 0
    for (const a of parts) { b.copyToChannel(Float32Array.from(a.left, (v) => v / 128), 0, at); b.copyToChannel(Float32Array.from(a.right, (v) => v / 128), 1, at); at += a.left.length }
    const s = c.createBufferSource(); s.buffer = b; s.connect(this.out); s.start(this.next)
    this.next += n / RATE
  }
  close() { this.out?.disconnect(); this.out = null; this.parts = [] }
}
