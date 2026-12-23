/** Turns hand landmarks into a pointer with one button: the hand moves it, a pinch presses it. Nothing else is a gesture,
 *  so a relaxed hand can never be misread as a command. Pure: feed it frames with timestamps, get events back.
 *  Works with displacement and real time, never "per frame", so 15 fps and 60 fps cameras feel the same. */
export interface P { x: number; y: number; z?: number }
export type Mode = 'none' | 'point' | 'pinch' | 'drag' | 'zoom'
/** All positions and distances are fractions of the screen, already mirrored: right is right. */
export type GEvent =
  | { t: 'point'; x: number; y: number }
  | { t: 'away' }
  | { t: 'down'; x: number; y: number }
  | { t: 'tap' }
  /** The pinch turned into a drag, or (`two`) both hands pinch. */
  | { t: 'grab'; two: boolean }
  | { t: 'drag'; dx: number; dy: number }
  | { t: 'zoom'; f: number }
  | { t: 'release'; vx: number; vy: number }
  /** Tracking was lost: let go without clicking or throwing. */
  | { t: 'drop' }
export interface Reading {
  mode: Mode
  /** The hand just disappeared; everything is held still for a moment. */
  lost: boolean
  hands: number
  /** The hand is too small in the picture to be read well. */
  far: boolean
  /** How closed the fingers are: 0 open .. 1 pinched. */
  squeeze: number
  cursor: { x: number; y: number } | null
  events: GEvent[]
}

export const TUNE = {
  /** Thumb tip to index tip over palm length. Far apart on purpose, so that a trembling pinch neither clicks twice nor lets go. */
  pinchIn: 0.3, pinchOut: 0.45,
  /** A change of the fingers must last this long (ms): one bad frame is not a click. */
  sure: 30,
  /** The cursor aims with where the hand was this long before the pinch was certain: closing the fingers moves the hand. */
  before: 140,
  /** Movement that makes a pinch a drag, in picture widths. A quick pinch may wobble more, for the first `brisk` ms. */
  drag: 0.025, wobble: 0.05, brisk: 180,
  /** A pinch held longer than this without moving was hesitation, not a click. */
  tap: 1200,
  /** Tracking may drop out this long without breaking anything. */
  lost: 250,
  far: 0.1,
  minCutoff: 1.3, beta: 9,
  /** This part of the camera picture covers the whole screen, so the forearm can stay low and the hand stays in view. */
  left: 0.2, right: 0.8, top: 0.18, bottom: 0.72,
}

/** 1€ filter: steady when slow, no lag when fast. Coordinates are 0..1, hence the large beta. */
export class OneEuro {
  private x = 0; private dx = 0; private t = -1
  private min: number; private beta: number
  constructor(min = TUNE.minCutoff, beta = TUNE.beta) { this.min = min; this.beta = beta }
  next(v: number, t: number) {
    if (this.t < 0) { this.t = t; this.x = v; return v }
    const dt = Math.max(1e-3, (t - this.t) / 1000), k = (hz: number) => 1 / (1 + 1 / (2 * Math.PI * hz * dt))
    this.t = t
    this.dx += ((v - this.x) / dt - this.dx) * k(1)
    this.x += (v - this.x) * k(this.min + this.beta * Math.abs(this.dx))
    return this.x
  }
}

interface Hand {
  seen: number
  /** Unfiltered, for recognising the same hand in the next frame. */
  raw: P
  /** Filtered middle of the index and middle knuckles: fingers can close without moving it much. */
  at: P
  fx: OneEuro; fy: OneEuro
  ratio: number; size: number
  pinched: boolean
  /** Since when the fingers have disagreed with `pinched`; -1 when they agree. */
  turning: number
  /** Was seen open at least once. A hand that arrives closed (holding a cup) must open before it can press. */
  opened: boolean
  trail: { t: number; x: number; y: number }[]
}
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]]
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

export class Recognizer {
  /** Pinch thresholds, personal once calibrated. */
  pinchIn = TUNE.pinchIn; pinchOut = TUNE.pinchOut
  private hands: Hand[] = []
  private lead: Hand | null = null
  private mode: Mode = 'none'
  /** False after a zoom or an interruption, until the fingers have opened: its tail is not the next click. */
  private armed = true
  private lostAt = -1
  private before = -1
  private aspect = 4 / 3
  private from = { t: 0, x: 0, y: 0 }
  private last = { x: 0, y: 0, d: 0 }
  private pin = { x: 0, y: 0 }
  private path: { t: number; dx: number; dy: number }[] = []

  /** Thumb to index over palm length of the first hand, for calibration. */
  get ratio() { return this.hands[0]?.ratio ?? null }
  /** Learn from an open and a closed measurement. False when they are too alike to tell apart. */
  tune(open: number, shut: number) {
    if (!(open - shut > 0.18)) return false
    this.pinchIn = clamp(shut + (open - shut) * 0.25, 0.16, 0.5); this.pinchOut = clamp(shut + (open - shut) * 0.45, this.pinchIn + 0.08, 0.7)
    return true
  }
  reset() { this.hands = []; this.lead = null; this.mode = 'none'; this.armed = true; this.lostAt = -1 }
  /** Something else took over (mouse, keyboard). Do nothing until the fingers have opened. */
  cancel() { if (this.mode !== 'point') this.mode = 'none'; this.armed = false }

  /** raw: picture coordinates 0..1. world: the same hands in metres; the pinch read from it survives a tilted hand. */
  read(t: number, raw: P[][], aspect = 4 / 3, world?: P[][]): Reading {
    this.aspect = aspect
    const out: GEvent[] = []
    this.track(t, raw, world)
    const live = this.hands.filter(h => h.seen === t)

    if (this.mode !== 'none' && (this.mode === 'zoom' ? live.length < 2 : this.lead?.seen !== t)) {
      if (this.lostAt < 0) this.lostAt = t
      if (t - this.lostAt < TUNE.lost) return this.view(live, out, true)
      if (this.mode !== 'point') { out.push({ t: 'drop' }); this.armed = false }
      out.push({ t: 'away' })
      this.mode = 'none'; this.lead = null; this.lostAt = -1
    }
    const returned = this.lostAt >= 0
    this.lostAt = -1
    if (live.every(h => !h.pinched)) this.armed = true
    if (!live.length) return this.view(live, out)

    const both = live.length > 1 && live.every(h => h.pinched && h.opened)
    if (this.mode === 'zoom') {
      if (both) {
        const d = Math.max(0.02, this.gap(live[0].at, live[1].at))
        if (!returned) out.push({ t: 'zoom', f: clamp(this.last.d / d, 0.7, 1.4) })
        this.last.d = d
        return this.view(live, out)
      }
      out.push({ t: 'release', vx: 0, vy: 0 }); this.mode = 'none'; this.armed = false
    } else if (both && this.armed) {
      // The second hand joins: the first pinch was never a click.
      if (this.mode === 'drag') out.push({ t: 'drop' })
      this.mode = 'zoom'; this.last.d = Math.max(0.02, this.gap(live[0].at, live[1].at))
      out.push({ t: 'grab', two: true })
      return this.view(live, out)
    }

    if (this.mode === 'pinch' || this.mode === 'drag') {
      const h = this.lead!
      if (h.pinched) { this.pull(t, h, returned, out); return this.view(live, out) }
      if (this.mode === 'drag') out.push({ t: 'release', ...this.speed(t) })
      else if (t - this.from.t <= TUNE.tap) out.push({ t: 'tap' })
      this.mode = 'none'
    }

    // Whichever hand pinches is the one that means it; otherwise stay with the same hand.
    const able = (h: Hand) => h.pinched && h.opened
    if (!this.lead || this.lead.seen !== t || (this.armed && !able(this.lead) && live.some(able))) this.lead = live.find(able) ?? live[0]
    const h = this.lead
    if (this.armed && able(h)) {
      const was = h.trail.find(p => t - p.t <= TUNE.before) ?? h.trail[0]
      this.mode = 'pinch'; this.pin = { x: was.x, y: was.y }; this.from = { t, x: h.at.x, y: h.at.y }; this.last = { ...this.last, x: h.at.x, y: h.at.y }; this.path = []
      out.push({ t: 'down', ...this.pin })
    } else { this.mode = 'point'; out.push({ t: 'point', ...this.screen(h.at) }) }
    return this.view(live, out)
  }

  /** The fingers are still closed: wait, or drag. */
  private pull(t: number, h: Hand, returned: boolean, out: GEvent[]) {
    const p = h.at
    if (returned) {                                        // carry on from the new place instead of jumping by the distance missed
      this.from.x += p.x - this.last.x; this.from.y += p.y - this.last.y; this.path = []
    } else if (this.mode === 'pinch') {
      if (this.gap(p, this.from) >= (t - this.from.t < TUNE.brisk ? TUNE.wobble : TUNE.drag)) { this.mode = 'drag'; out.push({ t: 'grab', two: false }) }
    } else {
      const dx = (this.last.x - p.x) / (TUNE.right - TUNE.left), dy = (p.y - this.last.y) / (TUNE.bottom - TUNE.top)
      this.pin.x += dx; this.pin.y += dy; this.path.push({ t, dx, dy })
      out.push({ t: 'drag', dx, dy })
    }
    this.last.x = p.x; this.last.y = p.y
  }

  /** Hand speed over the last moments, in screens per second. Zero when it paused before letting go. */
  private speed(t: number) {
    const p = this.path.filter(q => t - q.t <= 140)
    if (p.length < 2) return { vx: 0, vy: 0 }
    const s = Math.max(0.03, (p[p.length - 1].t - p[0].t) / 1000)
    return { vx: p.slice(1).reduce((n, q) => n + q.dx, 0) / s, vy: p.slice(1).reduce((n, q) => n + q.dy, 0) / s }
  }

  private gap(a: P, b: P) { return Math.hypot(a.x - b.x, (a.y - b.y) / this.aspect) }
  private screen(p: P) { return { x: clamp((TUNE.right - p.x) / (TUNE.right - TUNE.left)), y: clamp((p.y - TUNE.top) / (TUNE.bottom - TUNE.top)) } }

  /** Match hands to the previous frame by position: the model's left/right labels flip when hands cross. */
  private track(t: number, raw: P[][], world?: P[][]) {
    const free = [...this.hands]
    const next = raw.slice(0, 2).map((pts, n): Hand => {
      const mid = { x: (pts[5].x + pts[9].x) / 2, y: (pts[5].y + pts[9].y) / 2 }
      let k = -1, best = 0.3
      free.forEach((h, i) => { const d = this.gap(h.raw, mid); if (d < best) { best = d; k = i } })
      // The pinch is judged on unfiltered points: filtering would only delay it.
      const w = world?.[n], q = w ?? pts, d3 = (a: P, b: P) => w ? Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0)) : this.gap(a, b)
      const ratio = d3(q[4], q[8]) / (d3(q[0], q[9]) || 1e-3)
      // A fist also brings thumb and index together, but it is not a pinch.
      const fist = FINGERS.every(([tip, joint]) => d3(q[tip], q[0]) < 0.95 * d3(q[joint], q[0]))
      const old = k >= 0 ? free.splice(k, 1)[0] : null, shut = old?.pinched ? ratio < this.pinchOut : ratio < this.pinchIn && !fist
      const h: Hand = old ?? { seen: 0, raw: mid, at: mid, fx: new OneEuro(), fy: new OneEuro(), ratio, size: 0, pinched: shut, turning: -1, opened: !shut, trail: [] }
      // After a gap the old filter state would drag the hand slowly over to its new place.
      if (old && old.seen !== this.before) { h.fx = new OneEuro(); h.fy = new OneEuro(); h.trail = [] }
      if (shut === h.pinched) h.turning = -1
      else {
        if (h.turning < 0) h.turning = t
        if (t - h.turning >= TUNE.sure) { h.pinched = shut; h.turning = -1 }
      }
      if (!h.pinched) h.opened = true
      h.seen = t; h.raw = mid; h.ratio = ratio; h.size = this.gap(pts[0], pts[9])
      h.at = { x: h.fx.next(mid.x, t), y: h.fy.next(mid.y, t) }
      h.trail.push({ t, ...this.screen(h.at) }); while (h.trail.length > 1 && t - h.trail[0].t > 300) h.trail.shift()
      return h
    })
    this.before = t
    // Keep a missing hand for a moment, so that it is recognised as the same one when it returns.
    this.hands = [...next, ...free.filter(h => t - h.seen <= TUNE.lost)].slice(0, 2)
  }

  private view(live: Hand[], events: GEvent[], lost = false): Reading {
    const h = this.lead, held = this.mode === 'pinch' || this.mode === 'drag'
    return {
      mode: this.mode, lost, hands: live.length, events, far: live.length > 0 && live.every(x => x.size < TUNE.far),
      squeeze: !h ? 0 : h.pinched ? 1 : clamp((0.9 - h.ratio) / (0.9 - this.pinchIn)),
      cursor: held ? { x: clamp(this.pin.x), y: clamp(this.pin.y) } : h && this.mode === 'point' ? this.screen(h.at) : null,
    }
  }
}
