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

/** Decides when to draw and how richly. A picture nobody touches does not need sixty frames, and a 120 Hz screen does not need twice the heat. */
export class Pace {
  level: number; fps = 60; gpu = 0
  onlevel: () => void = () => {}
  private busyUntil = 0; private last = 0; private over = 0; private seen = 0; private skip = 0
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null; private query: WebGLQuery | null = null; private open = false
  constructor(private gl: WebGL2RenderingContext, public quality: Quality) { this.level = FIRST[quality]; this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') }

  set(q: Quality) { this.quality = q; this.level = FIRST[q]; this.over = 0; this.seen = 0; this.onlevel() }
  /** Something is happening: full frame rate for a while. */
  poke(ms = 2500) { this.busyUntil = Math.max(this.busyUntil, performance.now() + ms) }
  get cap() { return performance.now() < this.busyUntil ? 60 : document.hasFocus() ? 30 : 20 }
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
  /** Step down when frames are really missed. "even" also keeps the GPU below half of its time. Never back up, or it would swing to and fro. */
  private judge(ms: number, cap: number) {
    this.fps += (1000 / ms - this.fps) * 0.05
    if (cap < 60) { this.seen = this.over = 0; return }
    this.seen += ms
    if (this.seen < 1500) { this.fps = 60; return }
    this.over = this.fps < 46 || (this.quality === 'even' && this.gpu > 8) ? this.over + ms : 0
    if (this.over > 1500 && this.level < LEVELS.length - 1) { this.level++; this.over = this.seen = 0; this.gpu = 0; this.onlevel() }
  }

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
