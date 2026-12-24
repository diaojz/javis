import { clamp, smooth } from './spring.ts'

/** Where the way from the planet to the tree may rest: in orbit, at the shore in front of the seed, under the grown tree. */
export const LAND = 0.6
export const STOPS = [0, LAND, 1] as const
/** How far one e-fold of spreading the hands carries. One wide pull is one leg of the way. */
const GAIN = 0.44

/** The way itself, as one number that can run in both directions. Pure: no DOM, no Three.js.
 *  While somebody pulls, it follows them; left alone it glides on to the next place where it can rest. */
export class Voyage {
  p = 0; v = 0
  /** The stop it is heading for when nobody pulls. */
  dest: number = 0
  pulling = false
  private to = 0; private push = 0; private rest = 0; private fast = false

  /** f < 1: closer, like every zoom. */
  zoom(f: number) {
    const d = clamp(-Math.log(f) * GAIN, -0.12, 0.12)
    if (!this.pulling) { this.pulling = true; this.push = 0; this.to = this.p }
    // The wish never runs far ahead of the picture, so a wild wheel cannot tear it along.
    this.push += d; this.rest = 0; this.fast = false; this.to = clamp(clamp(this.to + d, this.p - 0.22, this.p + 0.22))
  }
  /** On to the next stop; asked again on the way, to the one after it. */
  onward() { this.pulling = false; this.fast = false; const from = Math.max(this.dest, this.p); this.dest = STOPS.find(s => s > from + 0.004) ?? 1 }
  /** Straight to the tree. */
  skip() { this.pulling = false; this.dest = 1; this.fast = true }
  /** All the way back up. */
  leave() { this.pulling = false; this.dest = 0; this.fast = false }
  jump(p: number) { this.p = this.dest = this.to = p; this.v = 0; this.pulling = false }
  get still() { return !this.pulling && this.p === this.dest }

  step(dt: number, held = false) {
    if (this.pulling && !held && (this.rest += dt) > 0.32) {
      this.pulling = false
      // A real pull carries on to the next stop in its direction; a twitch falls back to where it was going.
      if (Math.abs(this.push) > 0.045) this.dest = this.push > 0 ? STOPS.find(s => s > this.p - 0.004) ?? 1 : [...STOPS].reverse().find(s => s < this.p + 0.004) ?? 0
    }
    if (this.still) return this.p
    const goal = this.pulling ? this.to : this.dest, cruise = this.fast ? 0.62 : this.p > LAND - 0.01 ? 0.062 : 0.105
    const top = this.pulling ? 0.4 : cruise, k = this.pulling || this.fast ? 4.5 : 1.5
    const wish = clamp((goal - this.p) * k, -top, top)
    this.v += (wish - this.v) * (1 - Math.exp(-dt * (this.pulling || this.fast ? 8 : 2.6)))
    this.p = clamp(this.p + this.v * dt)
    if (!this.pulling && Math.abs(goal - this.p) < 0.0008 && Math.abs(this.v) < 0.004) { this.p = this.dest; this.v = 0 }
    return this.p
  }
}

/** A smooth line through [position, value] points that never overshoots them. */
export function curve(keys: [number, number][]) {
  const n = keys.length, s = keys.slice(1).map((k, i) => (k[1] - keys[i][1]) / (k[0] - keys[i][0]))
  const m = keys.map((_, i) => i === 0 || i === n - 1 ? 0 : s[i - 1] * s[i] <= 0 ? 0 : 2 / (1 / s[i - 1] + 1 / s[i]))
  if (n > 1) { m[0] = s[0]; m[n - 1] = s[n - 2] }
  return (x: number) => {
    let i = 0
    while (i < n - 2 && x > keys[i + 1][0]) i++
    const h = keys[i + 1][0] - keys[i][0], t = clamp((x - keys[i][0]) / h), a = t * t * t, b = t * t
    return (2 * a - 3 * b + 1) * keys[i][1] + (a - 2 * b + t) * h * m[i] + (3 * b - 2 * a) * keys[i + 1][1] + (a - b) * h * m[i + 1]
  }
}

/** The flight, as functions of the way. `far` counts e-folds of distance: every step looks equally long to the eye. */
export const flight = {
  far: curve([[0, Math.log(11200 / 7)], [0.34, 4.1], [LAND, Math.log(17 / 7)], [1, 0]]),
  yaw: curve([[0, -1.2], [0.34, -0.72], [LAND, -0.3], [1, 0]]),
  pitch: curve([[0, 0.42], [0.2, 0.72], [0.36, 0.62], [LAND, 0.0], [1, 0]]),
  /** How much the eye rests on the middle of the planet instead of on the place where the tree stands. */
  whole: (p: number) => 1 - smooth(p / 0.3),
  lift: curve([[0, 0], [0.36, 0], [LAND, 1.9], [1, 0]]),
  /** 0..1: how much of the tree has unfolded. */
  grown: (p: number, suit = false) => { const k = clamp((p - LAND - 0.015) / (1 - LAND - 0.03)); return suit ? clamp((k - 0.5) / 0.5) : k },
  /** From here on the armour stands at the shore. */
  stands: LAND - 0.09,
  /** 0..1: from the whole armour to its face. Nothing moves until the way has really left the shore. */
  near: (p: number) => smooth((p - LAND - 0.03) / (1 - LAND - 0.07)),
}
