import * as THREE from 'three'
import type { Atlas } from './api'
import type { Target } from './machine'
import type { Want } from './bonds'
import { DRY } from './spirit'
import { LEVELS, Pace } from './pace'
import { Post } from './post'
import type { Quality } from './pace'
import { clamp, smooth, Spring } from './spring'
import { ORIGIN, Tree } from './tree'
import type { Form, Voice } from './tree'
import type { Face, Look } from './face'
import type { Cue, Tune } from './sfx'
import type { Being } from './being'
import { Shadows } from './light'
import { Planet, RADIUS, SEA } from './planet'
import { flight, LAND, Voyage } from './voyage'

export interface Part { key: string; name: string }
interface Label { el: HTMLElement; w: number; on: boolean; since: number }
const PITCH = 0.13, DIST = 7.0, LOOK = new THREE.Vector3(0, 0.12, 0), LOW = -0.12, HIGH = 1.2, FARTHEST = 1.8, LOWEST = 0.42, EXPOSURE = 0.92, MIDDLE = new THREE.Vector3(0, SEA - RADIUS, 0)

/** The one 3D scene: camera, tree, picking and labels. It obeys; decisions live in the state machine. */
export class Stage {
  /** Whether some memories are lit now. */
  onlit: (on: boolean) => void = () => {}
  onlabel: (t: Target) => void = () => {}
  onready: () => void = () => {}
  /** Where the way from the planet to the tree has come to rest: 0 in orbit, 1 at the shore, 2 under the tree. null: under way. */
  onway: (stop: 0 | 1 | 2 | null) => void = () => {}
  /** Somebody keeps pulling away from the tree. */
  ondepart: () => void = () => {}
  /** Nobody lives here yet: the planet can be looked at, but there is nothing to land for. */
  locked = false
  readonly way = new Voyage()
  /** The picture makes a noise. */
  oncue: (k: Cue, tune?: Tune) => void = () => {}
  readonly tree = new Tree()
  readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  readonly pace: Pace
  /** The topic we are looking at, for stepping to the next one. */
  topic = -1
  private gl: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private cam = new THREE.PerspectiveCamera(36, 1, 0.1, 40000)
  private post: Post
  private glow = new Spring(0, 2)
  private shadows: Shadows
  private yaw = 0; private pitch = PITCH; private vYaw = 0; private vPitch = 0
  private goYaw = 0; private goPitch = PITCH
  private mYaw = new Spring(0, 7); private mPitch = new Spring(0, 7); private vm = { x: 0, y: 0 }
  private zoomed = new Spring(1, 9)
  private fit = new Spring(1, 6)
  private shift = { x: new Spring(0, 7), y: new Spring(0, 7) }
  private lean = { x: new Spring(0, 3), y: new Spring(0, 3) }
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
  private planet: Planet
  private rest: 0 | 1 | 2 | null | undefined = undefined
  private shown = 0; private blink = 0; private over = 0; private tall = 1; private rise = 0
  private tween: { u: { value: number }; from: number; to: number; t: number; d: number; ease: (k: number) => number }[] = []
  private v = new THREE.Vector3()

  constructor(private canvas: HTMLCanvasElement, private labelBox: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.gl.toneMapping = THREE.ACESFilmicToneMapping
    this.gl.toneMappingExposure = EXPOSURE
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap
    this.pace = new Pace(this.gl.getContext() as WebGL2RenderingContext, localStorage.getItem('quality') === 'even' ? 'even' : 'max')
    this.pace.onlevel = () => { this.glow.to = LEVELS[this.pace.level].bloom; this.resize() }
    this.planet = new Planet(this.gl, this.tree.u)
    this.cam.layers.enable(DRY)
    this.tree.u.uNoise.value = this.planet.u.uNoise.value
    this.shadows = new Shadows(this.tree.u)
    const load = (file: string, colour: boolean) => { const t = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}scene/${file}`, () => this.pace.poke()); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (colour) t.colorSpace = THREE.SRGBColorSpace; return t }
    this.tree.u.uBark.value = load('bark.webp', true); this.tree.u.uRelief.value = load('bark-relief.jpg', false); this.tree.u.uSoil.value = load('soil.webp', true); this.tree.u.uSoilN.value = load('soil-relief.jpg', false)
    this.scene.add(this.planet.group, this.tree.group)
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 }, uC: this.tree.u.uHue },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv*2.0-1.0; vec4 m=modelViewMatrix*vec4(0.0,0.0,0.0,1.0); m.xy+=position.xy*0.034*-m.z*0.62; gl_Position=projectionMatrix*m; }',
      fragmentShader: 'uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ float d=length(vUv), w=fwidth(d); float r=smoothstep(w*1.6,0.0,abs(d-0.82)-w*0.5); gl_FragColor=vec4(mix(uC,vec3(1.0),0.5)*r*uA,1.0); }' }))
    this.ring.frustumCulled = false; this.ring.renderOrder = 8
    this.scene.add(this.ring)
    this.post = new Post(LEVELS[this.pace.level].samples)
    this.glow.jump(LEVELS[this.pace.level].bloom)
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
    // The same map with a leaf more or less: everything hangs where it hung, so nothing fades and what is lit stays lit.
    const same = !fresh && !!a.base && String(a.base) === String(this.tree.data?.base), lit = same && this.tree.u.uFocus.value > 0.5 ? this.lit : [], topic = same ? this.topic : -1
    this.setHue(hue)
    this.tree.load(a, hue)
    if (lit.length && this.tree.mark(lit)) this.tree.u.uFocus.value = 1
    this.isles = a.clusters.map((c, i) => { const l = this.label(c.label, 'isle', () => this.onlabel({ kind: 'cluster', c: i })); l.el.title = `${c.count} 段记忆`; return l })
    this.refill()
    this.hover = null
    this.topic = topic; this.close = []; this.screenAt = -1e9; this.screen = new Float32Array(a.points.length * 3)
    if (fresh) { this.born = this.calm || !this.told ? 1 : 0.25; this.hurry = 1; if (this.told && this.want === 'tree' && a.points.length) this.oncue('grow') } else if (!same) { this.tree.u.uFade.value = 0; this.ease(this.tree.u.uFade, 1, 1.4) }
    if (!this.begun) { this.begun = true; this.resize(); void this.warm() }
    this.pace.poke(5000)
    this.onlit(lit.length > 0)
  }
  /** Prepares the shaders and pictures of the tree while the planet is still being looked at. Otherwise all of them are made in the very frame in which the tree starts to grow, and the picture stands still. */
  private async warm() {
    const { gl, scene, tree } = this, to = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: LEVELS[this.pace.level].samples }), cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
    cam.position.set(0, 0.5, DIST); cam.layers.enable(DRY); cam.updateMatrixWorld()
    const into = (f: () => void) => { const old = gl.getRenderTarget(), seen = tree.group.visible; tree.group.visible = true; gl.setRenderTarget(to); f(); gl.setRenderTarget(old); tree.group.visible = seen }
    try {
      const made: Promise<unknown>[] = []
      into(() => { made.push(gl.compileAsync(scene, cam)); if (tree.casts) made.push(gl.compileAsync(tree.casts, cam)) })
      await Promise.all(made)
      if (tree.group.visible) return
      into(() => { gl.render(scene, cam); if (tree.casts) this.shadows.draw(gl, tree.casts, cam.position) })
      this.planet.warm(gl, cam)
    } catch (e) { console.warn('warm', e) } finally { to.dispose() }
  }
  /** The same memories around the head of 守汐 instead of in a tree, and back. What is lit stays lit. */
  async setForm(f: Form) {
    this.want = f
    if (f === 'suit' && !this.being) {
      const { Being } = await import('./being'), s = this.being ?? new Being(this.tree, this.gl)
      this.being = s
      try { await s.ready } catch { this.being = null; this.want = 'tree'; throw new Error('守汐没能出现，刷新页面再试') }
      s.setVoice(this.voice); s.setFace(...this.mask); s.up = this.visorUp; s.oncue = (k, tune) => this.oncue(k, tune)
    }
    if (this.want !== f || this.tree.form === f) return           // changed again while loading
    const t = this.tree, u = t.u, lit = u.uFocus.value > 0.5 || this.tween.some(x => x.u === u.uFocus && x.to === 1) ? t.data.points.filter((_, i) => t.hot[i]).map(p => p[0]) : []
    t.form = f; this.scene.remove(this.being!.group)
    if (f === 'suit') { this.scene.add(this.being!.group); this.being!.assemble(this.yaw) } else this.oncue('bloom')
    if (this.begun) {
      t.load(t.data, this.hue); this.close = []; this.screenAt = -1e9
      this.stop(u.uFocus, 0)
      if (lit.length) { t.mark(lit); this.stop(u.uFocus, 1) }
      this.stop(u.uFade, 0); this.ease(u.uFade, 1, 1.2)
      if (this.topic >= 0) this.visit(this.topic)
    }
    this.pace.poke(5000)
  }
  private being: Being | null = null
  private want: Form = 'tree'
  private mask: [Face | null, Look] = [null, 'holo']
  private visorUp = false
  setFace(f: Face | null, look: Look) { this.mask = [f, look]; this.being?.setFace(f, look); this.pace.poke(2000) }
  setVisor(up: boolean) { this.visorUp = up; if (this.being) this.being.up = up; this.pace.poke(2500) }
  /** Is this place on the screen covered by the head? `depth`: how far away it is. */
  private covered(x: number, y: number, depth = Infinity) {
    if (this.tree.form !== 'suit') return false
    const c = this.mid.copy(ORIGIN), d = c.distanceTo(this.cam.position), s = innerHeight / (2 * Math.tan(this.cam.fov * Math.PI / 360) * d)
    this.project(c)
    return depth > d && ((x - c.x) / (0.56 * s)) ** 2 + ((y - c.y) / (0.84 * s)) ** 2 < 1
  }
  /** Move words that belong to something behind the head sideways until none of them lie on it. */
  private beside(x: number, y: number, w: number, depth: number) {
    if (this.tree.form !== 'suit') return x
    const c = this.mid.copy(ORIGIN), d = c.distanceTo(this.cam.position), s = innerHeight / (2 * Math.tan(this.cam.fov * Math.PI / 360) * d)
    if (depth <= d) return x
    this.project(c)
    const room = 0.56 * s * Math.sqrt(Math.max(0, 1 - ((y - c.y) / (0.84 * s)) ** 2))
    return room && Math.abs(x - c.x) < room + w / 2 + 8 ? c.x + Math.sign(x - c.x || 1) * (room + w / 2 + 8) : x
  }
  private mid = new THREE.Vector3()
  private lit: number[] = []
  months(m: [string, number][]) { this.tree.months(m) }
  private hue = 190
  private setHue(h: number) { this.hue = h; this.tree.setHue(h) }
  setQuality(q: Quality) { localStorage.setItem('quality', q); this.pace.set(q); this.pace.poke() }

  /** Light up some memories and dim the rest; null returns to the full view. With `flow`, light first travels up the
   *  river to them. Returns how many of them are on the map. */
  highlight(ids: Iterable<number> | null, flow = false): number {
    this.pace.poke(4000)
    if (!ids) this.topic = -1
    this.lit = [...ids ?? []]
    const n = this.lit.length ? this.tree.mark(this.lit) : 0, u = this.tree.u
    this.ease(u.uFocus, n ? 1 : 0, 0.45)
    if (n && !this.told) this.skip()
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
  /** How loud: the light swells with it. That is brightness and not motion, the quiet frame rate shows it as well. */
  setEnergy(v: number) { this.energy = v; this.tree.setLevel(v); this.being?.setLevel(v) }
  /** Thinking tumbles and gets every frame for as long as it lasts, see frame(). Listening and speaking only get them for the change. */
  setVoice(v: Voice) { this.voice = v; this.tree.setVoice(v); this.being?.setVoice(v); this.pace.poke(1500) }
  /** His voice is being made on the graphics card of this machine (1), and is short of time (2). 0: the card is the picture's alone. */
  lend(n: 0 | 1 | 2) { this.pace.guest = n }
  /** A hand is in view of the camera, and one look at it takes so many milliseconds. Nothing has to move for that; the model that follows it only needs its share of the card. */
  watch(cost: number) { this.pace.watch(cost) }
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
  zoom(f: number) {
    this.pace.poke(); this.homing = false
    if (!this.told) { if (!this.locked) this.way.zoom(f); return }
    const to = this.zoomed.to * f
    this.zoomed.to = clamp(to, 0.3, FARTHEST)
    // The end of the range gives way when somebody goes on pulling: the tree folds up and the planet comes back.
    this.over = to > FARTHEST ? this.over + Math.log(f) : 0
    if (this.over > 0.4) this.ondepart()
  }
  /** On to the next place: down to the shore, then let it grow. */
  onward() { if (this.locked) return; this.pace.poke(); this.face(); this.oncue(this.way.dest < LAND ? 'fall' : 'bell'); this.way.onward() }
  /** Away from the tree. `all`: right up into orbit instead of as far as somebody pulls. */
  depart(all: boolean) { if (all && this.way.still && this.way.p === 0) return; this.told = false; this.over = 0; this.topic = -1; this.zoomed.to = 1; this.up.to = 0; this.face(); this.pace.poke(); this.oncue('close'); if (all) this.way.leave(); else this.way.zoom(1.12) }
  private face() { this.homing = true; this.vYaw = this.vPitch = 0; this.goYaw = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = PITCH }
  explode(to: 0 | 1) {
    // The face of 守汐 makes its own noise when it moves.
    if (this.tree.apart.to !== to) { this.wave(ORIGIN, 0.8); if (this.tree.form === 'tree') this.oncue(to ? 'open' : 'close') }
    this.pace.poke(); this.tree.apart.w = 5.6; this.tree.apart.to = to; this.vm.x = this.vm.y = 0; if (!to) { this.mYaw.to = Math.round(this.mYaw.x / (2 * Math.PI)) * 2 * Math.PI; this.mPitch.to = 0 }
  }
  /** The topic next to the one we are at. */
  next(by: number) { const r = this.tree.ring, k = r.indexOf(this.topic); return r.length ? r[k < 0 ? (by > 0 ? 0 : r.length - 1) : (k + by + r.length) % r.length] : -1 }
  /** Light spreads from one memory. */
  ripple(id: number) { const i = this.tree.where(id); if (i === undefined) return; this.wave(this.tree.at(i, this.v)); this.oncue(this.tree.form === 'suit' ? 'blip' : 'bell', { n: id, pan: this.project(this.tree.at(i, this.v)).x / innerWidth * 1.4 - 0.7 }) }
  /** A leaf has just grown: it shines for a while. White, not coral: nothing was found, something came. */
  sprout(id: number) {
    const i = this.tree.where(id)
    if (i === undefined) return
    this.ripple(id); this.fresh = { id, until: this.time + 7 }; this.pace.poke(8000)
  }
  private fresh: { id: number; until: number } | null = null
  /** Walk up to a topic. */
  visit(c: number) {
    const h = this.tree.homes[c]
    if (!h) return
    const a = Math.atan2(h.x, h.z)
    if (!this.told) this.skip()
    this.topic = c; this.pace.poke(3500); this.homing = true; this.vYaw = this.vPitch = 0; this.zoomed.to = 0.66; this.up.to = this.tree.form === 'suit' ? 0 : clamp(h.y - 0.35, -0.3, 1.1)
    this.goYaw = a + Math.round((this.yaw - a) / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = 0.06
  }
  home() {
    this.pace.poke(3500); this.homing = true; this.vYaw = this.vPitch = 0; this.zoomed.to = 1; this.up.to = 0; this.topic = -1
    this.goYaw = Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI; this.goPitch = PITCH
  }
  /** Straight to the tree, quickly but not abruptly. */
  skip() { this.hurry = 5; if (!this.locked && !this.told) { this.face(); this.way.skip() } this.pace.poke() }
  /** Parallax: the view leans a little with the pointer. x, y in -1..1. */
  peek(x: number, y: number) { this.pace.poke(1800); if (!this.calm) { this.lean.x.to = x; this.lean.y.to = y } }
  setInset(left: number, right: number, bottom: number, top = 0) { this.inset = { left, right, bottom, top }; this.resize() }

  // ---------------------------------------------------------------- picking
  private project = (v: THREE.Vector3) => { v.project(this.cam); v.x = (v.x + 1) / 2 * innerWidth; v.y = (1 - v.y) / 2 * innerHeight; return v }
  /** Screen positions of all memories, worked out at most once per moment no matter how many ask. */
  private look(age: number) {
    const now = performance.now()
    if (now - this.screenAt > age) { this.screenAt = now; this.tree.project(this.vp.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse), innerWidth, innerHeight, this.screen)
      // Nobody can point at what is behind the head.
      if (this.tree.form === 'suit') for (let i = 0, s = this.screen; i < s.length; i += 3) if (s[i + 2] > 0 && this.covered(s[i], s[i + 1], s[i + 2])) s[i + 2] = 0
    }
    return this.screen
  }
  private vp = new THREE.Matrix4()
  /** Where the pointer or the fingertip is. The tree reaches for it. null: nobody is there. */
  aim(x: number | null, y = 0) {
    if (x === null) { this.aimAt = null; this.close = []; return }
    // Full frame rate while it really moves. A hand that rests in the air trembles, and nobody needs to see that sixty times a second.
    if (!this.aimAt || Math.hypot(x - this.aimFrom.x, y - this.aimFrom.y) > 8) { this.aimFrom = { x, y }; this.pace.poke(1200) }
    this.aimAt = { x, y }
  }
  private aimFrom = { x: 0, y: 0 }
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
    let best = Infinity, at = -1
    const depth = this.tree.form === 'suit' ? 0 : 1.6         // leaves are solid: of two under the pointer the front one is meant
    for (let i = 0; i < ps.length; i++) {
      if ((focus && !this.tree.hot[i]) || s[i * 3 + 2] <= 0) continue
      const r = i === held ? reach * 1.7 : reach, d = ((s[i * 3] - x) ** 2 + (s[i * 3 + 1] - y) ** 2) / (r * r)
      if (d < 1 && d + depth * s[i * 3 + 2] < best) { best = d + depth * s[i * 3 + 2]; at = i }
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
    this.post.setSize(w * dpr, h * dpr, lv.samples, 0.6)      // a soft glow does not need every pixel
    this.shadows.set(lv.shadow, lv.shadow > 1024 ? 1 : 2); this.tree.setDensity(lv.density); this.pace.poke()
    this.cam.aspect = w / h
    // Step back until the scene fits the space that the panels leave free.
    this.fit.to = Math.max(1, h * 0.8 / Math.max(180, Math.min((w - left - right) * 0.80, h - bottom - top)))
    // In orbit the whole planet has to fit, also on a narrow screen.
    this.tall = Math.max(1, 0.56 * h / (0.8 * w))
    this.shift.x.to = (right - left) * 0.42; this.shift.y.to = (bottom - top) / 2
    if (!this.begun) { this.fit.jump(this.fit.to); this.shift.x.jump(this.shift.x.to); this.shift.y.jump(this.shift.y.to) }
    const u = this.tree.u
    u.uView.value.set(w * dpr, h * dpr); u.uPx.value = dpr; u.uScale.value = h * dpr * 0.062; this.screenAt = -1e9
    this.planet.resize(w * dpr, h * dpr, LEVELS[this.pace.level].planet)
  }

  private frame(now: number) {
    const raw = this.pace.due(now)
    if (!raw) return
    const dt = clamp(raw, 0.001, 0.06)
    this.time += dt
    if (this.voice === 'think') this.pace.poke(400)
    for (const t of this.tween) { t.t += dt; t.u.value = t.from + (t.to - t.from) * t.ease(Math.min(1, t.t / t.d)) }
    this.tween = this.tween.filter(t => t.t < t.d)

    // Held: follow closely. Let go: coast, and lose speed evenly over time.
    const drag = Math.exp(-dt * 2.6)
    if (!this.held) { this.goYaw += this.vYaw * dt; this.goPitch = clamp(this.goPitch + this.vPitch * dt, LOW, HIGH); this.vYaw *= drag; this.vPitch *= drag; this.mYaw.to += this.vm.x * dt; this.mPitch.to = Math.min(0.9, Math.max(-0.9, this.mPitch.to + this.vm.y * dt)); this.vm.x *= drag; this.vm.y *= drag }
    const k = 1 - Math.exp(-dt * (this.calm ? 60 : this.homing ? 5 : 20))
    this.yaw += (this.goYaw - this.yaw) * k; this.pitch += (this.goPitch - this.pitch) * k
    this.fourth.v *= Math.exp(-dt * 7)
    const idle = this.calm ? 0 : dt, w = this.tree.u.uW.value
    w.x += this.fourth.v * dt; w.y += this.fourth.v * dt * 0.5
    // Leaves turned through the fourth dimension come home to their twigs; around 守汐 they drift for ever.
    if (this.tree.form === 'suit') { w.x += idle * 0.03; w.y += idle * 0.018 } else w.multiplyScalar(Math.exp(-dt * 1.4))

    const u = this.tree.u
    u.uPulse.value += (this.energy - u.uPulse.value) * Math.min(1, dt * 7)
    if (this.begun && this.born < 1) { this.born = Math.min(1, this.born + dt * this.hurry / 4.2); this.pace.poke(800) }
    const p = this.travel(dt), grow = (x: number) => x * (1.35 - 0.35 * x) + 0.2 * smooth((x - 0.92) / 0.08)
    // Around 守汐 the memories wait until the eye has come up to the face.
    const suit = this.tree.form === 'suit' && !!this.being, grown = flight.grown(p, suit)
    u.uGrow.value = grow(Math.min(this.born, grown))
    this.tree.group.visible = u.uGrow.value > 0.001
    if (this.born > 0.93 && p > 0.985 && !this.told && this.way.dest === 1 && !this.way.pulling) { this.told = true; this.wave(ORIGIN); this.onready() }
    if (this.pulse) { const q = this.pulse.k.value; u.uWave.value.w = q * 5.2; u.uWaveA.value = this.pulse.power * (1 - q) ** 1.4; if (q >= 1) this.pulse = null }
    const here = smooth((p - 0.55) / 0.45), whole = flight.whole(p), sway = this.calm ? 0 : Math.sin(this.time * 0.21) * 0.035
    const yaw = this.yaw + sway - this.lean.x.step(dt) * 0.06 + flight.yaw(p), pitch = this.pitch + this.lean.y.step(dt) * 0.03 + flight.pitch(p), open = this.tree.apart.x
    const d = u.uDist.value = DIST * Math.exp(flight.far(p)) * (1 + (this.fit.step(dt) - 1) * here) * this.zoomed.step(dt) ** here * (1 + (this.tall - 1) * whole) * (1 + 0.04 * open)
    this.cam.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d).add(this.goal.copy(LOOK).setY(LOOK.y + flight.lift(p) + this.up.step(dt) * here))
    // Never under water, however low somebody drags.
    const high = Planet.above(this.cam.position)
    if (high < LOWEST) this.cam.position.y += LOWEST - high
    this.cam.lookAt(this.goal.lerp(MIDDLE, whole))
    this.cam.near = Math.max(0.1, Math.min(d * 0.02, high * 0.2)); this.cam.far = 45000 + d; this.cam.updateProjectionMatrix()
    this.cam.setViewOffset(innerWidth, innerHeight, this.shift.x.step(dt) * here, this.shift.y.step(dt) * here, innerWidth, innerHeight)
    this.cam.updateMatrixWorld()
    this.tree.spin.yaw = yaw + this.mYaw.step(dt, open > 0.5 ? 20 : 6); this.tree.spin.pitch = this.mPitch.step(dt, open > 0.5 ? 20 : 6) - pitch * 0.55
    this.reach(now)
    this.tree.update(dt, this.calm ? 12 : this.time, this.calm, this.wants)

    // 守汐 is not carried through the air: it gathers at the shore, whole, and the eye then goes up to its face.
    this.planet.seeded = !suit; if (!suit) this.planet.u.uWet.value = here
    if (suit) {
      const s = this.being!, there = p > flight.stands
      if (there && !s.group.visible) s.assemble(yaw)
      s.group.visible = there; s.near = flight.near(p)
      this.planet.u.uWet.value = there ? 1 - smooth(s.near / 0.5) : 0
      if (there) s.update(dt, this.calm, { x: this.lean.x.to, y: this.lean.y.to }, yaw, this.cam)
    }

    const spot = (this.ring.material as THREE.ShaderMaterial).uniforms.uA, i = this.hover?.kind === 'memory' ? this.tree.where(this.hover.id) : undefined
    if (i !== undefined) this.tree.at(i, this.ring.position)
    spot.value += ((i !== undefined ? 1 : 0) - spot.value) * Math.min(1, dt * 16)
    this.ring.visible = spot.value > 0.01
    const bloom = this.post.bloom
    bloom.strength = this.glow.step(dt) * (this.tree.form === 'tree' ? 1.35 : 1); bloom.threshold = this.tree.form === 'tree' ? 0.62 : 0.85; bloom.enabled = bloom.strength > 0.01
    this.rise += ((this.begun ? 1 : 0) - this.rise) * Math.min(1, dt * 1.5)
    this.planet.u.uRise.value = this.rise
    this.pace.begin()
    this.shadows.ready(this.gl)
    if (this.tree.casts && this.tree.group.visible) this.shadows.draw(this.gl, this.tree.casts, this.cam.position)
    this.planet.update(this.calm ? 12 : this.time, this.cam, p, smooth((Math.min(this.born, grown) - 0.3) / 0.65), d)
    this.tree.paint(this.gl); this.planet.draw(this.gl, this.cam)
    // On the way to its face the figure sinks and grows; its reflection would stand beside the head, so it goes out first.
    this.planet.reflect(this.gl, this.scene, this.cam, suit ? d > 8 && d < 160 ? 1 - smooth(flight.near(p) / 0.12) : 0 : d < 160 ? 1 : 0, suit ? 0 : 0.10 * here)
    this.post.render(this.gl, this.scene, this.cam)
    this.pace.end()
    this.place(now)
  }

  /** One step along the way. Where motion is not wanted, the places follow each other through a short darkness instead. */
  private travel(dt: number) {
    const w = this.way, was = w.p
    if (w.still) { w.step(dt) } else {
      this.pace.poke(900); w.step(dt, this.held && w.pulling)
      if (was < LAND + 0.02 && w.p >= LAND + 0.02 && this.want === 'tree') this.oncue('grow')
    }
    if (this.calm) {
      if (!w.pulling && !w.still) w.jump(w.dest)
      const change = !w.pulling && this.shown !== w.p
      this.blink = clamp(this.blink + (change ? dt : -dt) / 0.22)
      if (change) { this.pace.poke(900); if (this.blink >= 1) this.shown = w.p }
      this.gl.toneMappingExposure = EXPOSURE * (1 - this.blink)
    } else this.shown = w.p
    const rest = !w.still || this.shown !== w.p ? null : w.p === 0 ? 0 : w.p === 1 ? 2 : 1
    if (rest !== this.rest) { this.rest = rest; this.onway(rest) }
    return this.shown
  }
  private goal = new THREE.Vector3()
  /** Looking at a topic high up, the eye goes up with it. */
  private up = new Spring(0, 5)

  /** Decide which connections should live now: the pointer to what it touches, that memory to its real relatives. */
  private reach(now: number) {
    const w = this.wants = [] as Want[], t = this.tree, aim = this.aimAt, i = this.hover?.kind === 'memory' ? t.where(this.hover.id) : undefined
    if (this.fresh && this.time > this.fresh.until) this.fresh = null
    const lead = i ?? (this.fresh ? t.where(this.fresh.id) : undefined)
    t.hold(lead !== undefined && t.apart.to < 0.5 ? lead : -1)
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

  /** Things on the page that topic names make room for. */
  blocks: HTMLElement[] = []
  /** Where names stand right now. */
  words() { return [...this.isles, ...this.names].filter(l => l.on).map(l => l.el.getBoundingClientRect()) }
  /** The topic somebody walked up to chooses first, then larger ones. A label needs clear room to appear but only leaves when it really collides,
   *  and keeps its state for a moment, so turning never makes it blink. */
  private place(now: number) {
    const v = this.v, taken: [number, number, number, number][] = this.blocks.filter(e => e.checkVisibility({ visibilityProperty: true })).map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height] }), { left, right, bottom, top } = this.inset
    const settle = (l: Label, want: boolean, x: number, y: number) => {
      if (want !== l.on && now - l.since > 260) { l.on = want; l.since = now; l.el.classList.toggle('off', !want); l.el.tabIndex = want ? 0 : -1 }
      if (l.on || now - l.since < 400) l.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`
      if (l.on) taken.push([x, y, l.w, 20])
    }
    const free = (l: Label, x: number, y: number) => { const pad = l.on ? -4 : 12; return !taken.some(([a, b, w, h]) => Math.abs(a - x) < (w + l.w) / 2 + pad && Math.abs(b - y) < h / 2 + 14 + pad) }
    const inside = (l: Label, x: number, y: number) => { const p = l.on ? 0 : 10; return x - l.w / 2 > left + p && x + l.w / 2 < innerWidth - right - p && y > top + 24 + p && y < innerHeight - bottom - 24 - p }
    const open = this.tree.apart.x
    this.names.forEach((l, i) => { this.project(this.tree.anchor(i, v)); v.y += 52 / Math.max(0.6, this.zoomed.x); settle(l, open > 0.6 && v.z < 1 && inside(l, v.x, v.y), v.x, v.y) })
    const cs = this.tree.data.clusters, order = cs.map((c, i) => ({ i, n: c.count })).sort((a, b) => +(b.i === this.topic) - +(a.i === this.topic) || b.n - a.n)
    for (const { i } of order) {
      const l = this.isles[i], h = this.tree.homes[i]
      if (!l || !h) continue
      this.project(this.tree.tag(i, v))
      const z = v.z
      let y = v.y
      if (i === this.topic) {
        // Its name always shows: at the edge of the free space when its own place lies outside.
        const half = l.w / 2 + 12
        v.x = clamp(v.x, left + half, Math.max(left + half, innerWidth - right - half)); y = clamp(y, top + 36, Math.max(top + 36, innerHeight - bottom - 36))
        for (const [a, b, w, high] of taken) if (Math.abs(a - v.x) < (w + l.w) / 2 + 12 && Math.abs(b - y) < high / 2 + 28) y = b > innerHeight / 2 ? b - high / 2 - 28 : b + high / 2 + 28
      }
      const depth = Math.hypot(h.x - this.cam.position.x, h.y - this.cam.position.y, h.z - this.cam.position.z), hidden = this.covered(v.x, y, depth), x = this.beside(v.x, y, l.w, depth)
      settle(l, z < 1 && !hidden && open < 0.4 && this.told && inside(l, x, y) && free(l, x, y), x, y)
    }
  }
}
