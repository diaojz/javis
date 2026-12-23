/** Critically damped spring, solved exactly: reaches its target without overshoot, and can be redirected at any moment. */
export class Spring {
  v = 0; x: number; to: number; w: number
  constructor(x = 0, w = 8) { this.x = this.to = x; this.w = w }
  step(dt: number, w = this.w) {
    const d = this.x - this.to, e = Math.exp(-w * dt), t = (this.v + w * d) * dt
    this.v = (this.v - w * t) * e
    this.x = this.to + (d + t) * e
    return this.x
  }
  jump(x: number) { this.x = this.to = x; this.v = 0 }
}
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const smooth = (v: number) => { v = clamp(v); return v * v * (3 - 2 * v) }
/** Stable pseudo-random number for an index, so the same memories always grow the same tree. */
export const hash = (i: number) => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v) }
