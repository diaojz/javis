/** The inside of the helmet: visor frame, targeting rings around the sky, a ribbed mask whose iris lights up when JARVIS speaks. */
const NS = 'http://www.w3.org/2000/svg'
type Attrs = Record<string, string | number>
function s(tag: string, a: Attrs = {}, ...kids: SVGElement[]) {
  const el = document.createElementNS(NS, tag) as SVGElement
  for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v))
  el.append(...kids)
  return el
}
const poly = (ps: number[][]) => 'M' + ps.map(p => p.map(n => n.toFixed(1)).join(' ')).join('L') + 'Z'
/** Points for the left half, top to bottom; the right half is its mirror. */
const mirror = (half: number[][]) => [...half, ...half.map(([x, y]) => [-x, y]).reverse()]

/** The mask, 弦面: curved ribs like the staves of an instrument, parting around one off-centre iris. */
const IRIS = { x: 25, y: -36, r: 31 }
function rib(t: number) {
  const ps: string[] = []
  for (let i = 0; i <= 48; i++) {
    const u = i / 48, y = -150 + 300 * u, wide = 106 * Math.sin(Math.PI * u ** 0.72) ** 0.8
    const x = t * wide + 9 * Math.sin(Math.PI * u) * (1 - t * t), dx = x - IRIS.x, dy = y - IRIS.y, d = Math.hypot(dx, dy) || 1
    const push = Math.sqrt(d * d + (IRIS.r + 7) ** 2 * Math.exp(-((d / 75) ** 2))) / d     // flow around the iris
    ps.push(`${(IRIS.x + dx * push).toFixed(1)} ${(IRIS.y + dy * push).toFixed(1)}`)
  }
  return 'M' + ps.join('L')
}
const RIBS = Array.from({ length: 23 }, (_, i) => rib(-1 + i / 11))
function face(cls: string) {
  const blades = Array.from({ length: 9 }, (_, i) => s('path', { class: 'blade', transform: `rotate(${i * 40})`, d: `M${IRIS.r} 0Q${IRIS.r * 0.62} ${IRIS.r * 0.1} ${IRIS.r * 0.2} ${IRIS.r * 0.42}` }))
  return s('g', { class: cls }, ...RIBS.map((d, i) => s('path', { class: i % 22 ? 'rib' : 'rib edge', d })),
    s('g', { transform: `translate(${IRIS.x} ${IRIS.y})` }, s('circle', { class: 'edge', r: IRIS.r }), s('g', { class: 'iris' }, ...blades), s('circle', { class: 'eye', r: IRIS.r * 0.3 })))
}

export class Hud {
  private svg = s('svg')
  private frame = s('g')
  private core = s('g', { class: 'core' })
  private rings = s('g')
  private bars = s('g', { class: 'months' })
  private data = document.createElement('dl')
  private vals = new Map<string, HTMLElement>()
  private count: [string, number][] = []
  private r = 200
  private lit = 0
  private want = 0
  private busy = false

  constructor(private root: HTMLElement) {
    this.core.append(face('mask'), this.rings, this.bars)
    this.svg.append(this.frame, this.core)
    root.append(this.svg as unknown as Node, this.data)
    const tick = () => this.set({ 时间: new Date().toLocaleTimeString('zh-CN', { hour12: false }) })
    tick(); setInterval(tick, 1000)
  }

  set(v: Record<string, string>) {
    for (const [k, x] of Object.entries(v)) {
      let dd = this.vals.get(k)
      if (!dd) {
        const dt = document.createElement('dt')
        dd = document.createElement('dd'); dt.textContent = k
        const row = document.createElement('div'); row.append(dt, dd); this.data.append(row); this.vals.set(k, dd)
      }
      if (dd.textContent !== x) dd.textContent = x
    }
  }
  clear() { for (const [k, d] of this.vals) if (k !== '时间') { d.parentElement!.remove(); this.vals.delete(k) } }

  energy(v: number) { this.want = v; if (!this.busy) { this.busy = true; requestAnimationFrame(this.glow) } }
  private glow = () => {
    this.lit += (this.want - this.lit) * 0.22
    if (Math.abs(this.want - this.lit) < 0.004) { this.lit = this.want; this.busy = false }
    this.root.style.setProperty('--energy', this.lit.toFixed(3))
    if (this.busy) requestAnimationFrame(this.glow)
  }

  /** One bar per month around the ring: how much was remembered then. */
  months(m: [string, number][]) { this.count = m; this.drawMonths() }
  private drawMonths() {
    const m = this.count.slice(-72), top = Math.max(1, ...m.map(x => x[1])), r = this.r * 1.02
    this.bars.replaceChildren(...m.map(([, n], i) => {
      const span = Math.min(240, m.length * 7), a = (-90 - span / 2 + (i + 0.5) * span / m.length) * Math.PI / 180, l = 3 + 20 * Math.sqrt(n / top), c = Math.cos(a), k = Math.sin(a)
      return s('line', { x1: c * r, y1: k * r, x2: c * (r + l), y2: k * (r + l) })
    }))
  }

  layout(left: number, right: number, bottom: number) {
    const w = innerWidth, h = innerHeight, wide = w > 900
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    const cx = left + (w - left - right) / 2, cy = (h - bottom) / 2 + (wide ? 8 : 40), r = this.r = Math.max(90, Math.min(w - left - right - 70, h - bottom - (wide ? 150 : 170)) / 2)
    this.core.setAttribute('transform', `translate(${cx} ${cy})`)
    this.core.firstElementChild!.setAttribute('transform', `scale(${r / 176})`)
    const ring = (k: number, cls: string, dash = '') => s('circle', { r: r * k, class: cls, ...(dash ? { 'stroke-dasharray': dash } : {}) })
    const arc = (k: number, from: number, to: number) => {
      const p = (a: number) => `${(Math.cos(a * Math.PI / 180) * r * k).toFixed(1)} ${(Math.sin(a * Math.PI / 180) * r * k).toFixed(1)}`
      return `M${p(from)}A${r * k} ${r * k} 0 0 1 ${p(to)}`
    }
    this.rings.replaceChildren(ring(1, 'thin'), ring(0.965, 'ticks', '1.5 7'),
      s('g', { class: 'spin' }, s('path', { class: 'bold', d: arc(0.93, -30, 26) + arc(0.93, 150, 206) })),
      s('g', { class: 'spin back' }, s('path', { class: 'gold', d: arc(0.895, 60, 84) + arc(0.895, 180, 204) + arc(0.895, 300, 324) })),
      ...[0, 90, 180, 270].map(a => s('path', { class: 'bold', transform: `rotate(${a})`, d: `M${r * 0.985} 0h${r * 0.05}` })))
    this.drawMonths()

    // The visor opening: brow notch, temples, cheeks and jaw. Everything outside is the helmet itself.
    const X = w / 2, half = wide
      ? [[0, 40], [-w * 0.045, 40], [-w * 0.075, 14], [-w * 0.3, 10], [-w * 0.47, 26], [-X + 9, h * 0.07], [-X + 9, h * 0.8], [-X + 13, h * 0.94], [-w * 0.46, h - 12], [-w * 0.13, h - 8], [-w * 0.1, h - 24], [0, h - 24]]
      : [[0, 8], [-X + 20, 6], [-X + 5, 24], [-X + 5, h - 24], [-X + 20, h - 5], [0, h - 5]]
    const at = mirror(half).map(([x, y]) => [x + X, y]), hole = poly(at)
    this.frame.replaceChildren(s('path', { class: 'helmet', 'fill-rule': 'evenodd', d: `M-9 -9H${w + 9}V${h + 9}H-9Z${hole}` }), s('path', { class: 'rim', d: hole }))
    if (wide) this.frame.append(s('path', { class: 'gold', d: `M${X - w * 0.045} 46H${X + w * 0.045}M${X - w * 0.1} ${h - 30}H${X + w * 0.1}` }))
  }

  /** Put the helmet on: the mask lights up, comes at you, and you are behind it. */
  intro() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const big = s('svg', { viewBox: '-300 -200 600 400', class: 'don' }, face('mask'))
    this.root.append(big); document.body.classList.add('donning')
    setTimeout(() => { big.remove(); document.body.classList.remove('donning') }, 2300)
  }
}
