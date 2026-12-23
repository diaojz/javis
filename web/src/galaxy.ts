import * as THREE from 'three'
import { gsap } from 'gsap'
import type { Atlas } from './api'

const DEPTH = 3.2
const ROT4 = /* glsl */`
uniform vec3 uW; uniform float uPulse; uniform float uTime;
vec3 project4(vec4 p){
  float c=cos(uW.x), s=sin(uW.x); p.xw=vec2(c*p.x-s*p.w, s*p.x+c*p.w);
  c=cos(uW.y); s=sin(uW.y); p.yw=vec2(c*p.y-s*p.w, s*p.y+c*p.w);
  c=cos(uW.z); s=sin(uW.z); p.zw=vec2(c*p.z-s*p.w, s*p.z+c*p.w);
  vec3 q=p.xyz*(${DEPTH.toFixed(1)}/max(${DEPTH.toFixed(1)}-p.w, 1.0));
  return q*(1.0+uPulse*0.09*sin(uTime*3.0-length(q)*5.0));
}`

export class Galaxy {
  onpick: (id: number) => void = () => {}
  oncluster: (c: number) => void = () => {}
  onhover: (id: number | null, x: number, y: number) => void = () => {}
  private gl: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(42, 1, 0.05, 60)
  private group = new THREE.Group()
  private u = { uW: { value: new THREE.Vector3() }, uPulse: { value: 0 }, uTime: { value: 0 }, uFocus: { value: 0 }, uScale: { value: 1 }, uFade: { value: 0 } }
  private data: Atlas = { total: 0, clusters: [], edges: [], points: [] }
  private index = new Map<number, number>()
  private hot = new Float32Array(0)
  private labels: HTMLElement[] = []
  private spin = { x: 0, y: 0, w: 0 }
  private dist = 3.3
  private fit = 1
  private energy = 0
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  private inset = { left: 0, right: 0, bottom: 0 }
  private pointers = new Map<number, { x: number; y: number }>()
  private moved = 0
  private last = performance.now()

  constructor(private canvas: HTMLCanvasElement, private labelBox: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' })
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.group.rotation.x = 0.25
    this.scene.add(this.group)
    this.bind()
    addEventListener('resize', () => this.resize())
    this.resize()
    this.gl.setAnimationLoop(t => this.frame(t))
  }

  load(a: Atlas, hue: number) {
    for (const o of [...this.group.children] as (THREE.Points | THREE.LineSegments)[]) {
      this.group.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose()
    }
    this.data = a
    this.index = new Map(a.points.map((p, i) => [p[0], i]))
    const n = a.points.length, pos = new Float32Array(n * 4), col = new Float32Array(n * 3), c = new THREE.Color()
    this.hot = new Float32Array(n)
    // Clusters fan out around the persona's own hue instead of using the whole rainbow.
    const hues = a.clusters.map((_, i) => ((hue + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 17 + 720) % 360) / 360)
    a.points.forEach((p, i) => {
      pos.set([p[1], p[2], p[3], p[4]], i * 4)
      c.setHSL(hues[p[5]] ?? hue / 360, 0.72, 0.6 + (i % 7) * 0.025)
      col.set([c.r, c.g, c.b], i * 3)
    })
    const base = { uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    g.setAttribute('p4', new THREE.BufferAttribute(pos, 4))
    g.setAttribute('tint', new THREE.BufferAttribute(col, 3))
    g.setAttribute('hot', new THREE.BufferAttribute(this.hot, 1))
    const stars = new THREE.Points(g, new THREE.ShaderMaterial({ ...base,
      vertexShader: `${ROT4}
attribute vec4 p4; attribute vec3 tint; attribute float hot; uniform float uFocus,uScale; varying vec3 vC; varying float vA;
void main(){ vec4 m=modelViewMatrix*vec4(project4(p4),1.0); gl_Position=projectionMatrix*m;
  float lit=mix(1.0, mix(0.55,2.3,hot), uFocus);
  gl_PointSize=clamp(uScale*lit/max(-m.z,0.1), 3.5, 110.0);
  vC=mix(tint, vec3(1.0), hot*uFocus*0.55); vA=mix(0.8, mix(0.13,1.0,hot), uFocus); }`,
      fragmentShader: `uniform float uFade; varying vec3 vC; varying float vA;
void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard;
  float core=smoothstep(0.34,0.12,d), halo=pow(1.0-d,2.6);
  gl_FragColor=vec4(vC, (core*0.9+halo*0.42)*vA*uFade); }` }))
    stars.frustumCulled = false

    const ln = a.edges.length, lp = new Float32Array(ln * 8), lc = new Float32Array(ln * 6)
    a.edges.forEach(([i, j], k) => {
      lp.set(pos.subarray(i * 4, i * 4 + 4), k * 8); lp.set(pos.subarray(j * 4, j * 4 + 4), k * 8 + 4)
      lc.set(col.subarray(i * 3, i * 3 + 3), k * 6); lc.set(col.subarray(j * 3, j * 3 + 3), k * 6 + 3)
    })
    const lg = new THREE.BufferGeometry()
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ln * 6), 3))
    lg.setAttribute('p4', new THREE.BufferAttribute(lp, 4))
    lg.setAttribute('tint', new THREE.BufferAttribute(lc, 3))
    const lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({ ...base,
      vertexShader: `${ROT4} attribute vec4 p4; attribute vec3 tint; varying vec3 vC;
void main(){ vC=tint; gl_Position=projectionMatrix*modelViewMatrix*vec4(project4(p4),1.0); }`,
      fragmentShader: `uniform float uFocus,uFade; varying vec3 vC; void main(){ gl_FragColor=vec4(vC, mix(0.2,0.04,uFocus)*uFade); }` }))
    lines.frustumCulled = false
    this.group.add(lines, stars)

    this.labels = a.clusters.map((k, i) => {
      const el = document.createElement('button')
      el.textContent = k.label
      el.title = `${k.count} 段记忆`
      el.addEventListener('click', () => this.oncluster(i))
      return el
    })
    this.labelBox.replaceChildren(...this.labels)
    this.u.uFocus.value = 0
    gsap.fromTo(this.u.uFade, { value: 0 }, { value: 1, duration: this.calm ? 0 : 1.6, ease: 'power2.out' })
  }

  /** Light up some memories and dim the rest; null returns to the full sky. */
  highlight(ids: Iterable<number> | null) {
    let any = false
    if (ids) {
      this.hot.fill(0)
      for (const id of ids) {
        const i = this.index.get(id)
        if (i !== undefined) { this.hot[i] = 1; any = true }
      }
      const stars = this.group.children[1] as THREE.Points | undefined
      if (stars) stars.geometry.attributes.hot.needsUpdate = true
    }
    gsap.to(this.u.uFocus, { value: any ? 1 : 0, duration: this.calm ? 0 : 0.6, overwrite: true })
  }

  cluster(c: number) { return this.data.points.filter(p => p[5] === c).map(p => p[0]) }
  between(a: number, b: number) { return this.data.points.filter(p => p[6] != null && p[6] >= a && p[6] < b).map(p => p[0]) }
  /** 0 = idle, 1 = speaking or thinking hard. */
  setEnergy(v: number) { this.energy = v }
  nudge(dx: number, dy: number, dw = 0) { this.spin.y += dx; this.spin.x += dy; this.spin.w += dw }
  zoom(f: number) { this.dist = Math.min(11, Math.max(1.3, this.dist * f)) }
  setInset(left: number, right: number, bottom: number) { this.inset = { left, right, bottom }; this.resize() }

  private resize() {
    const w = innerWidth, hgt = innerHeight, { left, right, bottom } = this.inset
    this.gl.setSize(w, hgt, false)
    this.cam.aspect = w / hgt
    // Step back until the sky fits the space that the panels leave free.
    this.fit = Math.max(1, hgt * 0.86 / Math.max(200, Math.min(w - left - right, (hgt - bottom) * 1.1)))
    this.cam.setViewOffset(w, hgt, (right - left) / 2, bottom / 2, w, hgt)
    this.u.uScale.value = hgt * this.gl.getPixelRatio() * 0.055
  }

  private screen(p: ArrayLike<number>, o: number, out: THREE.Vector3) {
    let x = p[o], y = p[o + 1], z = p[o + 2], w = p[o + 3], t: number
    const a = this.u.uW.value
    t = Math.cos(a.x) * x - Math.sin(a.x) * w; w = Math.sin(a.x) * x + Math.cos(a.x) * w; x = t
    t = Math.cos(a.y) * y - Math.sin(a.y) * w; w = Math.sin(a.y) * y + Math.cos(a.y) * w; y = t
    t = Math.cos(a.z) * z - Math.sin(a.z) * w; w = Math.sin(a.z) * z + Math.cos(a.z) * w; z = t
    const s = DEPTH / Math.max(DEPTH - w, 1)
    out.set(x * s, y * s, z * s).applyMatrix4(this.group.matrixWorld).project(this.cam)
    out.x = (out.x + 1) / 2 * innerWidth; out.y = (1 - out.y) / 2 * innerHeight
    return out
  }

  private nearest(x: number, y: number): number | null {
    const v = new THREE.Vector3(), focus = this.u.uFocus.value > 0.5
    let best = 15 ** 2, id: number | null = null
    this.data.points.forEach((p, i) => {
      if (focus && !this.hot[i]) return
      this.screen(p as number[], 1, v)
      const d = (v.x - x) ** 2 + (v.y - y) ** 2
      if (v.z < 1 && d < best) { best = d; id = p[0] }
    })
    return id
  }

  private bind() {
    const c = this.canvas, ps = this.pointers
    let hover = 0
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); ps.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ps.size === 1) this.moved = 0; this.onhover(null, 0, 0) })
    c.addEventListener('pointermove', e => {
      const p = ps.get(e.pointerId)
      if (!p) {
        if (e.pointerType === 'mouse' && performance.now() - hover > 60) { hover = performance.now(); this.onhover(this.nearest(e.clientX, e.clientY), e.clientX, e.clientY) }
        return
      }
      const dx = e.clientX - p.x, dy = e.clientY - p.y
      this.moved += Math.abs(dx) + Math.abs(dy)
      if (ps.size === 2) {
        const o = [...ps.entries()].find(([k]) => k !== e.pointerId)![1]
        this.zoom(Math.hypot(p.x - o.x, p.y - o.y) / Math.max(1, Math.hypot(e.clientX - o.x, e.clientY - o.y)))
      } else if (e.shiftKey) this.nudge(0, 0, dx * 0.0011)
      else this.nudge(dx * 0.0011, dy * 0.0011)
      p.x = e.clientX; p.y = e.clientY
    })
    const up = (e: PointerEvent) => {
      if (!ps.delete(e.pointerId) || e.type === 'pointercancel' || ps.size || this.moved > 6) return
      const id = this.nearest(e.clientX, e.clientY)
      if (id === null) this.highlight(null)
      else this.onpick(id)
    }
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('pointerleave', () => this.onhover(null, 0, 0))
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)) }, { passive: false })
  }

  private frame(now: number) {
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000)), s = this.spin, idle = this.calm || this.pointers.size ? 0 : 1
    this.last = now
    this.u.uTime.value += dt
    this.u.uPulse.value += (this.energy - this.u.uPulse.value) * Math.min(1, dt * 7)
    const k = Math.min(1, dt * 9)
    this.group.rotation.y += s.y * k * 5 + idle * dt * 0.035
    this.group.rotation.x = Math.min(1.4, Math.max(-1.4, this.group.rotation.x + s.x * k * 5))
    this.u.uW.value.x += s.w * k * 5 + idle * dt * 0.022
    this.u.uW.value.y += s.w * k * 2.5 + idle * dt * 0.013
    s.x *= 1 - k; s.y *= 1 - k; s.w *= 1 - k
    this.cam.position.z += (this.dist * this.fit - this.cam.position.z) * Math.min(1, dt * 6)
    this.cam.updateMatrixWorld(); this.group.updateMatrixWorld()
    this.gl.render(this.scene, this.cam)
    this.place()
  }

  private place() {
    const v = new THREE.Vector3(), taken: [number, number][] = []
    const order = this.data.clusters.map((c, i) => ({ i, n: c.count })).sort((a, b) => b.n - a.n)
    for (const { i } of order) {
      this.screen(this.data.clusters[i].center, 0, v)
      const clash = taken.some(([x, y]) => Math.abs(x - v.x) < 130 && Math.abs(y - v.y) < 26)
      const inside = v.z < 1 && v.x > this.inset.left + 60 && v.x < innerWidth - this.inset.right - 60 && v.y > 90 && v.y < innerHeight - this.inset.bottom - 40
      const el = this.labels[i], show = inside && !clash
      el.classList.toggle('off', !show)
      if (show) { taken.push([v.x, v.y]); el.style.transform = `translate(${v.x.toFixed(1)}px,${v.y.toFixed(1)}px) translate(-50%,-190%)` }
    }
  }
}
