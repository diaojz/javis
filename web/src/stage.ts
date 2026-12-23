import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { Atlas } from './api'
import type { Target } from './machine'
import type { Want } from './bonds'
import { GROUND, HEART } from './glsl'
import { LEVELS, Pace } from './pace'
import type { Quality } from './pace'
import { clamp, Spring } from './spring'
import { ORIGIN, Tree } from './tree'
import type { Form, Voice } from './tree'
import type { Face, Look } from './face'
import type { Cue, Tune } from './sfx'
import type { Suit } from './suit'

export interface Part { key: string; name: string }
interface Label { el: HTMLElement; w: number; on: boolean; since: number }
const PITCH = 0.13, DIST = 7.0, LOOK = new THREE.Vector3(0, 0.12, 0), LOW = -0.12, HIGH = 1.2

/** The one 3D scene: camera, tree, picking and labels. It obeys; decisions live in the state machine. */
export class Stage {
  /** Whether some memories are lit now. */
  onlit: (on: boolean) => void = () => {}
  onlabel: (t: Target) => void = () => {}
  onready: () => void = () => {}
  /** The picture makes a noise. */
  oncue: (k: Cue, tune?: Tune) => void = () => {}
  readonly tree = new Tree()
  readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  readonly pace: Pace
  /** The topic we are looking at, for stepping to the next one. */
  topic = -1
  private gl: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(36, 1, 0.1, 60)
  private composer: EffectComposer
  private bloom: UnrealBloomPass
  private glow = new Spring(0, 2)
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
  private time = 0
  private born = 0
  private hurry = 1
  private told = false
  private aimAt: { x: number; y: number } | null = null
  private screen = new Float32Array(0)
  private screenAt = -1e9
  private close: { i: number; d: number }[] = []
  private wants: Want[] = []
  private tip = new THREE.Vector3()
  private begun = false
  private isles: Label[] = []
  private names: Label[] = []
  private parts: Part[] = []
  private hover: Target = null
  private ring: THREE.Mesh
  private sky: THREE.Mesh
  private tween: { u: { value: number }; from: number; to: number; t: number; d: number; ease: (k: number) => number }[] = []
  private v = new THREE.Vector3()

  constructor(private canvas: HTMLCanvasElement, private labelBox: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.gl.toneMapping = THREE.ACESFilmicToneMapping
    this.gl.toneMappingExposure = 0.92
    this.pace = new Pace(this.gl.getContext() as WebGL2RenderingContext, localStorage.getItem('quality') === 'even' ? 'even' : 'max')
    this.pace.onlevel = () => { this.glow.to = LEVELS[this.pace.level].bloom; this.resize() }
    this.scene.add(this.sky = dome(this.tree.u), this.tree.group)
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 }, uC: this.tree.u.uHue },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv*2.0-1.0; vec4 m=modelViewMatrix*vec4(0.0,0.0,0.0,1.0); m.xy+=position.xy*0.034*-m.z*0.62; gl_Position=projectionMatrix*m; }',
      fragmentShader: 'uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ float d=length(vUv), w=fwidth(d); float r=smoothstep(w*1.6,0.0,abs(d-0.82)-w*0.5); gl_FragColor=vec4(mix(uC,vec3(1.0),0.5)*r*uA,1.0); }' }))
    this.ring.frustumCulled = false; this.ring.renderOrder = 8
    this.scene.add(this.ring)
    const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: LEVELS[this.pace.level].samples })
    this.composer = new EffectComposer(this.gl, target)
    this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0, 0.7, 0.5)
    this.glow.jump(LEVELS[this.pace.level].bloom)
    this.composer.addPass(new RenderPass(this.scene, this.cam)); this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass())
    addEventListener('resize', () => this.resize())
    document.addEventListener('visibilitychange', () => this.run())
    canvas.addEventListener('webglcontextrestored', () => { this.pace.restart(); this.resize() })
    this.setHue(190); this.resize()
    this.run()
  }

  private run() { this.pace.restart(); this.gl.setAnimationLoop(document.hidden ? null : t => this.frame(t)) }

  // ---------------------------------------------------------------- data
  setParts(p: Part[]) {
    this.parts = p
    this.names = p.map(({ key, name }) => this.label(name, 'part', () => this.onlabel({ kind: 'part', key })))
    this.refill()
  }
  /** `fresh`: another person's tree, which grows from the ground. Otherwise new memories just fade in. */
  load(a: Atlas, hue: number, fresh = true) {
    this.setHue(hue)
    this.tree.load(a, hue)
    this.isles = a.clusters.map((c, i) => { const l = this.label(c.label, 'isle', () => this.onlabel({ kind: 'cluster', c: i })); l.el.title = `${c.count} 段记忆`; return l })
    this.refill()
    this.hover = null
    this.topic = -1; this.close = []; this.screenAt = -1e9; this.screen = new Float32Array(a.points.length * 3)
    if (fresh) { this.born = this.calm ? 1 : this.begun ? 0.25 : 0; this.hurry = 1; if (this.want === 'tree' && a.points.length) this.oncue('grow') } else { this.tree.u.uFade.value = 0; this.ease(this.tree.u.uFade, 1, 1.4) }
    if (!this.begun) { this.begun = true; this.resize() }
    this.pace.poke(5000)
    this.onlit(false)
  }
  /** The same memories around a helmet instead of in a tree, and back. What is lit stays lit. */
  async setForm(f: Form) {
    this.want = f
    if (f === 'suit' && !this.suit) {
      const { Suit } = await import('./suit'), s = this.suit ?? new Suit(this.tree, this.gl)
      this.suit = s
      try { await s.ready } catch { this.suit = null; this.want = 'tree'; throw new Error('战甲模型加载失败，刷新页面再试') }
      s.setVoice(this.voice); s.setFace(...this.mask); s.up = this.visorUp; s.oncue = (k, tune) => this.oncue(k, tune)
    }
    if (this.want !== f || this.tree.form === f) return           // changed again while loading
    const t = this.tree, u = t.u, lit = u.uFocus.value > 0.5 || this.tween.some(x => x.u === u.uFocus && x.to === 1) ? t.data.points.filter((_, i) => t.hot[i]).map(p => p[0]) : []
    t.form = f; this.scene.remove(this.suit!.group)
    if (f === 'suit') { this.scene.add(this.suit!.group); this.suit!.assemble(this.yaw) } else this.oncue('bloom')
    if (this.begun) {
      t.load(t.data, this.hue); this.close = []; this.screenAt = -1e9
      this.stop(u.uFocus, 0)
      if (lit.length) { t.mark(lit); this.stop(u.uFocus, 1) }
      this.stop(u.uFade, 0); this.ease(u.uFade, 1, 1.2)
      if (this.topic >= 0) this.visit(this.topic)
    }
    this.pace.poke(5000)
  }
  private suit: Suit | null = null
  private want: Form = 'tree'
  private mask: [Face | null, Look] = [null, 'holo']
  private visorUp = false
  setFace(f: Face | null, look: Look) { this.mask = [f, look]; this.suit?.setFace(f, look); this.pace.poke(2000) }
  setVisor(up: boolean) { this.visorUp = up; if (this.suit) this.suit.up = up; this.pace.poke(2500) }
  /** Is this place on the screen covered by the helmet? `depth`: how far away it is. */
  private covered(x: number, y: number, depth = Infinity) {
    if (this.tree.form !== 'suit') return false
    const c = this.mid.copy(ORIGIN), d = c.distanceTo(this.cam.position), s = innerHeight / (2 * Math.tan(this.cam.fov * Math.PI / 360) * d)
    this.project(c)
    return depth > d && ((x - c.x) / (0.58 * s)) ** 2 + ((y - c.y) / (0.86 * s)) ** 2 < 1
  }
  /** Move words that belong to something behind the helmet sideways until none of them lie on it. */
  private beside(x: number, y: number, w: number, depth: number) {
    if (this.tree.form !== 'suit') return x
    const c = this.mid.copy(ORIGIN), d = c.distanceTo(this.cam.position), s = innerHeight / (2 * Math.tan(this.cam.fov * Math.PI / 360) * d)
    if (depth <= d) return x
    this.project(c)
    const room = 0.58 * s * Math.sqrt(Math.max(0, 1 - ((y - c.y) / (0.86 * s)) ** 2))
    return room && Math.abs(x - c.x) < room + w / 2 + 8 ? c.x + Math.sign(x - c.x || 1) * (room + w / 2 + 8) : x
  }
  private mid = new THREE.Vector3()
  months(m: [string, number][]) { this.tree.months(m) }
  private hue = 190
  private setHue(h: number) { this.hue = h; this.tree.setHue(h) }
  setQuality(q: Quality) { localStorage.setItem('quality', q); this.pace.set(q); this.pace.poke() }

  /** Light up some memories and dim the rest; null returns to the full view. With `flow`, light first travels up the
   *  river to them. Returns how many of them are on the map. */
  highlight(ids: Iterable<number> | null, flow = false): number {
    this.pace.poke(4000)
    if (!ids) this.topic = -1
    const n = ids ? this.tree.mark(ids) : 0, u = this.tree.u
    this.ease(u.uFocus, n ? 1 : 0, 0.45)
    if (n && flow && !this.calm) {
      u.uQuery.value = 0; u.uArrive.value = 0
      this.ease(u.uQuery, 1.25, 2.4, k => k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2)
      this.ease(u.uArrive, 1, 2.4, k => clamp((k - 0.62) / 0.2))
      this.wave(ORIGIN, 0.5); this.oncue(this.tree.form === 'suit' ? 'scan' : 'recall')
    } else if (n) { this.stop(u.uQuery, 2); this.stop(u.uArrive, 1) }
    this.onlit(n > 0)
    return n
  }
  cluster(c: number) { return this.tree.data.points.filter(p => p[5] === c).map(p => p[0]) }
  between(a: number, b: number) { return this.tree.data.points.filter(p => p[6] != null && p[6] >= a && p[6] < b).map(p => p[0]) }
  setEnergy(v: number) { this.energy = v; this.tree.setLevel(v); this.suit?.setLevel(v); if (v > 0.02) this.pace.poke(1500) }
  setVoice(v: Voice) { this.voice = v; this.tree.setVoice(v); this.suit?.setVoice(v); this.pace.poke(v === 'idle' ? 1500 : 60000) }
  /** A ring of light spreads from here through the whole tree. */
  wave(at: THREE.Vector3, power = 1) {
    if (this.calm) return
    const u = this.tree.u, k = { value: 0 }
    u.uWave.value.set(at.x, at.y, at.z, 0); this.pulse = { k, power }
    this.tween = this.tween.filter(t => t.d !== 2.6); this.tween.push({ u: k, from: 0, to: 1, t: 0, d: 2.6, ease: q => q })
    this.pace.poke(3000)
  }
  private voice: Voice = 'idle'
  private pulse: { k: { value: number }; power: number } | null = null

  // ---------------------------------------------------------------- motion
  /** Someone took hold: stop coasting right away. */
  hold() { this.pace.poke(); this.held = true; this.homing = false; this.vYaw = this.vPitch = this.vm.x = this.vm.y = 0; this.goYaw = this.yaw; this.goPitch = this.pitch; this.mYaw.to = this.mYaw.x; this.mPitch.to = this.mPitch.x }
  /** dx, dy in screen widths / heights. Opened, the functions turn in your hands; whole, you walk around the tree. */
  turn(dx: number, dy: number) {
    this.pace.poke()
    this.homing = false
    if (this.tree.apart.to > 0.5) { this.mYaw.to += dx * 3.4; this.mPitch.to = Math.min(0.9, Math.max(-0.9, this.mPitch.to + dy * 2.2)) }
    else { this.goYaw -= dx * 3.4; this.goPitch = clamp(this.goPitch + dy * 2, LOW, HIGH) }
  }
  throw(vx: number, vy: number) {
    this.held = false
    if (this.calm) return
    if (this.tree.apart.to > 0.5) { this.vm.x = vx * 3.4; this.vm.y = vy * 2.2 } else { this.vYaw = -vx * 3.4; this.vPitch = vy * 2 }
  }
  turnFourth(d: number) { this.pace.poke(); this.fourth.v += d * 9 }
  zoom(f: number) { this.pace.poke(); this.homing = false; this.zoomed.to = clamp(this.zoomed.to * f, 0.3, 1.8) }
  explode(to: 0 | 1) {
    // The visor of the suit makes its own noise when it moves.
    if (this.tree.apart.to !== to) { this.wave(ORIGIN, 0.8); if (this.tree.form === 'tree') this.oncue(to ? 'open' : 'close') }
    this.pace.poke(); this.tree.apart.w = 5.6; this.tree.apart.to = to; this.vm.x = this.vm.y = 0; if (!to) { this.mYaw.to = Math.round(this.mYaw.x / (2 * Math.PI)) * 2 * Math.PI; this.mPitch.to = 0 }
  }
  /** The topic next to the one we are at. */
  next(by: number) { const r = this.tree.ring, k = r.indexOf(this.topic); return r.length ? r[k < 0 ? (by > 0 ? 0 : r.length - 1) : (k + by + r.length) % r.length] : -1 }
  /** Light spreads from one memory. */
  ripple(id: number) { const i = this.tree.where(id); if (i === undefined) return; this.wave(this.tree.at(i, this.v)); this.oncue(this.tree.form === 'suit' ? 'blip' : 'bell', { n: id, pan: this.project(this.tree.at(i, this.v)).x / innerWidth * 1.4 - 0.7 }) }
  /** Walk up to a topic. */
  visit(c: number) {
    const h = this.tree.homes[c]
    if (!h) return
    const a = Math.atan2(h.x, h.z)
    this.topic = c; this.pace.poke(3500); this.homing = true; this.vYaw = this.vPitch = 0; this.zoomed.to = 0.66
    this.goYaw = a + Math.round((this.yaw - a) / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = 0.06
  }
  home() {
    this.pace.poke(3500); this.homing = true; this.vYaw = this.vPitch = 0; this.zoomed.to = 1; this.topic = -1
    this.goYaw = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = PITCH
  }
  /** Jump past the rest of the opening, quickly but not abruptly. */
  skip() { this.hurry = 5; this.near.w = 8; this.pace.poke() }
  /** A hand is in view: stay at the full frame rate. */
  wake() { this.pace.poke(1200) }
  /** Parallax: the view leans a little with the pointer. x, y in -1..1. */
  peek(x: number, y: number) { this.pace.poke(1800); if (!this.calm) { this.lean.x.to = x; this.lean.y.to = y } }
  setInset(left: number, right: number, bottom: number, top = 0) { this.inset = { left, right, bottom, top }; this.resize() }

  // ---------------------------------------------------------------- picking
  private project = (v: THREE.Vector3) => { v.project(this.cam); v.x = (v.x + 1) / 2 * innerWidth; v.y = (1 - v.y) / 2 * innerHeight; return v }
  /** Screen positions of all memories, worked out at most once per moment no matter how many ask. */
  private look(age: number) {
    const now = performance.now()
    if (now - this.screenAt > age) { this.screenAt = now; this.tree.project(this.vp.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse), innerWidth, innerHeight, this.screen)
      // Nobody can point at what is behind the helmet.
      if (this.tree.form === 'suit') for (let i = 0, s = this.screen; i < s.length; i += 3) if (s[i + 2] > 0 && this.covered(s[i], s[i + 1], s[i + 2])) s[i + 2] = 0
    }
    return this.screen
  }
  private vp = new THREE.Matrix4()
  /** Where the pointer or the fingertip is. The tree reaches for it. null: nobody is there. */
  aim(x: number | null, y = 0) { this.aimAt = x === null ? null : { x, y }; if (x === null) this.close = [] }
  /** What is under this point. `reach` in pixels: larger for fingers and hands. What was chosen last holds on a little
   *  longer (`keep`), so a trembling hand does not flicker between neighbours. */
  pick(x: number, y: number, reach = 15, keep: Target = null): Target {
    const v = this.v, open = this.tree.apart.to > 0.5
    if (open) {
      let best: number = Math.max(46, reach * 2.2) * (1 / Math.max(0.7, this.zoomed.x)), k = -1
      this.parts.forEach((p, i) => { this.project(this.tree.anchor(i, v)); const d = Math.hypot(v.x - x, v.y - y) * (keep?.kind === 'part' && keep.key === p.key ? 0.7 : 1); if (v.z < 1 && d < best) { best = d; k = i } })
      if (k >= 0) return { kind: 'part', key: this.parts[k].key }
    }
    const s = this.look(12), focus = this.tree.u.uFocus.value > 0.5, ps = this.tree.data.points, held = keep?.kind === 'memory' ? this.tree.where(keep.id) : undefined
    let best = 1, at = -1
    for (let i = 0; i < ps.length; i++) {
      if ((focus && !this.tree.hot[i]) || s[i * 3 + 2] <= 0) continue
      const r = i === held ? reach * 1.7 : reach, d = ((s[i * 3] - x) ** 2 + (s[i * 3 + 1] - y) ** 2) / (r * r)
      if (d < best) { best = d; at = i }
    }
    if (at >= 0) return { kind: 'memory', id: ps[at][0] }
    if (this.tree.form === 'suit') return this.covered(x, y) ? { kind: 'heart' } : null
    this.project(v.copy(ORIGIN))
    return Math.hypot(v.x - x, v.y - y) < Math.max(24, innerHeight * 0.62 / this.tree.u.uDist.value * 0.62) ? { kind: 'heart' } : null
  }
  /** Screen position of a target, for snapping and tooltips. */
  spot(t: Target): { x: number; y: number } | null {
    const v = this.v
    if (t?.kind === 'memory') { const i = this.tree.where(t.id); if (i === undefined) return null; this.project(this.tree.at(i, v)) }
    else if (t?.kind === 'part') this.project(this.tree.anchor(this.parts.findIndex(p => p.key === t.key), v))
    else return null
    return { x: v.x, y: v.y }
  }
  /** On which side of this memory there is room for words: away from its relatives. */
  side(id: number): 1 | -1 {
    const i = this.tree.where(id)
    if (i === undefined) return 1
    const x = this.project(this.tree.at(i, this.v)).x, k = this.tree.kin(i)
    return k.reduce((n, j) => n + Math.sign(this.project(this.tree.at(j, this.v)).x - x), 0) > 0 ? -1 : 1
  }
  /** Step through memories without a pointer: the lit ones, or all of them. */
  neighbour(id: number | null, by: number): number | null {
    const focus = this.tree.u.uFocus.value > 0.5, ids = this.tree.data.points.filter((_, i) => !focus || this.tree.hot[i]).map(p => p[0])
    if (!ids.length) return null
    const at = id === null ? -1 : ids.indexOf(id)
    return ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length]
  }
  setHover(t: Target) {
    if (t?.kind !== 'memory' || this.hover?.kind !== 'memory' || t.id !== this.hover.id) this.hoverAt = this.time
    this.hover = t; this.pace.poke()
    this.tree.touch(t?.kind === 'part' ? this.parts.findIndex(p => p.key === t.key) : t?.kind === 'heart' ? -1 : null)
    this.names.forEach((l, i) => l.el.classList.toggle('near', t?.kind === 'part' && this.parts[i].key === t.key))
    this.canvas.classList.toggle('aim', !!t)
  }

  // ---------------------------------------------------------------- frame
  private ease(u: { value: number }, to: number, d: number, ease = (k: number) => 1 - (1 - k) ** 3) {
    this.tween = this.tween.filter(t => t.u !== u)
    if (this.calm || d === 0) { u.value = to; return }
    this.tween.push({ u, from: u.value, to, t: 0, d, ease })
  }
  private stop(u: { value: number }, v: number) { this.tween = this.tween.filter(t => t.u !== u); u.value = v }

  private resize() {
    const w = innerWidth, h = innerHeight, { left, right, bottom, top } = this.inset, dpr = Math.min(devicePixelRatio, LEVELS[this.pace.level].dpr), lv = LEVELS[this.pace.level]
    this.gl.setPixelRatio(dpr); this.gl.setSize(w, h, false)
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) if (t.samples !== lv.samples) { t.samples = lv.samples; t.dispose() }
    this.composer.setPixelRatio(dpr); this.composer.setSize(w, h)
    this.bloom.setSize(w * dpr * 0.6, h * dpr * 0.6)          // a soft glow does not need every pixel
    this.tree.setDensity(lv.density); this.pace.poke()
    this.cam.aspect = w / h
    // Step back until the scene fits the space that the panels leave free.
    this.fit.to = Math.max(1, h * 0.8 / Math.max(180, Math.min((w - left - right) * 1.02, h - bottom - top)))
    this.shift.x.to = (right - left) / 2; this.shift.y.to = (bottom - top) / 2
    if (!this.begun) { this.fit.jump(this.fit.to); this.shift.x.jump(this.shift.x.to); this.shift.y.jump(this.shift.y.to) }
    const u = this.tree.u
    u.uView.value.set(w * dpr, h * dpr); u.uPx.value = dpr; u.uScale.value = h * dpr * 0.062; this.screenAt = -1e9
  }

  private frame(now: number) {
    const raw = this.pace.due(now)
    if (!raw) return
    const dt = clamp(raw, 0.001, 0.06)
    this.time += dt
    for (const t of this.tween) { t.t += dt; t.u.value = t.from + (t.to - t.from) * t.ease(Math.min(1, t.t / t.d)) }
    this.tween = this.tween.filter(t => t.t < t.d)

    // Held: follow closely. Let go: coast, and lose speed evenly over time.
    const drag = Math.exp(-dt * 2.6)
    if (!this.held) { this.goYaw += this.vYaw * dt; this.goPitch = clamp(this.goPitch + this.vPitch * dt, LOW, HIGH); this.vYaw *= drag; this.vPitch *= drag; this.mYaw.to += this.vm.x * dt; this.mPitch.to = Math.min(0.9, Math.max(-0.9, this.mPitch.to + this.vm.y * dt)); this.vm.x *= drag; this.vm.y *= drag }
    const k = 1 - Math.exp(-dt * (this.calm ? 60 : this.homing ? 5 : 20))
    this.yaw += (this.goYaw - this.yaw) * k; this.pitch += (this.goPitch - this.pitch) * k
    this.fourth.v *= Math.exp(-dt * 7)
    const idle = this.calm ? 0 : dt, w = this.tree.u.uW.value
    w.x += this.fourth.v * dt + idle * 0.03; w.y += this.fourth.v * dt * 0.5 + idle * 0.018

    const u = this.tree.u
    u.uPulse.value += (this.energy - u.uPulse.value) * Math.min(1, dt * 7)
    if (this.begun && this.born < 1) { this.born = Math.min(1, this.born + dt * this.hurry / 4.2); this.pace.poke(800) }
    u.uGrow.value = this.born >= 1 ? 1.2 : this.born * (1.35 - 0.35 * this.born)
    if (this.born > 0.93 && !this.told) { this.told = true; this.wave(ORIGIN); this.onready() }
    if (this.pulse) { const q = this.pulse.k.value; u.uWave.value.w = q * 5.2; u.uWaveA.value = this.pulse.power * (1 - q) ** 1.4; if (q >= 1) this.pulse = null }
    this.near.to = this.begun ? 0 : 1
    const near = this.near.step(dt), sway = this.calm ? 0 : Math.sin(this.time * 0.21) * 0.035
    const yaw = this.yaw + sway - this.lean.x.step(dt) * 0.06 - near * 0.9, pitch = this.pitch + this.lean.y.step(dt) * 0.03 + near * 0.12, open = this.tree.apart.x
    const d = u.uDist.value = DIST * this.fit.step(dt) * this.zoomed.step(dt) * (1 - near * 0.5) * (1 + 0.04 * open)
    this.cam.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d).add(LOOK)
    this.cam.lookAt(LOOK)
    this.cam.setViewOffset(innerWidth, innerHeight, this.shift.x.step(dt), this.shift.y.step(dt), innerWidth, innerHeight)
    this.cam.updateMatrixWorld()
    this.tree.spin.yaw = yaw + this.mYaw.step(dt, open > 0.5 ? 20 : 6); this.tree.spin.pitch = this.mPitch.step(dt, open > 0.5 ? 20 : 6) - pitch * 0.55
    this.sky.position.copy(this.cam.position)
    this.reach(now)
    this.tree.update(dt, this.calm ? 12 : this.time, this.calm, this.wants)

    if (this.tree.form === 'suit') this.suit!.update(dt, this.calm, { x: this.lean.x.to, y: this.lean.y.to }, yaw, this.cam)

    const spot = (this.ring.material as THREE.ShaderMaterial).uniforms.uA, i = this.hover?.kind === 'memory' ? this.tree.where(this.hover.id) : undefined
    if (i !== undefined) this.tree.at(i, this.ring.position)
    spot.value += ((i !== undefined ? 1 : 0) - spot.value) * Math.min(1, dt * 16)
    this.ring.visible = spot.value > 0.01
    this.bloom.strength = this.glow.step(dt); this.bloom.enabled = this.bloom.strength > 0.01
    this.pace.begin(); this.composer.render(dt); this.pace.end()
    this.place(now)
  }

  /** Decide which connections should live now: the pointer to what it touches, that memory to its real relatives. */
  private reach(now: number) {
    const w = this.wants = [] as Want[], t = this.tree, aim = this.aimAt, i = this.hover?.kind === 'memory' ? t.where(this.hover.id) : undefined
    t.hold(i !== undefined && t.apart.to < 0.5 ? i : -1)
    if (this.held || t.apart.to > 0.5) return
    const at = (i: number) => t.at(i, new THREE.Vector3()), from = (to: THREE.Vector3) => {
      // The pointer, placed in the scene at the depth of what it reaches for.
      const z = this.v.copy(to).project(this.cam).z
      return this.tip.set(aim!.x / innerWidth * 2 - 1, 1 - aim!.y / innerHeight * 2, z - 0.002).unproject(this.cam).clone()
    }
    if (i !== undefined) {
      const p = at(i), focus = t.u.uFocus.value > 0.5, held = this.time - this.hoverAt
      if (aim) w.push({ key: 'touch', a: from(p), b: p, thick: 1.1 })
      // Real relations only, spreading outwards ring by ring: its relatives, then theirs.
      const seen = new Set([i])
      let front = [i], n = 0
      for (let d = 0; d < 4 && front.length && held > d * 0.22; d++) {
        const next: number[] = []
        // After the first ring only the two that lead furthest away: long paths read as nerves, a dense web as fog.
        for (const a of front) for (const b of t.kin(a).filter(b => !seen.has(b)).map(b => ({ b, l: at(b).distanceTo(p) })).sort((x, y) => y.l - x.l).slice(0, d ? 2 : 8).map(x => x.b)) {
          if (seen.has(b)) continue
          seen.add(b); next.push(b)
          const pa = at(a), pb = at(b)
          if (pa.distanceTo(pb) > 0.09 && n++ < 28) w.push({ key: `${i}:${a}-${b}`, a: pa, b: pb, heat: focus && t.hot[a] && t.hot[b] ? 1 : 0, thick: 1 - d * 0.18 })
        }
        front = next
      }
      return
    }
    if (!aim) return
    if (now - this.seekAt > 120) {
      this.seekAt = now
      const s = this.look(100), R = 130, focus = t.u.uFocus.value > 0.5, best: { i: number; d: number }[] = []
      for (let k = 0; k < s.length / 3; k++) {
        if (s[k * 3 + 2] <= 0 || (focus && !t.hot[k])) continue
        const d = Math.hypot(s[k * 3] - aim.x, s[k * 3 + 1] - aim.y) - (this.close.some(c => c.i === k) ? 16 : 0)
        if (d < R && (best.length < 5 || d < best[4].d)) { best.push({ i: k, d }); best.sort((a, b) => a.d - b.d); best.length = Math.min(5, best.length) }
      }
      this.close = best
    }
    // They grow out of the spirits towards the pointer, further the closer it is, but do not quite touch.
    for (const c of this.close) { const p = at(c.i); w.push({ key: 'seek' + c.i, a: p, b: from(p), thick: 0.7, reach: clamp(1.05 - c.d / 150, 0.2, 0.86) }) }
  }
  private seekAt = 0
  private hoverAt = 0

  // ---------------------------------------------------------------- labels
  private label(text: string, cls: string, click: () => void): Label {
    const el = document.createElement('button')
    el.type = 'button'; el.className = cls + ' off'; el.textContent = text; el.tabIndex = -1
    el.addEventListener('click', click)
    return { el, w: 0, on: false, since: 0 }
  }
  private refill() { this.labelBox.replaceChildren(...this.isles.map(l => l.el), ...this.names.map(l => l.el)); for (const l of [...this.isles, ...this.names]) l.w = l.el.offsetWidth }

  /** Larger topics choose first. A label needs clear room to appear but only leaves when it really collides,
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
    const open = this.tree.apart.x
    this.names.forEach((l, i) => { this.project(this.tree.anchor(i, v)); v.y += 52 / Math.max(0.6, this.zoomed.x); settle(l, open > 0.6 && v.z < 1 && inside(l, v.x, v.y), v.x, v.y) })
    const cs = this.tree.data.clusters, order = cs.map((c, i) => ({ i, n: c.count })).sort((a, b) => b.n - a.n)
    for (const { i } of order) {
      const l = this.isles[i], h = this.tree.homes[i]
      if (!l || !h) continue
      this.project(v.set(h.x, Math.max(GROUND + 0.1, h.y - this.tree.sizes[i] * 0.66 - 0.16), h.z))
      const y = v.y, z = v.z, depth = Math.hypot(h.x - this.cam.position.x, h.y - this.cam.position.y, h.z - this.cam.position.z), hidden = this.covered(v.x, y, depth), x = this.beside(v.x, y, l.w, depth)
      settle(l, z < 1 && !hidden && open < 0.4 && this.told && inside(l, x, y) && free(l, x, y), x, y)
    }
  }
}

/** Night around the tree: a glow at the horizon, and very faint, very far trees of light. */
function dome(uniforms: Tree['u']) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), new THREE.ShaderMaterial({ uniforms, side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uHue,uHue2; uniform float uTime,uGrow; varying vec3 vD;
float h1(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float ns(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
void main(){ vec3 d=normalize(vD); float a=atan(d.x,-d.z), y=d.y+${HEART.toFixed(2)}*0.4;
  float mist=exp(-abs(y+0.10)*5.5)*0.050+exp(-abs(y-0.25)*2.2)*0.014; float cloud=ns(vec2(d.x*4.0+d.z*2.7,y*5.0))*0.6+ns(vec2(d.x*9.0-d.z*7.0+3.0,y*12.0))*0.4;
  vec3 c=mix(uHue,uHue2,cloud)*mist*(0.35+1.1*cloud*cloud);
  vec2 g=vec2(a*34.0,y*34.0), id=floor(g), q=fract(g)-0.5; float r=h1(id); q-=(vec2(h1(id+7.0),h1(id+3.0))-0.5)*0.6;
  c+=mix(uHue,uHue2,h1(id+9.0))*step(0.90,r)*exp(-dot(q,q)*70.0)*0.10*smoothstep(-0.12,0.05,y)*smoothstep(0.75,0.1,y)*(0.6+0.4*sin(uTime*0.6+r*90.0));
  gl_FragColor=vec4(c*smoothstep(0.0,0.6,uGrow)+vec3(0.0012,0.0018,0.0028)+(h1(gl_FragCoord.xy)-0.5)/300.0,1.0); }` }))
  m.renderOrder = -1; m.frustumCulled = false
  return m
}
