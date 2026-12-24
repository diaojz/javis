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
  /** Where both hands are while they hold the scene between them. */
  pair?: [{ x: number; y: number }, { x: number; y: number }]
  events: GEvent[]
}

export const TUNE = {
  /** Thumb tip to index tip over palm length. Far apart on purpose, so that a trembling pinch neither clicks twice nor lets go. */
  pinchIn: 0.3, pinchOut: 0.45,
  /** A change of the fingers must last this long (ms): one bad frame is not a click. */
  sure: 30,
  /** A quick, deep closing of the fingers is meant, even when the tips do not quite meet: this much, within `dip` ms, to this close above `pinchIn`. */
  dive: 0.35, dip: 260, light: 0.08,
  /** A click ends as soon as the fingers have opened this far from their closest; a drag holds on until `pinchOut`. */
  spring: 0.22,
  /** Closing the fingers moves the hand, so the cursor aims with where the hand was when they began to. No longer ago than this (ms). */
  before: 260,
  /** Movement that makes a pinch a drag, in picture widths. A quick pinch may wobble more, for the first `brisk` ms. */
  drag: 0.025, wobble: 0.05, brisk: 180,
  /** A pinch held longer than this without moving was hesitation, not a click. */
  tap: 1200,
  /** Tracking may drop out this long without breaking anything. */
  lost: 250,
  /** The same while something is being dragged or zoomed: fast hands blur, and losing hold is worse than waiting. */
  hold: 400,
  far: 0.1,
  /** What a pinch had to move before it became a drag is given back at this rate (per second), so that nothing sticks at first and nothing jumps. */
  repay: 14,
  /** Opening the fingers slows the hand. For a throw, the speed shortly before counts too, as long as the hand kept at least this share of it. */
  follow: 0.3,
  minCutoff: 3, beta: 16,
  /** A slow hand moves the cursor by only this share, for precision; from `swift` screens per second on, by all of it. */
  fine: 0.5, swift: 0.6,
  /** This part of the camera picture covers the whole screen, so the forearm can stay low and the hand stays in view. */
  left: 0.2, right: 0.8, top: 0.18, bottom: 0.72,
}

/** How sure the model has to be. Finding a hand stays strict; a hand once found is not given up for one blurred picture. */
export const SURE = { minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.4 }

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
  /** Closest the fingers came in this pinch. */
  low: number
  /** Where the hand points by itself, and where its cursor is. They differ after slow movements and clicks, and meet again while the hand moves. */
  abs: { x: number; y: number }; cur: { x: number; y: number }
  /** Was seen open at least once. A hand that arrives closed (holding a cup) must open before it can press. */
  opened: boolean
  trail: { t: number; x: number; y: number; r: number }[]
}
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]]
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

export class Recognizer {
  /** Pinch thresholds, personal once calibrated. */
  pinchIn = TUNE.pinchIn; pinchOut = TUNE.pinchOut
  /** How much more movement than usual turns the present pinch into a drag. Set after `down`, for things that can only be clicked. */
  firm = 1
  private hands: Hand[] = []
  private lead: Hand | null = null
  private mode: Mode = 'none'
  /** False after a zoom or an interruption, until the fingers have opened: its tail is not the next click. */
  private armed = true
  private lostAt = -1
  private before = -1
  private aspect = 4 / 3
  private from = { t: 0, x: 0, y: 0 }
  private owe = { x: 0, y: 0, t: 0 }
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
      if (t - this.lostAt < (this.mode === 'drag' || this.mode === 'zoom' ? TUNE.hold : TUNE.lost)) return this.view(live, out, true)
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
        const m = this.middle(live)
        if (!returned) {
          out.push({ t: 'zoom', f: clamp(this.last.d / d, 0.7, 1.4) })
          // Both hands going the same way carry the scene along. One hand going alone only zooms: that much of the middle's movement is its doing.
          const mx = this.last.x - m.x, my = m.y - this.last.y, way = Math.hypot(mx, my / this.aspect), own = way > 1e-6 ? Math.max(0, way - Math.abs(d - this.last.d) * 0.55) / way : 0
          if (way * own > 5e-4) { const dx = mx * own / (TUNE.right - TUNE.left), dy = my * own / (TUNE.bottom - TUNE.top); this.path.push({ t, dx, dy }); out.push({ t: 'drag', dx, dy }) }
        } else this.path = []
        this.last = { ...m, d }
        return this.view(live, out)
      }
      out.push({ t: 'release', ...this.speed(t) }); this.mode = 'none'; this.armed = false
    } else if (both && this.armed) {
      // The second hand joins: the first pinch was never a click.
      if (this.mode === 'drag') out.push({ t: 'drop' })
      this.mode = 'zoom'; this.last = { ...this.middle(live), d: Math.max(0.02, this.gap(live[0].at, live[1].at)) }; this.path = []
      out.push({ t: 'grab', two: true })
      return this.view(live, out)
    }

    if (this.mode === 'pinch' || this.mode === 'drag') {
      const h = this.lead!
      if (h.pinched) { this.pull(t, h, returned, out); return this.view(live, out) }
      if (this.mode === 'drag') out.push({ t: 'release', ...this.speed(t) })
      else if (t - this.from.t <= TUNE.tap) out.push({ t: 'tap' })
      this.mode = 'none'
      h.cur = { x: clamp(this.pin.x), y: clamp(this.pin.y) }        // go on from here instead of jumping to the hand
    }

    // Whichever hand pinches is the one that means it; otherwise stay with the same hand.
    const able = (h: Hand) => h.pinched && h.opened
    if (!this.lead || this.lead.seen !== t || (this.armed && !able(this.lead) && live.some(able))) this.lead = live.find(able) ?? live[0]
    const h = this.lead
    if (this.armed && able(h)) {
      const was = this.onset(t, h)
      this.firm = 1; this.mode = 'pinch'; this.pin = { x: was.x, y: was.y }; this.from = { t, x: h.at.x, y: h.at.y }; this.last = { ...this.last, x: h.at.x, y: h.at.y }; this.path = []
      out.push({ t: 'down', ...this.pin })
    } else { this.mode = 'point'; out.push({ t: 'point', ...h.cur }) }
    return this.view(live, out)
  }

  /** The fingers are still closed: wait, or drag. */
  private pull(t: number, h: Hand, returned: boolean, out: GEvent[]) {
    const p = h.at
    if (returned) {                                        // carry on from the new place instead of jumping by the distance missed
      this.from.x += p.x - this.last.x; this.from.y += p.y - this.last.y; this.path = []
    } else if (this.mode === 'pinch') {
      if (this.gap(p, this.from) >= (t - this.from.t < TUNE.brisk ? TUNE.wobble : TUNE.drag) * this.firm) {
        this.mode = 'drag'; out.push({ t: 'grab', two: false })
        this.owe = { x: (this.from.x - p.x) / (TUNE.right - TUNE.left), y: (p.y - this.from.y) / (TUNE.bottom - TUNE.top), t }
      }
    } else {
      let dx = (this.last.x - p.x) / (TUNE.right - TUNE.left), dy = (p.y - this.last.y) / (TUNE.bottom - TUNE.top)
      this.path.push({ t, dx, dy })                       // a throw goes by the hand alone, not by what is given back
      const o = this.owe, k = 1 - Math.exp(-(t - o.t) / 1000 * TUNE.repay)
      dx += o.x * k; dy += o.y * k; o.x -= o.x * k; o.y -= o.y * k; o.t = t
      this.pin.x += dx; this.pin.y += dy
      out.push({ t: 'drag', dx, dy })
    }
    this.last.x = p.x; this.last.y = p.y
  }

  /** Hand speed over the last moments, in screens per second. Zero when it paused before letting go. */
  private speed(t: number) {
    const over = (from: number, to: number) => {
      const p = this.path.filter(q => t - q.t <= from && t - q.t >= to)
      if (p.length < 2) return { vx: 0, vy: 0 }
      const s = Math.max(0.03, (p[p.length - 1].t - p[0].t) / 1000)
      return { vx: p.slice(1).reduce((n, q) => n + q.dx, 0) / s, vy: p.slice(1).reduce((n, q) => n + q.dy, 0) / s }
    }
    const now = over(140, 0), was = over(240, 70), a = Math.hypot(now.vx, now.vy), b = Math.hypot(was.vx, was.vy)
    return b > a && a > b * TUNE.follow && now.vx * was.vx + now.vy * was.vy > 0 ? was : now
  }

  private middle(l: Hand[]) { return { x: (l[0].at.x + l[1].at.x) / 2, y: (l[0].at.y + l[1].at.y) / 2 } }
  private gap(a: P, b: P) { return Math.hypot(a.x - b.x, (a.y - b.y) / this.aspect) }
  /** A little beyond the edges, so that every edge can be reached. */
  private screen(p: P) { return { x: clamp((TUNE.right - p.x) / (TUNE.right - TUNE.left), -0.1, 1.1), y: clamp((p.y - TUNE.top) / (TUNE.bottom - TUNE.top), -0.1, 1.1) } }

  /** Where the cursor was when the fingers began to close. */
  private onset(t: number, h: Hand) {
    let k = h.trail.length - 1
    while (k > 0 && t - h.trail[k - 1].t <= TUNE.before && h.trail[k - 1].r > h.trail[k].r + 0.015) k--
    return h.trail[k]
  }

  /** Move the cursor of a hand: finely when slow, fully when fast, hardly at all while the fingers close or open. */
  private steer(t: number, h: Hand, dt: number) {
    const to = this.screen(h.at), dx = to.x - h.abs.x, dy = to.y - h.abs.y, way = Math.hypot(dx, dy), k = clamp(way / dt / TUNE.swift)
    const then = h.trail.find(p => t - p.t <= 100), calm = then && Math.min(then.r, h.ratio) < 0.75 && Math.abs(then.r - h.ratio) > 0.12 ? 0.15 : 1
    const gain = (TUNE.fine + (1 - TUNE.fine) * k * k * (3 - 2 * k)) * calm
    // The difference is made up only while the hand moves, where nobody notices.
    const pull = Math.min(1, way * 6) * calm, go = (c: number, d: number, a: number) => { const v = c + d * gain; return clamp(v + (a - v) * pull) }
    h.cur = { x: go(h.cur.x, dx, to.x), y: go(h.cur.y, dy, to.y) }; h.abs = to
  }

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
      const old = k >= 0 ? free.splice(k, 1)[0] : null, gone = !!old && old.seen !== this.before
      const dive = !!old && !gone && ratio < this.pinchIn + TUNE.light && old.trail.some(p => t - p.t <= TUNE.dip && p.r - ratio > TUNE.dive)
      // A click ends lightly; a drag must not break off, so it takes a wide opening to end one.
      const open = old && old === this.lead && this.mode === 'pinch' ? clamp(old.low + TUNE.spring, this.pinchIn + 0.05, this.pinchOut) : this.pinchOut
      const shut = old?.pinched ? ratio < open : (ratio < this.pinchIn || dive) && !fist
      const h: Hand = old ?? { seen: 0, raw: mid, at: mid, fx: new OneEuro(), fy: new OneEuro(), ratio, size: 0, pinched: shut, turning: -1, low: ratio, abs: { x: 0, y: 0 }, cur: { x: 0, y: 0 }, opened: !shut, trail: [] }
      // After a gap the old filter state would drag the hand slowly over to its new place.
      if (gone) { h.fx = new OneEuro(); h.fy = new OneEuro(); h.trail = [] }
      if (shut === h.pinched) h.turning = -1
      else {
        if (h.turning < 0) h.turning = t
        if (t - h.turning >= TUNE.sure) { h.pinched = shut; h.turning = -1; h.low = ratio }
      }
      if (!h.pinched) h.opened = true
      const dt = Math.max(1e-3, (t - h.seen) / 1000)
      h.low = Math.min(h.low, ratio); h.seen = t; h.raw = mid; h.ratio = ratio; h.size = this.gap(pts[0], pts[9])
      h.at = { x: h.fx.next(mid.x, t), y: h.fy.next(mid.y, t) }
      if (h.trail.length) this.steer(t, h, dt)
      else { h.abs = this.screen(h.at); h.cur = { x: clamp(h.abs.x), y: clamp(h.abs.y) } }
      h.trail.push({ t, ...h.cur, r: ratio }); while (h.trail.length > 1 && t - h.trail[0].t > 300) h.trail.shift()
      return h
    })
    this.before = t
    // Keep a missing hand for a moment, so that it is recognised as the same one when it returns.
    this.hands = [...next, ...free.filter(h => t - h.seen <= TUNE.hold)].slice(0, 2)
  }

  private view(live: Hand[], events: GEvent[], lost = false): Reading {
    const h = this.lead, held = this.mode === 'pinch' || this.mode === 'drag'
    return {
      mode: this.mode, lost, hands: live.length, events, far: live.length > 0 && live.every(x => x.size < TUNE.far),
      squeeze: !h ? 0 : h.pinched ? 1 : clamp((0.9 - h.ratio) / (0.9 - this.pinchIn)),
      cursor: held ? { x: clamp(this.pin.x), y: clamp(this.pin.y) } : h && this.mode === 'point' ? { ...h.cur } : null,
      ...(this.mode === 'zoom' && live.length > 1 ? { pair: [this.screen(live[0].at), this.screen(live[1].at)] as Reading['pair'] } : {}),
    }
  }
}
