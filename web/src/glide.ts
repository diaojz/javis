/** The cursor between two readings. The camera answers late and only some 30 times a second, the screen draws 60 times or more:
 *  a moving cursor therefore runs slightly ahead of the last reading, a resting one stays exactly where it is. Pure: no DOM. */
export const LEAD = {
  /** Made up for at most (s), and how much of it is there even right after a reading. */
  most: 0.065, base: 0.028,
  /** Below the first speed (px/s) nothing is guessed, from the second on everything. */
  slow: 90, fast: 500,
  /** How closely the picture follows, per second. */
  follow: 42,
}
export class Glide {
  x = 0; y = 0
  private to = { x: 0, y: 0 }; private v = { x: 0, y: 0 }; private t = 0

  jump(x: number, y: number, t: number) { this.x = x; this.y = y; this.to = { x, y }; this.v = { x: 0, y: 0 }; this.t = t }
  /** A new reading. `free`: the hand moves the cursor; otherwise it is being held and nothing may be guessed. */
  aim(x: number, y: number, t: number, free = true) {
    const dt = Math.max(0.008, (t - this.t) / 1000), vx = (x - this.to.x) / dt, vy = (y - this.to.y) / dt
    // Stopping or turning round counts at once, or the cursor would shoot past its goal.
    const k = !free || dt > 0.2 ? 0 : 0.6, braking = vx * this.v.x + vy * this.v.y <= 0 || Math.hypot(vx, vy) < Math.hypot(this.v.x, this.v.y) * 0.6
    this.v = k ? braking ? { x: vx, y: vy } : { x: this.v.x + (vx - this.v.x) * k, y: this.v.y + (vy - this.v.y) * k } : { x: 0, y: 0 }
    this.to = { x, y }; this.t = t
  }
  /** Draw a frame. `pull`: something the cursor rests on, which beats the hand. */
  step(t: number, dt: number, pull: { x: number; y: number } | null = null) {
    const n = Math.hypot(this.v.x, this.v.y), s = Math.min(1, Math.max(0, (n - LEAD.slow) / (LEAD.fast - LEAD.slow))), age = Math.max(0, (t - this.t) / 1000)
    // No news for longer than two readings: whatever it was doing, it is not known to go on.
    const lead = age > 0.12 ? 0 : Math.min(LEAD.most, age + LEAD.base) * s, k = 1 - Math.exp(-dt * LEAD.follow)
    const x = pull ? pull.x : this.to.x + this.v.x * lead, y = pull ? pull.y : this.to.y + this.v.y * lead
    this.x += (x - this.x) * k; this.y += (y - this.y) * k
  }
}
