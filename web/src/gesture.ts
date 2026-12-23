/** Turns hand landmarks into one gesture at a time. Pure: feed it frames with timestamps, get events back.
 *  Works with displacement and real time, never "per frame", so 15 fps and 60 fps cameras feel the same. */
export interface P { x: number; y: number; z?: number }
export type Mode = 'none' | 'point' | 'pinch' | 'turn' | 'zoom' | 'pull' | 'fourth' | 'back' | 'swipe' | 'gather' | 'bloom' | 'clench' | 'cross'
/** sensing = seen but not yet acting, active = acting, lost = the hand just disappeared and everything is held still. */
export type Stage = 'none' | 'sensing' | 'active' | 'lost'
export type GEvent =
  | { t: 'point'; x: number; y: number }
  | { t: 'away' }
  | { t: 'down'; x: number; y: number }
  | { t: 'tap'; x: number; y: number }
  | { t: 'grab' }
  | { t: 'turn'; dx: number; dy: number }
  | { t: 'zoom'; f: number }
  | { t: 'fourth'; d: number }
  | { t: 'pull'; v: number }
  | { t: 'release'; vx: number; vy: number }
  | { t: 'drop' }
  | { t: 'back' }
  | { t: 'swipe'; by: 1 | -1 }
  /** A fist opens on the spot / an open hand closes / two hands form an X. */
  | { t: 'bloom' } | { t: 'clench' } | { t: 'cross' }
  | { t: 'gather' }
export interface Reading { mode: Mode; stage: Stage; progress: number; hands: P[][]; cursor: { x: number; y: number } | null; events: GEvent[] }

export const TUNE = {
  pinchIn: 0.28, pinchOut: 0.4,
  /** Tip-to-wrist over middle-joint-to-wrist. Above = straight, below = curled. */
  straightIn: 1.18, straightOut: 1.08, curledIn: 0.95, curledOut: 1.06,
  /** How long a pose must last before it counts, in ms. */
  wait: { point: 50, pinch: 30, zoom: 60, pull: 140, fourth: 140, back: 700 } as Record<string, number>,
  drag: 0.028, tap: 600, still: 0.045, spread: 0.05, travel: 0.34, lost: 200,
  /** Swipe: this far within this time, clearly sideways.  Gather: this much closer. */
  swipe: 0.2, swipeMs: 380, calm: 320, gather: 0.15, level: 0.72,
  /** Opening or closing the hand: hold the first shape this long, change within `flip`, stay within `stay`.
   *  A card ignores its own opening gesture for `settle`. An X must last `cross`. */
  hold: 80, flip: 650, stay: 0.1, settle: 500, cross: 200,
  /** A pointing finger may be misread for a moment, and bends just before it pinches. */
  grace: 160, closing: 450,
  minCutoff: 1.3, beta: 9,
  /** The middle part of the camera image covers the whole screen, so arms need not stretch to the edges. */
  edge: 0.15,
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

/** How long one shape has been held, and where it began. */
interface Held { since: number; last: number; x: number; y: number }
interface Hand { shut: Held | null; wide: Held | null; ratio: number; rest: boolean; level: boolean; way: { t: number; x: number; y: number }[]; seen: number; at: P; filters: OneEuro[]; pts: P[]; pinched: boolean; straight: boolean[]; curled: boolean[]; trail: { t: number; x: number; y: number }[] }
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]]
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))

/** How level the palm lies, 0 (facing the camera) .. 1 (like a tray). */
function upright(w: P[]) {
  const a = [w[5].x - w[0].x, w[5].y - w[0].y, (w[5].z ?? 0) - (w[0].z ?? 0)], b = [w[17].x - w[0].x, w[17].y - w[0].y, (w[17].z ?? 0) - (w[0].z ?? 0)]
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  return Math.abs(n[1]) / (Math.hypot(...n) || 1e-9)
}

export class Recognizer {
  /** Pinch thresholds, personal once calibrated. */
  pinchIn = TUNE.pinchIn; pinchOut = TUNE.pinchOut
  /** Thumb to index over palm length of the first hand, for calibration. */
  get ratio() { return this.hands[0]?.ratio ?? null }
  /** Learn from an open and a closed measurement. False when they are too alike to tell apart. */
  tune(open: number, shut: number) {
    if (!(open - shut > 0.18)) return false
    this.pinchIn = clamp(shut + (open - shut) * 0.25, 0.16, 0.5); this.pinchOut = clamp(shut + (open - shut) * 0.45, this.pinchIn + 0.08, 0.7)
    return true
  }
  /** Whether the heart is open now, so that a new pull starts from there. */
  open = false
  /** A memory is chosen, so opening a fist means something. */
  picked = false
  /** A card covers the scene: only the gestures that close it are read, everything else would act on what is hidden. */
  get card() { return this.covered }
  set card(v: boolean) { if (v !== this.covered) { this.covered = v; this.coveredAt = -1; this.fresh = false; this.crossed = null } }
  private covered = false
  private coveredAt = -1
  /** False from the moment a card opens or closes until the fist is let go: one movement must not both close and reopen. */
  private fresh = true
  private crossed: { since: number; last: number } | null = null
  private hands: Hand[] = []
  private mode: Mode = 'none'
  private want: Mode = 'none'
  private since = 0
  /** After a two-handed or finished gesture, wait for relaxed hands, so its tail is not read as the next gesture. */
  private armed = true
  private lostAt = -1
  private from = { t: 0, x: 0, y: 0, d: 0, v: 0, px: 0, py: 0 }
  private last = { x: 0, y: 0, d: 0 }
  private aspect = 4 / 3
  private pointing = false

  reset() { this.hands = []; this.mode = this.want = 'none'; this.armed = true; this.lostAt = -1; this.pointing = false }

  /** Something else took over (mouse). Stop acting until the hand relaxes. */
  cancel() { if (this.mode !== 'none' && this.mode !== 'point') { this.mode = this.want = 'none'; this.armed = false } }

  /** raw: image coordinates 0..1. world: the same hands in metres, in three dimensions; shapes read from it survive a tilted hand. */
  read(t: number, raw: P[][], aspect = 4 / 3, world?: P[][]): Reading {
    this.aspect = aspect; this.now = t
    const events: GEvent[] = []
    this.track(t, raw, world)
    const live = this.hands.filter(h => h.seen === t)
    if (this.covered) return this.cover(t, live, events)
    const held = this.mode !== 'none'
    const need = this.mode === 'zoom' || this.mode === 'pull' ? 2 : 1

    if (held && live.length < need) {
      if (this.lostAt < 0) this.lostAt = t
      if (t - this.lostAt < TUNE.lost) return this.view('lost', 1, events)
      if (this.mode === 'point') events.push({ t: 'away' })
      else if (this.mode !== 'back') events.push({ t: 'drop' })
      this.pointing = false
      this.mode = this.want = 'none'; this.armed = live.length === 0
    } else if (this.lostAt >= 0 && held) {
      // Back in time: carry on from the new position instead of jumping by the distance missed.
      this.rebase(live)
    }
    this.lostAt = -1
    this.hands = live
    if (!live.length) { this.want = 'none'; this.armed = true; if (this.pointing) { this.pointing = false; events.push({ t: 'away' }) } return this.view('none', 0, events) }

    this.flex(t, live)
    if (this.picked && live.length === 1 && this.bloomed(t, live[0])) {
      if (this.mode !== 'none' && this.mode !== 'point') events.push({ t: 'drop' })
      if (this.pointing) { this.pointing = false; events.push({ t: 'away' }) }
      events.push({ t: 'bloom' }); this.end(); return this.view('active', 1, events, 'bloom')
    }

    if (held && this.mode !== 'none' && this.hold(t, live, events)) return this.view('active', 1, events)

    const by = this.swiped(t, live)
    if (by) { events.push({ t: 'swipe', by }); if (this.pointing) { this.pointing = false; events.unshift({ t: 'away' }) } this.end(); return this.view('active', 1, events, 'swipe') }
    const pose = this.pose(live)
    if (!this.armed) {
      if (pose === 'none' || pose === 'point') this.armed = true
      else return this.view('none', 0, events)
    }
    if (pose !== this.want) { this.want = pose; this.since = t; this.begin(live, t) }
    if (pose === 'none') return this.view('none', 0, events)
    // A palm that drifts is just a hand passing by.
    if (pose === 'back') { const p = this.palm(live[0]); if (this.gap(p, this.from) > TUNE.still) { this.since = t; this.begin(live, t) } }
    const progress = clamp((t - this.since) / TUNE.wait[pose])
    if (progress < 1) return this.view('sensing', progress, events)
    if (pose === 'pull') {
      const d = this.apart(live)
      if (!this.open && d < this.from.d) {              // nothing to close: two palms coming together gather everything in
        const k = (this.from.d - d) / TUNE.gather
        if (k < 1) return this.view('sensing', clamp(k), events)
        if (this.pointing) { this.pointing = false; events.push({ t: 'away' }) }
        events.push({ t: 'gather' }); this.end(); return this.view('active', 1, events, 'gather')
      }
      if (Math.abs(d - this.from.d) < TUNE.spread) return this.view('sensing', 1, events)
      this.from.d = d; this.from.v = this.open ? 1 : 0
    }
    this.mode = pose
    if (pose !== 'point' && this.pointing && pose !== 'pinch') { this.pointing = false; events.push({ t: 'away' }) }
    if (pose === 'back') { events.push({ t: 'back' }); this.mode = 'none'; this.want = 'none'; this.armed = false; return this.view('active', 1, events, 'back') }
    if (pose === 'pinch') {
      // Closing the fingers drags the fingertip along, so aim with where it was a moment earlier.
      const h = live[0].pinched ? live[0] : live[1], was = h.trail.find(p => t - p.t <= 110) ?? h.trail[0]
      Object.assign(this.from, { px: was.x, py: was.y }); events.push({ t: 'down', x: was.x, y: was.y })
    } else if (pose !== 'point') events.push({ t: 'grab' })
    this.hold(t, live, events)
    return this.view('active', 1, events)
  }

  /** Continue the current gesture. False when the hand has clearly ended it. */
  private hold(t: number, live: Hand[], out: GEvent[]): boolean {
    const [a, b] = live
    switch (this.mode) {
      case 'point': {
        const pose = this.pose(live)
        if (pose === 'point') this.sure = t
        else if (pose !== 'none' || live.length > 1 || t - this.sure > (a.ratio < this.pinchOut * 1.8 ? TUNE.closing : TUNE.grace)) { this.mode = 'none'; return false }
        const p = this.tip(a); this.pointing = true
        out.push({ t: 'point', ...p })
        return true
      }
      case 'pinch': case 'turn': {
        if (live.length > 1 && a.pinched && b.pinched) {        // the second hand joins: this was never a click
          if (this.mode === 'turn') out.push({ t: 'drop' })
          this.mode = 'none'; return false
        }
        const h = live.find(x => x.pinched)
        if (!h) {
          if (this.mode === 'turn') out.push({ t: 'release', ...this.speed(t) })
          else if (t - this.from.t <= TUNE.tap) out.push({ t: 'tap', x: this.from.px, y: this.from.py })
          this.mode = this.want = 'none'; this.armed = true
          return false
        }
        const p = this.palm(h)
        if (this.mode === 'pinch') {
          if (this.gap(p, this.from) < TUNE.drag) return true
          this.mode = 'turn'; this.last = { ...this.last, x: p.x, y: p.y }; this.path = []
          out.push({ t: 'grab' })
        }
        const dx = this.last.x - p.x, dy = p.y - this.last.y      // the camera image is mirrored
        this.last.x = p.x; this.last.y = p.y; this.path.push({ t, dx, dy })
        out.push({ t: 'turn', dx, dy })
        return true
      }
      case 'fourth': {
        if (!this.fist(a, true)) { out.push({ t: 'release', vx: 0, vy: 0 }); return this.end() }
        const p = this.palm(a)
        // A fist that stays put may be about to open, so the scene waits for a real movement.
        if (!this.path.length) { if (this.gap(p, this.from) < 0.02) return true; this.path.push({ t, dx: 0, dy: 0 }); this.last.x = p.x }
        out.push({ t: 'fourth', d: this.last.x - p.x }); this.last.x = p.x
        return true
      }
      case 'zoom': {
        if (!a.pinched || !b.pinched) { out.push({ t: 'release', vx: 0, vy: 0 }); return this.end() }
        const d = Math.max(0.02, this.apart(live))
        out.push({ t: 'zoom', f: clamp(this.last.d / d, 0.7, 1.4) }); this.last.d = d
        return true
      }
      case 'pull': {
        if (!this.flat(a, true) || !this.flat(b, true)) { out.push({ t: 'release', vx: 0, vy: 0 }); return this.end() }
        out.push({ t: 'pull', v: clamp(this.from.v + (this.apart(live) - this.from.d) / TUNE.travel) })
        return true
      }
    }
    return false
  }
  private sure = 0
  private path: { t: number; dx: number; dy: number }[] = []
  private end() { this.mode = this.want = 'none'; this.armed = false; this.endAt = this.now; return false }
  private now = 0

  /** Hand speed over the last moments, in screen widths per second. Zero when it paused before letting go. */
  private speed(t: number) {
    const p = this.path.filter(q => t - q.t <= 120)
    if (p.length < 2) return { vx: 0, vy: 0 }
    const s = Math.max(0.03, (t - p[0].t) / 1000)
    return { vx: p.slice(1).reduce((n, q) => n + q.dx, 0) / s, vy: p.slice(1).reduce((n, q) => n + q.dy, 0) / s }
  }

  private pose(live: Hand[]): Mode {
    const [a, b] = live
    if (b && a.pinched && b.pinched) return 'zoom'
    if (b && this.flat(a) && this.flat(b)) return 'pull'
    if (a.pinched || b?.pinched) return 'pinch'
    if (this.fist(a) || (b && this.fist(b))) return this.fist(a) ? 'fourth' : 'none'
    if (!b && this.flat(a) && !a.level) return 'back'
    return a.straight[0] && !a.straight[2] && !a.straight[3] ? 'point' : 'none'
  }
  private flat(h: Hand, loose = false) { return !h.pinched && h.straight.filter(Boolean).length >= (loose ? 3 : 4) }
  private fist(h: Hand, loose = false) { return !h.pinched && h.curled.filter(Boolean).length >= (loose ? 3 : 4) }

  private begin(live: Hand[], t: number) {
    const h = live.find(x => x.pinched) ?? live[0], p = this.palm(h), d = live.length > 1 ? this.apart(live) : 0
    this.from = { ...this.from, t, x: p.x, y: p.y, d }; this.last = { x: p.x, y: p.y, d }; this.path = []
  }
  private rebase(live: Hand[]) {
    const h = live.find(x => x.pinched) ?? live[0], p = this.palm(h)
    if (this.mode === 'pull') { const v = this.from.v + (this.last.d - this.from.d) / TUNE.travel; this.from.v = clamp(v); this.from.d = this.apart(live) }
    this.from.x += p.x - this.last.x; this.from.y += p.y - this.last.y
    this.last = { x: p.x, y: p.y, d: live.length > 1 ? this.apart(live) : 0 }; this.path = []
  }

  /** Remember since when each hand has been a fist or wide open. */
  private flex(t: number, live: Hand[]) {
    if (!live.some(h => this.fist(h))) this.fresh = true
    for (const h of live) {
      const p = this.palm(h), on = (was: Held | null): Held => was && t - was.last <= 120 ? { ...was, last: t } : { since: t, last: t, x: p.x, y: p.y }
      if (this.fist(h) && this.fresh) h.shut = on(h.shut)
      if (this.flat(h)) h.wide = on(h.wide)
    }
  }
  private bloomed(t: number, h: Hand) {
    const a = h.shut, b = h.wide
    if (!a || !b || b.last !== t || t - b.since < 45 || a.last - a.since < TUNE.hold || b.since < a.last || b.since - a.last > TUNE.flip) return false
    return this.gap(this.palm(h), a) < TUNE.stay
  }
  private clenched(t: number, h: Hand) {
    const a = h.wide, b = h.shut
    return !!a && !!b && b.last === t && t - b.since >= 45 && a.last - a.since >= TUNE.hold && b.since >= a.last && b.since - a.last <= TUNE.flip
  }
  /** Reading while a card is open. */
  private cover(t: number, live: Hand[], events: GEvent[]): Reading {
    if (this.coveredAt < 0) {
      this.coveredAt = t
      if (this.mode !== 'none' && this.mode !== 'point') events.push({ t: 'drop' })
      if (this.pointing) events.push({ t: 'away' })
      this.pointing = false; this.mode = this.want = 'none'; this.lostAt = -1
      for (const h of this.hands) h.shut = h.wide = null
    }
    this.armed = false
    if (!live.length) this.fresh = true
    this.flex(t, live)
    // Crossed hands hide each other, so one may drop out for a moment without ending the X.
    if (live.length > 1 && this.isX(live[0], live[1])) this.crossed = { since: this.crossed?.since ?? t, last: t }
    else if (this.crossed && (live.length > 1 || t - this.crossed.last > TUNE.lost)) this.crossed = null
    if (t - this.coveredAt < TUNE.settle) return this.view('none', 0, events)
    const did = this.crossed && t - this.crossed.since >= TUNE.cross ? 'cross' : live.some(h => this.clenched(t, h)) ? 'clench' : null
    if (did) {
      events.push({ t: did }); this.crossed = null; this.fresh = false; this.end()
      for (const h of this.hands) h.shut = h.wide = null
      return this.view('active', 1, events, did)
    }
    return this.crossed ? this.view('sensing', clamp((t - this.crossed.since) / TUNE.cross), events, 'cross') : this.view('none', 0, events)
  }
  /** Do the two hands, each drawn as a line from forearm to fingertips, cross at a clear angle? */
  private isX(a: Hand, b: Hand) {
    const line = (h: Hand) => {
      const w = h.pts[0], m = h.pts[9], dx = m.x - w.x, dy = (m.y - w.y) / this.aspect
      return { x: w.x - dx * 1.2, y: w.y / this.aspect - dy * 1.2, dx: dx * 3.2, dy: dy * 3.2 }
    }
    const p = line(a), q = line(b), det = p.dx * q.dy - p.dy * q.dx, size = Math.hypot(p.dx, p.dy) * Math.hypot(q.dx, q.dy)
    if (!size || Math.abs(det) / size < 0.7) return false
    const u = ((q.x - p.x) * q.dy - (q.y - p.y) * q.dx) / det, v = ((q.x - p.x) * p.dy - (q.y - p.y) * p.dx) / det
    return u > 0 && u < 1 && v > 0 && v < 1
  }

  private gap(a: P, b: P) { return Math.hypot(a.x - b.x, (a.y - b.y) / this.aspect) }
  private palm(h: Hand): P { const q = h.pts; return { x: (q[0].x + q[5].x + q[9].x + q[17].x) / 4, y: (q[0].y + q[5].y + q[9].y + q[17].y) / 4 } }
  private apart(live: Hand[]) { const d = this.gap(this.palm(live[0]), this.palm(live[1])); if (this.mode === 'pull') this.last.d = d; return d }
  private screen(p: P) { const e = TUNE.edge, m = (v: number) => clamp((v - e) / (1 - 2 * e)); return { x: m(1 - p.x), y: m(p.y) } }
  private tip(h: Hand) { return this.screen(h.pts[8]) }
  /** One quick sideways stroke of an open hand. Left brings the next topic, like turning a page. The stroke back is ignored: `armed` waits for a relaxed or quiet hand. */
  private swiped(t: number, live: Hand[]): 1 | -1 | 0 {
    const h = live[0]
    if (live.length !== 1 || h.level || !this.flat(h, true)) { h.way = []; if (h) h.rest = false; return 0 }
    h.way.push({ t, ...this.palm(h) } as { t: number; x: number; y: number }); while (t - h.way[0].t > TUNE.swipeMs) h.way.shift()
    const at = h.way[h.way.length - 1]
    // A stroke starts from a hand at rest; one that flies in from the side is only arriving. After any gesture the rest must be longer.
    const need = this.armed ? 90 : TUNE.calm, back = h.way.filter(p => t - p.t <= need)
    if (t - h.way[0].t >= need && t - this.endAt >= need && back.every(p => Math.abs(p.x - at.x) < 0.03)) h.rest = true
    if (!h.rest) return 0
    for (const p of h.way) { const dx = p.x - at.x, dy = (p.y - at.y) / this.aspect; if (Math.abs(dx) > TUNE.swipe && Math.abs(dx) > 2.2 * Math.abs(dy)) { h.way = []; h.rest = false; return dx < 0 ? 1 : -1 } }
    return 0
  }
  private endAt = -1e9

  /** Match hands to the previous frame by position: the model's left/right labels flip when hands cross. */
  private track(t: number, raw: P[][], world?: P[][]) {
    const free = [...this.hands]
    const next = raw.slice(0, 2).map((pts, n) => {
      const at = pts[9]
      let k = -1, best = 0.3
      free.forEach((h, i) => { const d = this.gap(h.at, at); if (d < best) { best = d; k = i } })
      const h = k >= 0 ? free.splice(k, 1)[0]
        : { shut: null, wide: null, ratio: 1, rest: false, level: false, way: [], seen: 0, at, filters: Array.from({ length: 42 }, () => new OneEuro()), pts: [], pinched: false, straight: [false, false, false, false], curled: [false, false, false, false], trail: [] } as Hand
      h.seen = t; h.at = at
      h.pts = pts.map((p, i) => ({ x: h.filters[i * 2].next(p.x, t), y: h.filters[i * 2 + 1].next(p.y, t), z: p.z ?? 0 }))
      // Shape is judged on raw points: filtering would only delay it, and hysteresis already steadies it.
      const w = world?.[n], q = w ?? pts, far = w ? (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0)) : (a: P, b: P) => this.gap(a, b)
      const pinch = h.ratio = far(q[4], q[8]) / (far(q[0], q[9]) || 1e-3)
      h.pinched = h.pinched ? pinch < this.pinchOut : pinch < this.pinchIn
      h.level = !!w && upright(w) > (h.level ? TUNE.level - 0.12 : TUNE.level)
      FINGERS.forEach(([tip, mid], i) => {
        const r = far(q[tip], q[0]) / (far(q[mid], q[0]) || 1e-3)
        h.straight[i] = r > (h.straight[i] ? TUNE.straightOut : TUNE.straightIn)
        h.curled[i] = r < (h.curled[i] ? TUNE.curledOut : TUNE.curledIn)
      })
      // A pinch with the other fingers folded in is a pinch, but a fist also brings thumb and index together.
      if (h.curled.every(Boolean)) h.pinched = false
      h.trail.push({ t, ...this.tip(h) }); while (h.trail.length > 1 && t - h.trail[0].t > 240) h.trail.shift()
      return h
    })
    // Keep a missing hand for a moment, so that it is recognised as the same one when it returns.
    this.hands = [...next, ...free.filter(h => t - h.seen < TUNE.lost)].slice(0, 2)
    this.hands.sort((a, b) => b.seen - a.seen)
  }

  private view(stage: Stage, progress: number, events: GEvent[], mode?: Mode): Reading {
    const m = mode ?? (stage === 'sensing' ? this.want : this.mode), h = this.hands[0]
    const pinned = this.mode === 'pinch'
    return { mode: m, stage, progress, hands: this.hands.map(x => x.pts), events, cursor: pinned ? { x: this.from.px, y: this.from.py } : h && (m === 'point' || m === 'pinch') ? this.tip(h) : null }
  }
}
