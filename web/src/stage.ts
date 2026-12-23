import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { Atlas } from './api'
import { Delta } from './delta'
import type { Reading } from './gesture'
import type { Target } from './machine'
import { Mask, Spring } from './mask'
import type { Voice } from './mask'

export interface Part { key: string; name: string }
interface Label { el: HTMLElement; w: number; on: boolean; since: number }
const PITCH = 0.2, DIST = 7.6, LOOK = new THREE.Vector3(0, 0.1, 0)
/** From best to cheapest. Bloom fades before it is switched off, so stepping down cannot be seen as a jump. */
const LEVELS = [{ dpr: 2, bloom: 0.34 }, { dpr: 1.5, bloom: 0.34 }, { dpr: 1.25, bloom: 0.26 }, { dpr: 1, bloom: 0 }]
const BONES = [0, 1, 1, 2, 2, 3, 3, 4, 0, 5, 5, 6, 6, 7, 7, 8, 5, 9, 9, 10, 10, 11, 11, 12, 9, 13, 13, 14, 14, 15, 15, 16, 13, 17, 17, 18, 18, 19, 19, 20, 0, 17]

/** The one 3D scene: camera, mask, delta, hand cursor, picking and labels. It obeys; decisions live in the state machine. */
export class Stage {
  /** Whether some memories are lit now. */
  onlit: (on: boolean) => void = () => {}
  onlabel: (t: Target) => void = () => {}
  onready: () => void = () => {}
  readonly mask = new Mask()
  readonly delta = new Delta()
  readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  fps = 60
  level = 0
  private gl: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(36, 1, 0.1, 60)
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private glow = new Spring(LEVELS[0].bloom, 2)
  private yaw = 0; private pitch = PITCH; private vYaw = 0; private vPitch = 0
  private goYaw = 0; private goPitch = PITCH
  private mYaw = new Spring(0, 7); private mPitch = new Spring(0, 7); private vm = { x: 0, y: 0 }
  private zoomed = new Spring(1, 9)
  private fit = new Spring(1, 6)
  private shift = { x: new Spring(0, 7), y: new Spring(0, 7) }
  private lean = { x: new Spring(0, 3), y: new Spring(0, 3) }
  private near = new Spring(this.calm ? 0 : 1, 2.1)
  private fourth = { x: 0, y: 0, v: 0 }
  private held = false
  private homing = false
  private energy = 0
  private inset = { left: 0, right: 0, bottom: 0, top: 0 }
  private last = 0
  private time = 0
  private slow = 0
  private begun = false
  private isles: Label[] = []
  private names: Label[] = []
  private parts: Part[] = []
  private hover: Target = null
  private ring: THREE.Mesh
  private hand = { lines: new THREE.LineSegments(), dots: new THREE.Points(), a: new Spring(0, 12), last: null as Reading | null }
  private tween: { u: { value: number }; from: number; to: number; t: number; d: number; ease: (k: number) => number }[] = []
  private v = new THREE.Vector3()

  constructor(private canvas: HTMLCanvasElement, private labelBox: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.gl.toneMapping = THREE.AgXToneMapping
    this.gl.toneMappingExposure = 0.95
    this.scene.environment = studio(this.gl)
    const key = new THREE.DirectionalLight(0xf2f6ff, 1.5), rim = new THREE.DirectionalLight(0xffffff, 0.8)
    key.position.set(-3, 4, 4); rim.position.set(4, 1, -3)
    this.scene.add(key, rim, this.mask.group, this.delta.group)
    this.mask.group.position.y = 0.52
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 }, uC: this.delta.u.uHue },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv*2.0-1.0; vec4 m=modelViewMatrix*vec4(0.0,0.0,0.0,1.0); m.xy+=position.xy*0.034*-m.z*0.62; gl_Position=projectionMatrix*m; }',
      fragmentShader: 'uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ float d=length(vUv), w=fwidth(d); float r=smoothstep(w*1.6,0.0,abs(d-0.82)-w*0.5); gl_FragColor=vec4(mix(uC,vec3(1.0),0.5)*r*uA,1.0); }' }))
    this.ring.frustumCulled = false; this.ring.renderOrder = 8
    this.scene.add(this.ring, this.buildHand())
    const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 })
    this.composer = new EffectComposer(this.gl, target)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), LEVELS[0].bloom, 0.55, 0.62)
    this.composer.addPass(new RenderPass(this.scene, this.cam)); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass())
    addEventListener('resize', () => this.resize())
    document.addEventListener('visibilitychange', () => this.run())
    canvas.addEventListener('webglcontextrestored', () => { this.scene.environment = studio(this.gl); this.resize() })
    this.setHue(190); this.resize()
    this.mask.ready.catch(e => console.error('弦面模型加载失败', e)).finally(() => { this.begun = true; this.mask.appear.to = 1; if (this.calm) this.mask.appear.jump(1); this.onready() })
    this.run()
  }

  private run() { this.last = 0; this.gl.setAnimationLoop(document.hidden ? null : t => this.frame(t)) }

  // ---------------------------------------------------------------- data
  setParts(p: Part[]) {
    this.parts = p
    this.names = p.map(({ key, name }) => this.label(name, 'part', () => this.onlabel({ kind: 'part', key })))
    this.refill()
  }
  load(a: Atlas, hue: number) {
    this.setHue(hue)
    this.delta.load(a, hue)
    this.isles = a.clusters.map((c, i) => { const l = this.label(c.label, 'isle', () => this.onlabel({ kind: 'cluster', c: i })); l.el.title = `${c.count} 段记忆`; return l })
    this.refill()
    this.hover = null
    this.delta.u.uFade.value = 0
    this.ease(this.delta.u.uFade, 1, 1.4)
    this.onlit(false)
  }
  months(m: [string, number][]) { this.delta.months(m) }
  private setHue(h: number) {
    this.mask.setHue(h)
    this.scene.background = new THREE.Color().setHSL(h / 360, 0.34, 0.012)
  }

  /** Light up some memories and dim the rest; null returns to the full view. With `flow`, light first travels up the
   *  river to them. Returns how many of them are on the map. */
  highlight(ids: Iterable<number> | null, flow = false): number {
    const n = ids ? this.delta.mark(ids) : 0, u = this.delta.u
    this.ease(u.uFocus, n ? 1 : 0, 0.45)
    if (n && flow && !this.calm) {
      u.uQuery.value = 0; u.uArrive.value = 0
      this.ease(u.uQuery, 1.25, 2.1, k => k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2)
      this.ease(u.uArrive, 1, 2.1, k => Math.min(1, Math.max(0, (k - 0.66) / 0.2)))
    } else if (n) { this.stop(u.uQuery, 2); this.stop(u.uArrive, 1) }
    this.onlit(n > 0)
    return n
  }
  cluster(c: number) { return this.delta.data.points.filter(p => p[5] === c).map(p => p[0]) }
  between(a: number, b: number) { return this.delta.data.points.filter(p => p[6] != null && p[6] >= a && p[6] < b).map(p => p[0]) }
  setEnergy(v: number) { this.energy = v; this.mask.setLevel(v) }
  setVoice(v: Voice) { this.mask.setVoice(v) }

  // ---------------------------------------------------------------- motion
  /** Someone took hold: stop coasting right away. */
  hold() { this.held = true; this.homing = false; this.vYaw = this.vPitch = this.vm.x = this.vm.y = 0; this.goYaw = this.yaw; this.goPitch = this.pitch; this.mYaw.to = this.mYaw.x; this.mPitch.to = this.mPitch.x }
  /** dx, dy in screen widths / heights. Apart, the mask itself turns in your hands; whole, you walk around the scene. */
  turn(dx: number, dy: number) {
    this.homing = false
    if (this.mask.apart.to > 0.5) { this.mYaw.to += dx * 3.4; this.mPitch.to = Math.min(0.9, Math.max(-0.9, this.mPitch.to + dy * 2.2)) }
    else { this.goYaw -= dx * 3.4; this.goPitch = Math.min(1.25, Math.max(-0.06, this.goPitch + dy * 2)) }
  }
  throw(vx: number, vy: number) {
    this.held = false
    if (this.calm) return
    if (this.mask.apart.to > 0.5) { this.vm.x = vx * 3.4; this.vm.y = vy * 2.2 } else { this.vYaw = -vx * 3.4; this.vPitch = vy * 2 }
  }
  turnFourth(d: number) { this.fourth.v += d * 9 }
  zoom(f: number) { this.homing = false; this.zoomed.to = Math.min(1.9, Math.max(0.42, this.zoomed.to * f)) }
  explode(to: 0 | 1) { this.mask.pull(null); this.mask.apart.to = to; this.vm.x = this.vm.y = 0; if (!to) { this.mYaw.to = Math.round(this.mYaw.x / (2 * Math.PI)) * 2 * Math.PI; this.mPitch.to = 0 } }
  pull(v: number) { this.mask.pull(v) }
  home() {
    this.homing = true; this.vYaw = this.vPitch = 0; this.zoomed.to = 1
    this.goYaw = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = PITCH
  }
  /** Jump past the rest of the opening, quickly but not abruptly. */
  skip() { this.mask.appear.w = 11; this.near.w = 8 }
  /** Parallax: the view leans a little with the pointer. x, y in -1..1. */
  peek(x: number, y: number) { if (!this.calm) { this.lean.x.to = x; this.lean.y.to = y } }
  setInset(left: number, right: number, bottom: number, top = 0) { this.inset = { left, right, bottom, top }; this.resize() }

  // ---------------------------------------------------------------- picking
  private project = (v: THREE.Vector3) => { v.project(this.cam); v.x = (v.x + 1) / 2 * innerWidth; v.y = (1 - v.y) / 2 * innerHeight; return v }
  /** What is under this point. `reach` in pixels: larger for fingers and hands. */
  pick(x: number, y: number, reach = 15): Target {
    const v = this.v, focus = this.delta.u.uFocus.value > 0.5
    let best = reach * reach, id: number | null = null, z = 1
    this.delta.data.points.forEach((p, i) => {
      if (focus && !this.delta.hot[i]) return
      this.project(this.delta.at(i, v))
      const d = (v.x - x) ** 2 + (v.y - y) ** 2
      if (v.z < 1 && d < best) { best = d; id = p[0]; z = v.z }
    })
    const m = this.mask.hit(x, y, reach + 4, this.project)
    if (m && (id === null || m.z < z)) return this.mask.apart.to > 0.5 ? { kind: 'part', key: this.parts[m.g]?.key ?? '' } : { kind: 'mask' }
    return id === null ? null : { kind: 'memory', id }
  }
  /** Screen position of a target, for snapping and tooltips. */
  spot(t: Target): { x: number; y: number } | null {
    const v = this.v
    if (t?.kind === 'memory') { const i = this.delta.where(t.id); if (i === undefined) return null; this.project(this.delta.at(i, v)) }
    else if (t?.kind === 'part') this.project(this.mask.anchor(this.parts.findIndex(p => p.key === t.key), v))
    else return null
    return { x: v.x, y: v.y }
  }
  /** Step through memories without a pointer: the lit ones, or all of them. */
  neighbour(id: number | null, by: number): number | null {
    const focus = this.delta.u.uFocus.value > 0.5, ids = this.delta.data.points.filter((_, i) => !focus || this.delta.hot[i]).map(p => p[0])
    if (!ids.length) return null
    const at = id === null ? -1 : ids.indexOf(id)
    return ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length]
  }
  setHover(t: Target) {
    this.hover = t
    this.mask.touch(t?.kind === 'part' ? this.parts.findIndex(p => p.key === t.key) : t?.kind === 'mask' ? -1 : null)
    this.names.forEach((l, i) => l.el.classList.toggle('near', t?.kind === 'part' && this.parts[i].key === t.key))
    this.canvas.classList.toggle('aim', !!t)
  }

  // ---------------------------------------------------------------- hand cursor
  private buildHand() {
    const g = new THREE.BufferGeometry(), d = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BONES.length * 2 * 3), 3)); d.setAttribute('position', new THREE.BufferAttribute(new Float32Array(42 * 3), 3))
    const o = { transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }
    this.hand.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial(o)); this.hand.dots = new THREE.Points(d, new THREE.PointsMaterial({ ...o, size: 0.018, sizeAttenuation: true }))
    this.hand.lines.frustumCulled = this.hand.dots.frustumCulled = false; this.hand.lines.renderOrder = this.hand.dots.renderOrder = 9
    const box = new THREE.Group(); box.add(this.hand.lines, this.hand.dots); box.name = 'hand'
    return box
  }
  /** Show what the camera sees. null hides it. */
  setHands(r: Reading | null) { this.hand.last = r?.hands.length ? r : this.hand.last; this.hand.a.to = r?.hands.length ? (r.stage === 'lost' ? 0.25 : r.stage === 'active' ? 1 : 0.55) : 0 }
  private drawHand(dt: number) {
    const { lines, dots, a, last } = this.hand, o = a.step(dt)
    lines.visible = dots.visible = o > 0.01 && !!last
    if (!lines.visible || !last) return
    const D = 3.2, hh = Math.tan(this.cam.fov * Math.PI / 360) * D, e = 0.15, p = lines.geometry.attributes.position as THREE.BufferAttribute, q = dots.geometry.attributes.position as THREE.BufferAttribute
    // View offset moves the picture, so undo it here: the hand belongs to the screen, not to the scene's centre.
    const ox = this.cam.view ? this.cam.view.offsetX / innerWidth * 2 : 0, oy = this.cam.view ? this.cam.view.offsetY / innerHeight * 2 : 0
    const put = (l: { x: number; y: number; z?: number }) => this.v.set((((1 - l.x) - e) / (1 - 2 * e) * 2 - 1 + ox) * hh * this.cam.aspect, (1 - (l.y - e) / (1 - 2 * e) * 2 - oy) * hh, -D - (l.z ?? 0) * 1.4).applyMatrix4(this.cam.matrixWorld)
    let n = 0, m = 0
    for (const h of last.hands) { for (const b of BONES) { put(h[b]); p.setXYZ(n++, this.v.x, this.v.y, this.v.z) } for (const k of h) { put(k); q.setXYZ(m++, this.v.x, this.v.y, this.v.z) } }
    lines.geometry.setDrawRange(0, n); dots.geometry.setDrawRange(0, m); p.needsUpdate = q.needsUpdate = true
    for (const o2 of [lines, dots]) { const mat = o2.material as THREE.LineBasicMaterial; mat.opacity = o * (o2 === lines ? 0.6 : 0.95); mat.color.copy(last.stage === 'active' ? WARM : this.delta.u.uHue.value) }
  }

  // ---------------------------------------------------------------- frame
  private ease(u: { value: number }, to: number, d: number, ease = (k: number) => 1 - (1 - k) ** 3) {
    this.tween = this.tween.filter(t => t.u !== u)
    if (this.calm || d === 0) { u.value = to; return }
    this.tween.push({ u, from: u.value, to, t: 0, d, ease })
  }
  private stop(u: { value: number }, v: number) { this.tween = this.tween.filter(t => t.u !== u); u.value = v }

  private resize() {
    const w = innerWidth, h = innerHeight, { left, right, bottom, top } = this.inset, dpr = Math.min(devicePixelRatio, LEVELS[this.level].dpr)
    this.gl.setPixelRatio(dpr); this.gl.setSize(w, h, false)
    this.composer.setPixelRatio(dpr); this.composer.setSize(w, h)
    this.cam.aspect = w / h
    // Step back until the scene fits the space that the panels leave free.
    this.fit.to = Math.max(1, h * 0.92 / Math.max(180, Math.min((w - left - right) * 1.02, h - bottom - top)))
    this.shift.x.to = (right - left) / 2; this.shift.y.to = (bottom - top) / 2
    if (!this.begun) { this.fit.jump(this.fit.to); this.shift.x.jump(this.shift.x.to); this.shift.y.jump(this.shift.y.to) }
    const u = this.delta.u
    u.uView.value.set(w * dpr, h * dpr); u.uPx.value = dpr; u.uScale.value = h * dpr * 0.062
  }

  private frame(now: number) {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60, dt = Math.min(0.05, Math.max(0.001, raw))
    this.last = now; this.time += dt
    this.pace(raw)
    for (const t of this.tween) { t.t += dt; t.u.value = t.from + (t.to - t.from) * t.ease(Math.min(1, t.t / t.d)) }
    this.tween = this.tween.filter(t => t.t < t.d)

    // Held: follow closely. Let go: coast, and lose speed evenly over time.
    const drag = Math.exp(-dt * 2.6)
    if (!this.held) { this.goYaw += this.vYaw * dt; this.goPitch = Math.min(1.25, Math.max(-0.06, this.goPitch + this.vPitch * dt)); this.vYaw *= drag; this.vPitch *= drag; this.mYaw.to += this.vm.x * dt; this.mPitch.to = Math.min(0.9, Math.max(-0.9, this.mPitch.to + this.vm.y * dt)); this.vm.x *= drag; this.vm.y *= drag }
    const k = 1 - Math.exp(-dt * (this.calm ? 60 : this.homing ? 5 : 20))
    this.yaw += (this.goYaw - this.yaw) * k; this.pitch += (this.goPitch - this.pitch) * k
    this.fourth.v *= Math.exp(-dt * 7)
    const idle = this.calm ? 0 : dt, w = this.delta.u.uW.value
    w.x += this.fourth.v * dt + idle * 0.03; w.y += this.fourth.v * dt * 0.5 + idle * 0.018

    const u = this.delta.u
    u.uTime.value = this.time
    u.uPulse.value += (this.energy - u.uPulse.value) * Math.min(1, dt * 7)
    const heavy = this.calm ? 60 : 20
    this.mask.group.rotation.set(this.mPitch.step(dt, this.mask.apart.to > 0.5 ? heavy : 6), this.mYaw.step(dt, this.mask.apart.to > 0.5 ? heavy : 6), 0)
    this.near.to = this.begun ? 0 : 1
    this.mask.update(dt, this.time, this.calm)

    const near = this.near.step(dt), sway = this.calm ? 0 : Math.sin(this.time * 0.21) * 0.035
    const yaw = this.yaw + sway - this.lean.x.step(dt) * 0.06 - near * 0.7, pitch = this.pitch + this.lean.y.step(dt) * 0.03 + near * 0.1
    const d = u.uDist.value = DIST * this.fit.step(dt) * this.zoomed.step(dt) * (1 - near * 0.55) * (1 + 0.06 * this.mask.apart.x)
    this.cam.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d).add(LOOK)
    this.cam.lookAt(LOOK)
    this.cam.setViewOffset(innerWidth, innerHeight, this.shift.x.step(dt), this.shift.y.step(dt), innerWidth, innerHeight)
    this.cam.updateMatrixWorld()

    const spot = (this.ring.material as THREE.ShaderMaterial).uniforms.uA, i = this.hover?.kind === 'memory' ? this.delta.where(this.hover.id) : undefined
    if (i !== undefined) this.delta.at(i, this.ring.position)
    spot.value += ((i !== undefined ? 1 : 0) - spot.value) * Math.min(1, dt * 16)
    this.ring.visible = spot.value > 0.01
    this.drawHand(dt)
    this.bloom.strength = this.glow.step(dt); this.bloom.enabled = this.bloom.strength > 0.01
    this.composer.render(dt)
    this.place(now)
  }

  /** Step quality down when the frame rate stays under 45. Never back up, or it would swing to and fro. */
  private pace(raw: number) {
    if (raw > 0.5) return
    this.fps += (1 / Math.max(raw, 0.001) - this.fps) * 0.04
    this.slow = this.fps < 45 && this.time > 4 ? this.slow + raw : 0
    if (this.slow > 1.5 && this.level < LEVELS.length - 1) { this.level++; this.slow = 0; this.fps = 60; this.glow.to = LEVELS[this.level].bloom; this.resize() }
  }

  // ---------------------------------------------------------------- labels
  private label(text: string, cls: string, click: () => void): Label {
    const el = document.createElement('button')
    el.type = 'button'; el.className = cls + ' off'; el.textContent = text; el.tabIndex = -1
    el.addEventListener('click', click)
    return { el, w: 0, on: false, since: 0 }
  }
  private refill() { this.labelBox.replaceChildren(...this.isles.map(l => l.el), ...this.names.map(l => l.el)); for (const l of [...this.isles, ...this.names]) l.w = l.el.offsetWidth }

  /** Larger islands choose first. A label needs clear room to appear but only leaves when it really collides,
   *  and keeps its state for a moment, so turning never makes it blink. */
  private place(now: number) {
    const v = this.v, taken: [number, number, number][] = [], { left, right, bottom, top } = this.inset
    const settle = (l: Label, want: boolean, x: number, y: number) => {
      if (want !== l.on && now - l.since > 260) { l.on = want; l.since = now; l.el.classList.toggle('off', !want); l.el.tabIndex = want ? 0 : -1 }
      if (l.on || now - l.since < 400) l.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`
      if (l.on) taken.push([x, y, l.w])
    }
    const free = (l: Label, x: number, y: number) => { const pad = l.on ? -4 : 12; return !taken.some(([a, b, w]) => Math.abs(a - x) < (w + l.w) / 2 + pad && Math.abs(b - y) < 24 + pad) }
    const inside = (l: Label, x: number, y: number) => { const p = l.on ? 0 : 10; return x - l.w / 2 > left + p && x + l.w / 2 < innerWidth - right - p && y > top + 24 + p && y < innerHeight - bottom - 24 - p }
    const open = this.mask.apart.x
    this.names.forEach((l, i) => { this.project(this.mask.anchor(i, v)); settle(l, open > 0.6 && v.z < 1 && inside(l, v.x, v.y), v.x, v.y) })
    const cs = this.delta.data.clusters, order = cs.map((c, i) => ({ i, n: c.count })).sort((a, b) => b.n - a.n)
    for (const { i } of order) {
      const l = this.isles[i], h = this.delta.homes[i]
      if (!l || !h) continue
      this.project(v.set(h.x, h.y + this.delta.sizes[i] * 0.62 + 0.1, h.z))
      const x = v.x, y = v.y, z = v.z, behind = this.mask.hit(x, y, 26, this.project), hidden = !!behind && behind.z < z
      settle(l, z < 1 && open < 0.4 && this.mask.appear.x > 0.9 && !hidden && inside(l, x, y) && free(l, x, y), x, y)
    }
  }
}
const WARM = new THREE.Color(1, 0.55, 0.4)

/** Soft boxes in a dark room: what the ceramic reflects. */
function studio(gl: THREE.WebGLRenderer) {
  const s = new THREE.Scene(), pm = new THREE.PMREMGenerator(gl)
  s.background = new THREE.Color(0.012, 0.018, 0.022)
  const box = (x: number, y: number, z: number, w: number, h: number, c: THREE.Color) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m) }
  box(-5, 4, 4, 4, 5, new THREE.Color(3.2, 3.4, 3.5)); box(6, 1, 1, 1.4, 7, new THREE.Color(2.2, 2.8, 3)); box(0, -5, 2, 8, 3, new THREE.Color(0.12, 0.2, 0.22)); box(1, 3, -6, 6, 1.2, new THREE.Color(1.6, 2, 2.1))
  const t = pm.fromScene(s, 0.03).texture
  pm.dispose(); s.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose() } })
  return t
}
