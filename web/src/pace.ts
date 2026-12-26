export type Quality = 'max' | 'even'
/** From best to cheapest: pixels, glow, edge samples, share of decoration, size of the shadow map, pixels of the planet. The planet fills the first picture anybody sees, so at the best level it gets every pixel of a large laptop screen. The glow fades before it is switched off, so a step cannot be seen as a jump. */
export const LEVELS = [
  { dpr: 2, bloom: 0.5, samples: 4, density: 1, shadow: 2048, planet: 5.4e6 },
  { dpr: 2, bloom: 0.5, samples: 4, density: 0.9, shadow: 2048, planet: 2.6e6 },
  { dpr: 1.6, bloom: 0.5, samples: 4, density: 0.85, shadow: 2048, planet: 1.8e6 },
  { dpr: 1.3, bloom: 0.45, samples: 2, density: 0.6, shadow: 1024, planet: 1.1e6 },
  { dpr: 1, bloom: 0.4, samples: 2, density: 0.35, shadow: 1024, planet: 0.45e6 },
  { dpr: 1, bloom: 0, samples: 0, density: 0.15, shadow: 1024, planet: 0.25e6 },
]
const FIRST: Record<Quality, number> = { max: 0, even: 3 }
/** Milliseconds at a cheaper level before the richer one is tried again: three times as long after every attempt that did not hold, up to LONG. */
const REST = 20000, LONG = 1800000
/** Milliseconds a look at a hand may take, on the average of its last ten, before the picture gives way to it, and for how long it has to stay so.
 *  Then the picture waits for GIVE, and three times as long every time that was not enough, up to LONGEST; after CALM without it, all is forgotten. */
const LATE = 80, PATIENCE = 1000, GIVE = 8000, LONGEST = 300000, CALM = 60000

/** Decides when to draw and how richly. A picture nobody touches does not need sixty frames, and a 120 Hz screen does not need twice the heat. */
export class Pace {
  level: number; fps = 60; gpu = 0
  /** Who else needs the graphics card of this machine right now. 0: nobody. 1: a voice is being made on it. 2: and that voice is short of time. */
  guest: 0 | 1 | 2 = 0
  onlevel: () => void = () => {}
  private busyUntil = 0; private handUntil = 0; private lagging = 0; private givenUntil = 0; private give = GIVE; private last = 0; private over = 0; private seen = 0; private skip = 0
  /** The way back up. `ready`: the cheaper level runs well, the richer one comes at the next quiet moment. `trial`: it has come and still has to hold. */
  private well = 0; private held = 0; private since = 0; private rest = REST; private ready = false; private trial = false
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null; private query: WebGLQuery | null = null; private open = false
  private gl: WebGL2RenderingContext; quality: Quality
  constructor(gl: WebGL2RenderingContext, quality: Quality) { this.gl = gl; this.quality = quality; this.level = FIRST[quality]; this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') }

  set(q: Quality) { this.quality = q; this.level = FIRST[q]; this.over = this.seen = this.well = this.held = 0; this.rest = REST; this.ready = this.trial = false; this.onlevel() }
  /** Something moves: full frame rate for a while. */
  poke(ms = 2500) { this.busyUntil = Math.max(this.busyUntil, performance.now() + ms) }
  /** A hand is in view: the model that follows it works on the same graphics card as the picture and the voice. `cost`: the milliseconds one look at it
   *  takes of late. A hand that falls behind while the picture runs at sixty frames gets the card for a while: the picture still looks whole at
   *  thirty, a pointer that comes late does not. Only for a while, because what held it up may have passed; longer, when it had not. */
  watch(cost = 0, ms = 1500) {
    const now = performance.now()
    if (now > this.handUntil) this.lagging = 0
    this.handUntil = now + ms
    if (now < this.givenUntil) return
    if (cost > LATE && this.cap === 60) {
      this.lagging ||= now
      if (now - this.lagging <= PATIENCE) return
      this.give = this.givenUntil && now - this.givenUntil < CALM ? Math.min(this.give * 3, LONGEST) : GIVE
      this.givenUntil = now + this.give
    }
    this.lagging = 0
  }
  /** A voice that is short of time comes first: speech with holes in it is worse than motion at thirty frames. And three cannot share the card:
   *  while a voice is being made and a hand is followed, the picture is the one that can wait. */
  get cap() {
    const now = performance.now(), busy = now < this.busyUntil, hand = now < this.handUntil
    const lent = this.guest > 1 || (hand && (now < this.givenUntil || this.guest > 0))
    return busy && !lent ? 60 : busy || document.hasFocus() ? 30 : 20
  }
  restart() { this.last = 0; this.seen = 0; this.query = null }

  /** Seconds since the last drawn frame, or 0 when this refresh should be skipped. */
  due(now: number) {
    if (!this.last) { this.last = now; return 1 / 60 }
    const ms = now - this.last, cap = this.cap
    if (ms < 1000 / cap - 3) return 0
    this.last = now
    if (ms < 400) this.judge(ms, cap)
    return ms / 1000
  }
  /** Step down when frames are really missed. "even" also keeps the GPU below half of its time. Frames missed while the card is lent to a voice
   *  say nothing about the picture. Back up with care, or it would swing to and fro: only "max", after a rest, once the cheaper level has run well,
   *  and in a quiet moment, where nobody sees the picture being rebuilt. */
  private judge(ms: number, cap: number) {
    this.fps += (1000 / ms - this.fps) * 0.05
    if (cap < 60 || this.guest) {
      this.seen = this.over = this.well = 0
      if (this.ready && !this.guest) { this.step(-1); this.trial = true }
      return
    }
    this.seen += ms
    if (this.seen < 1500) { this.fps = 60; return }
    this.over = this.fps < 46 || (this.quality === 'even' && this.gpu > 8) ? this.over + ms : 0
    this.well = this.fps > 55 ? this.well + ms : 0
    if (this.over > 1500 && this.level < LEVELS.length - 1) { if (this.trial) this.rest = Math.min(this.rest * 3, LONG); this.step(1) }
    else if (this.trial) { if (this.fps > 55 && (this.held += ms) > 10000) this.trial = false }
    else if (this.quality === 'max' && this.level > FIRST.max && this.well > 3000 && performance.now() - this.since > this.rest) this.ready = true
  }
  private step(by: number) { this.level += by; this.over = this.seen = this.well = this.held = 0; this.gpu = 0; this.ready = this.trial = false; this.since = performance.now(); this.onlevel() }

  begin() {
    const { gl, ext } = this
    if (!ext) return
    if (this.query) {
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return
      const ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.gpu = this.gpu ? this.gpu + (ms - this.gpu) * 0.2 : ms
      gl.deleteQuery(this.query); this.query = null
    }
    if (this.skip++ % 6) return
    this.query = gl.createQuery(); if (this.query) { gl.beginQuery(ext.TIME_ELAPSED_EXT, this.query); this.open = true }
  }
  end() { if (this.open) { this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT); this.open = false } }
}
