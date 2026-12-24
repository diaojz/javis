import * as THREE from 'three'
import type { Atlas } from './api'
import { Bonds } from './bonds'
import type { Want } from './bonds'
import { DEPTH, f, FLAT, GROUND, HEART, LEN, LIB, PTS, ROOM } from './glsl'
import { clamp, hash, smooth, Spring } from './spring'

/** The same memories in two shapes: a tree of light, or data around a helmet. */
export type Form = 'tree' | 'suit'
export type Voice = 'idle' | 'listen' | 'think' | 'speak'
const MAXHITS = 60, TRAIL = 16, PARTS = 7, HOTS = 20
/** Hits, and only hits, use this colour. */
const CORAL = new THREE.Color(1.0, 0.42, 0.29)
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
function noise(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), at = (p: number, q: number) => hash(p * 57 + q * 131)
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
}

/** The tree of memories. Every topic is a limb, every memory is a spirit at the end of its own hanging strand,
 *  every kind of memory is a root. The light in the hollow of the trunk is JARVIS.
 *  Strands without a spirit, moss and dust are decoration: dimmer, and never pickable. */
export class Tree {
  readonly group = new THREE.Group()
  readonly u = {
    uW: { value: V() }, uHue: { value: new THREE.Color() }, uHue2: { value: new THREE.Color() }, uCoral: { value: CORAL }, uDeep: { value: new THREE.Color() },
    uWave: { value: new THREE.Vector4(0, 0, 0, 99) }, uWaveA: { value: 0 }, uView: { value: new THREE.Vector2(1, 1) },
    uPulse: { value: 0 }, uTime: { value: 0 }, uDist: { value: 7 }, uFade: { value: 1 }, uFocus: { value: 0 }, uCrowd: { value: 1 }, uArrive: { value: 1 }, uQuery: { value: 2 },
    uGrow: { value: 0 }, uApart: { value: 0 }, uOpen: { value: 0 }, uGlow: { value: 1 }, uPx: { value: 1 }, uScale: { value: 1 }, uSpin: { value: 0 }, uMany: { value: 1 }, uSize: { value: 1 }, uForm: { value: 0 },
    uPath: { value: null as THREE.DataTexture | null }, uFibre: { value: null as THREE.DataTexture | null }, uHot: { value: new Float32Array(HOTS) }, uBloom: { value: new THREE.Vector4() }, uPick: { value: -1 }, uPickA: { value: 0 },
  }
  readonly bonds = new Bonds(this.u)
  /** 0 whole, 1 opened into its functions. */
  readonly apart = new Spring(0, 5.6)
  form: Form = 'tree'
  data: Atlas = { total: 0, clusters: [], edges: [], points: [] }
  hot = new Float32Array(0)
  /** Where each topic's spirits gather. */
  homes: THREE.Vector3[] = []
  sizes: number[] = []
  /** Topics in the order they stand around the trunk. */
  ring: number[] = []
  /** Turning of the opened buds, driven by the stage so that they always face the viewer. */
  spin = { yaw: 0, pitch: 0 }
  private near: number[][] = []
  private index = new Map<number, number>()
  private p4 = new Float32Array(0)
  private isle = new Float32Array(0)
  private limb = new Float32Array(0)
  private seeds = new Float32Array(0)
  private fibres: Float32Array[] = []
  private fibreOf: number[] = []
  private links: THREE.Mesh | null = null
  private runners: THREE.Points | null = null
  private posts: THREE.InstancedMesh | null = null
  private spare: { geo: THREE.InstancedBufferGeometry; all: number }[] = []
  private monthsData: [string, number][] = []
  private buds: THREE.Points
  private budAt = Array.from({ length: PARTS }, () => V())
  private warm = Array.from({ length: PARTS }, () => new Spring(0, 14))
  private touched = new Spring(0, 12)
  private voice: Voice = 'idle'
  private level = 0
  private open = new Spring(0, 8); private power = new Spring(1, 7); private speed = new Spring(0.12, 3)
  private density = 1
  private lasting: THREE.Object3D[] = []
  private wood: THREE.Object3D[] = []

  constructor() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTS * 3), 3)); g.setAttribute('warm', new THREE.BufferAttribute(new Float32Array(PARTS), 1))
    this.buds = this.put(new THREE.Points(g, this.material(`
attribute float warm; varying float vW,vK; void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; vW=warm; vK=uApart;
  gl_PointSize=clamp(uScale*(11.0+3.0*warm)*smoothstep(0.1,0.9,uApart)/max(-m.z,0.1),1.0,400.0); }`,
      `uniform vec3 uHue,uHue2; uniform float uTime,uForm; varying float vW,vK;
void main(){ vec2 p=gl_PointCoord*2.0-1.0; float d=length(p), a=atan(p.y,p.x); if(d>1.0) discard;
  if(uForm>0.5){ float w=fwidth(d), r=smoothstep(w*1.5,0.0,abs(d-0.62)-0.02), o=smoothstep(w*1.5,0.0,abs(d-0.80)-0.008)*step(0.4,fract(a*0.4775+uTime*0.06));
    gl_FragColor=vec4((uHue*(r*0.9+o*0.7+smoothstep(0.62,0.0,d)*0.16)+vec3(1.0)*exp(-d*d*34.0)*(0.7+vW))*vK*(0.75+0.7*vW),1.0); return; }
  float n=5.0, pet=cos(a*n+uTime*0.25+sin(d*4.0)*0.5)*0.5+0.5, edge=0.40+0.26*pet*(0.75+0.45*vW);
  float skin=smoothstep(edge,edge-0.05,d)*(0.16+0.6*smoothstep(edge-0.22,edge,d)), core=exp(-d*d*26.0), veins=pow(abs(sin(a*n*3.0+d*6.0)),12.0)*smoothstep(edge,0.1,d)*0.35;
  vec3 c=mix(uHue,uHue2,d*1.5); gl_FragColor=vec4((c*(skin+veins+exp(-d*3.5)*0.35)+vec3(1.0)*core*(0.8+vW))*vK*(0.75+0.7*vW),1.0); }`)), 7)
    this.wood = [this.buildHeart(), this.buildHalo()]
    this.lasting = [this.bonds.mesh, this.buds, ...this.wood, this.buildDust()]
    this.group.add(this.bonds.mesh)
  }

  // ---------------------------------------------------------------- building
  private material(vertexShader: string, fragmentShader: string, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
    return new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: LIB + vertexShader, fragmentShader, ...extra })
  }
  private put<T extends THREE.Object3D>(o: T, order: number) { o.frustumCulled = false; o.renderOrder = order; this.group.add(o); return o }
  private strips(seg: number, n: number) {
    const g = new THREE.InstancedBufferGeometry(), v: number[] = [], ix: number[] = []
    for (let i = 0; i <= seg; i++) v.push(i / seg, -1, 0, i / seg, 1, 0)
    for (let i = 0; i < seg; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.instanceCount = n
    return g
  }

  setHue(hue: number) {
    this.u.uHue.value.setHSL(hue / 360, 0.9, 0.5)
    this.u.uHue2.value.setHSL(((hue + (this.form === 'suit' ? 22 : 104)) % 360) / 360, 0.85, 0.6)
    this.u.uDeep.value.setHSL(((hue + 28) % 360) / 360, 0.62, 0.045)
  }

  load(a: Atlas, hue: number) {
    this.clear()
    this.data = a; this.u.uPick.value = -1; this.picked.jump(0); this.u.uBloom.value.set(0, 0, 0, 0)
    this.index = new Map(a.points.map((p, i) => [p[0], i]))
    this.setHue(hue)
    this.u.uHot.value.fill(0); this.u.uFocus.value = 0; this.u.uQuery.value = 2; this.u.uArrive.value = 1
    const n = a.points.length
    // Many memories: smaller spirits, so that the crown stays readable.
    this.u.uSize.value = clamp(Math.sqrt(900 / Math.max(1, n)), 0.42, 1.1)
    // Light adds up: past some hundreds, only a share of the strands is drawn (and any that matter), and each spirit is fainter.
    this.u.uMany.value = Math.min(1, 900 / Math.max(1, n))
    this.hot = new Float32Array(n)
    this.near = a.points.map(() => [])
    for (const [x, y] of a.edges) { this.near[x]?.push(y); this.near[y]?.push(x) }
    const suit = this.form === 'suit'
    this.u.uForm.value = suit ? 1 : 0; for (const o of this.wood) o.visible = !suit
    this.layout()
    if (suit) this.wire(); else this.weave()
    if (n) this.seat(hue)
    if (suit) this.buildDeck(); else { this.buildLand(); this.buildSpare() }
    this.buildPosts()
    this.setDensity(this.density)
  }

  /** Topics stand around the trunk and leave the front open. Their order follows the data's own layout. */
  private layout() {
    const cs = this.data.clusters, K = cs.length, total = cs.reduce((n, c) => n + c.count, 0) || 1
    this.homes = (K ? cs : Array(6).fill(0)).map(() => V()); this.sizes = K ? cs.map(c => Math.min(0.74, 0.32 + 0.82 * Math.sqrt(c.count / total))) : Array(6).fill(0.5)
    const order = this.homes.map((_, i) => ({ i, a: K ? Math.atan2(cs[i].center[0], cs[i].center[2]) : i })).sort((x, y) => x.a - y.a), N = order.length
    this.ring = K ? order.map(o => o.i) : []
    order.forEach(({ i }, k) => {
      const t = N === 1 ? 0.3 : k / (N - 1), a = (-52 - 256 * t) * Math.PI / 180, back = Math.sin(t * Math.PI), r = 1.72 + 0.42 * back + 0.34 * (k % 2)
      if (this.form === 'suit') {                    // a wider ring, and higher behind the head, where the helmet would hide it
        const s = N === 1 ? 0.22 : k / (N - 1), b = (-62 - 236 * s) * Math.PI / 180, far = Math.sin(s * Math.PI), q = 1.95 + 0.3 * far
        this.sizes[i] = Math.min(0.6, this.sizes[i]); this.homes[i].set(Math.sin(b) * q, -0.35 + 1.35 * far ** 1.5 + (k % 2 ? 0.42 : 0), Math.cos(b) * q); return
      }
      this.homes[i].set(Math.sin(a) * r, 0.02 + 0.34 * back + (k % 2 ? 0.24 : -0.12), Math.cos(a) * r)
    })
  }

  /** Grow the wood: every fibre runs without a break from a root tip, up the trunk, around the heart, into one limb. */
  private weave() {
    const K = this.homes.length, cs = this.data.clusters, total = cs.reduce((n, c) => n + c.count, 0) || 1, arms = Math.max(1, Math.min(7, this.data.kinds?.length ?? 1))
    const root = (i: number) => (i / arms) * Math.PI * 2 + 0.5 + 0.4 * hash(i + 60)
    this.fibres = []; this.fibreOf = []
    const curve = (pts: THREE.Vector3[], n: number) => new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(n - 1)
    const around = (a: number, r: number, y: number) => V(Math.sin(a) * r, y, Math.cos(a) * r)
    const limbs = (k: number, off: number, seed: number) => {
      const h = this.homes[k], r = Math.hypot(h.x, h.z), d = V(h.x / r, 0, h.z / r), s = V(d.z, 0, -d.x), top = h.y + this.sizes[k] * FLAT + 0.92
      const jog = (hash(k + 5) - 0.5) * 0.5, o = (i: number) => (hash(seed * 3.1 + i) - 0.5) * off
      return [
        d.clone().multiplyScalar(0.34).addScaledVector(s, o(1) * 0.5 + jog * 0.2).setY(0.98 + o(2) * 0.4),
        d.clone().multiplyScalar(r * 0.52).addScaledVector(s, o(3) + jog).setY(top * 0.86 + 0.22 + o(4) * 0.6),
      ]
    }
    for (let k = 0; k < K; k++) {
      const share = cs.length ? cs[k].count / total : 1 / K, count = Math.round(16 + 170 * share), h = this.homes[k], az = Math.atan2(h.x, h.z), size = this.sizes[k]
      for (let j = 0; j < count; j++) {
        const id = this.fibres.length + 1, q = (i: number) => hash(id * 7.3 + i), a0 = az - 1.25 + (q(1) - 0.5) * 2.3, arm = root(Math.floor(q(2) * arms)), tw = 1.25
        const near = Math.atan2(Math.sin(arm - a0), Math.cos(arm - a0)), ra = a0 + near * 0.62 + (q(3) - 0.5) * 0.5, reach = 0.7 + 1.9 * q(4) ** 2.2
        const sa = q(5) * Math.PI * 2, sr = Math.sqrt(q(6)) * size * 1.35, end = V(h.x + Math.sin(sa) * sr, 0, h.z + Math.cos(sa) * sr); end.y = h.y + size * FLAT + 0.62 + 0.4 * q(7) - sr * 0.22
        const tip = end.clone().multiply(V(1.07, 1, 1.07)); tip.y -= 0.16 + 0.2 * q(8)
        const pts = curve([
          around(ra + 0.75 * (q(9) - 0.5), reach, GROUND - 0.03), around(ra - 0.42 * (q(18) - 0.5), reach * 0.74, GROUND + 0.03 + 0.05 * q(19)), around(ra + 0.5 * (q(20) - 0.5), reach * 0.45, GROUND + 0.03 + 0.10 * q(10)),
          around(a0 + near * 0.3, 0.27 + 0.06 * q(11), GROUND + 0.20 + 0.10 * q(12)),
          around(a0 + tw * 0.4, 0.13 + 0.09 * q(13), GROUND + 0.88), around(a0 + tw * 0.75, 0.15 + 0.08 * q(14), HEART - 0.36),
          around(a0 + tw, 0.24 + 0.055 * q(15), HEART), around(a0 + tw * 1.25, 0.12 + 0.07 * q(16), HEART + 0.40), ...limbs(k, 0.42, id), end, tip,
        ], PTS)
        const row = new Float32Array(PTS * 4), fat = 0.6 + 0.9 * q(17)
        pts.forEach((p, i) => { const s = i / (PTS - 1); row.set([p.x, p.y, p.z, fat * (s < 0.2 ? 0.0022 + 0.0208 * (s / 0.2) ** 1.6 : 0.0032 + 0.0198 * (1 - (s - 0.2) / 0.8) ** 1.5)], i * 4) })
        this.fibres.push(row); this.fibreOf.push(k)
      }
    }
    const F = this.fibres.length, tex = new Float32Array(F * PTS * 4); this.fibres.forEach((r, i) => tex.set(r, i * PTS * 4))
    const data = (a: Float32Array, w: number, h: number) => { const t = new THREE.DataTexture(a, w, h, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t }
    this.u.uFibre.value?.dispose(); this.u.uFibre.value = data(tex, PTS, F)

    // The middle line of every limb and root, for light that travels.
    const rows = K + arms, mid = new Float32Array(rows * LEN * 4), G = GROUND + 0.05
    for (let r = 0; r < rows; r++) {
      const a = root(r - K), h = this.homes[r], up = r < K ? h.y + this.sizes[r] * FLAT + 0.8 : 0
      const pts = curve(r < K ? [V(h.x, up, h.z), ...limbs(r, 0, r).reverse(), V(0, HEART + 0.42, 0), V(0.16, HEART, 0.16), V(0.06, HEART - 0.4, 0.14), V(0, G + 0.3, 0.12)] : [V(0, G + 0.3, 0.12), around(a, 0.42, G + 0.12), around(a + 0.1, 1.0, G), around(a + 0.05, 2.1, G - 0.04)], LEN)
      pts.forEach((p, i) => mid.set([p.x, p.y, p.z, 1], (r * LEN + i) * 4))
    }
    this.rows(mid, rows)

    const g = this.strips(PTS - 1, F)
    g.setAttribute('id', new THREE.InstancedBufferAttribute(Float32Array.from({ length: F }, (_, i) => i), 1))
    g.setAttribute('row', new THREE.InstancedBufferAttribute(Float32Array.from(this.fibreOf), 1))
    this.put(new THREE.Mesh(g, this.material(`
attribute float id,row; uniform highp sampler2D uFibre; uniform float uHot[${HOTS}]; varying float vS,vX,vSeed,vHot,vZ,vWave; varying vec3 vP,vSide,vView;
void main(){ float x=position.x*${f(PTS - 1)}; int i=int(x+0.5), n=min(i,${PTS - 2}); float s=position.x, live=smoothstep(uGrow+0.002,uGrow-0.07,s);
  vec4 c=texelFetch(uFibre,ivec2(i,int(id)),0); vec3 a=bend(texelFetch(uFibre,ivec2(n,int(id)),0).xyz), b=bend(texelFetch(uFibre,ivec2(n+1,int(id)),0).xyz), p=bend(c.xyz);
  vec4 w=modelMatrix*vec4(p,1.0); vec3 view=normalize(cameraPosition-w.xyz), side=normalize(cross(normalize(b-a),view)+vec3(1e-5));
  w.xyz+=side*position.y*c.w*live*1.15; gl_Position=projectionMatrix*viewMatrix*w;
  vS=s; vX=position.y; vSeed=fract(id*0.618); vHot=uHot[int(row)]; vZ=haze(-(viewMatrix*w).z); vP=p; vSide=side; vView=view; vWave=wave(p); }`,
      `uniform vec3 uHue,uHue2,uCoral,uDeep; uniform float uTime,uFocus,uQuery,uGlow,uGrow,uOpen,uSpin; varying float vS,vX,vSeed,vHot,vZ,vWave; varying vec3 vP,vSide,vView;
void main(){ float nz=sqrt(max(0.0,1.0-vX*vX)); vec3 N=normalize(vSide*vX+vView*nz), L=vec3(0.0,${f(HEART)},0.0)-vP; float d=length(L);
  float lit=exp(-d*3.4)*uGlow, rim=pow(1.0-nz,2.0), up=smoothstep(0.52,0.95,vS), foot=smoothstep(0.22,0.0,vS);
  vec3 c=uDeep*(0.12+0.55*max(0.0,N.y*0.5+0.5));
  c+=uHue*lit*(1.15*max(0.0,dot(N,L/max(d,1e-3)))+0.05+rim*0.8);                       // light from the heart
  c+=mix(uHue,uHue2,up)*(rim*0.10+up*0.045*(0.4+0.6*rim)+foot*0.02);
  float line=smoothstep(0.55,0.0,abs(vX)), run=pow(fract(vS*2.2-uTime*(0.05+0.05*vSeed)-vSeed*7.0),22.0);
  c+=mix(uHue,uHue2,up)*line*(run*1.7+0.012+0.10*step(0.80,vSeed))*mix(1.0,0.35,uFocus);
  c+=mix(uHue,vec3(1.0),0.4)*vWave*(0.25+rim);
  float at=vS<0.22?mix(1.0,0.85,vS/0.22):mix(0.85,0.3,(vS-0.22)/0.78), front=1.0-uQuery*1.02, wash=vHot*uFocus*smoothstep(front-0.03,front+0.06,at);
  c=mix(c*mix(1.0,0.6,uFocus*(1.0-wash)),c*0.35+uCoral*(0.022+0.10*rim+0.75*line*line*step(0.5,vSeed)),wash*0.9);
  c+=vec3(1.0)*smoothstep(0.05,0.0,uGrow-vS)*step(uGrow,0.999)*0.8;                    // the growing tip
  gl_FragColor=vec4(mix(uDeep*0.35,c,clamp(vZ,0.0,1.0)),1.0); }`, { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.DoubleSide })), 0)
  }

  private rows(mid: Float32Array, rows: number) {
    const t = new THREE.DataTexture(mid, LEN, rows, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true
    this.u.uPath.value?.dispose(); this.u.uPath.value = t
  }
  /** The other shape: from the middle of every topic one clean line runs to the collar under the helmet. */
  private wire() {
    const K = this.homes.length, arms = Math.max(1, Math.min(7, this.data.kinds?.length ?? 1)), mid = new Float32Array((K + arms) * LEN * 4), low = HEART - 0.92
    for (let r = 0; r < K + arms; r++) {
      const h = this.homes[r], a = r < K ? Math.atan2(h.x, h.z) : ((r - K) / arms) * Math.PI * 2, x = Math.sin(a), z = Math.cos(a)
      const pts = r < K ? [h.clone(), V(x * 1.45, h.y * 0.55 - 0.32, z * 1.45), V(x * 0.85, low + 0.06, z * 0.85), V(x * 0.40, low, z * 0.40)] : [V(x * 0.40, low, z * 0.40), V(x * 0.36, low - 0.3, z * 0.36), V(x * 0.5, GROUND + 0.02, z * 0.5)]
      new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(LEN - 1).forEach((p, i) => mid.set([p.x, p.y, p.z, 1], (r * LEN + i) * 4))
    }
    this.rows(mid, K + arms)
    const g = this.strips(LEN - 2, K)
    g.setAttribute('row', new THREE.InstancedBufferAttribute(Float32Array.from({ length: K }, (_, i) => i), 1))
    this.put(new THREE.Mesh(g, this.material(`attribute float row; uniform float uHot[${HOTS}]; varying float vT,vS,vA,vHot; void main(){ float t=position.x*0.98; vHot=uHot[int(row)]*uFocus; vT=t; vS=position.y;
  gl_Position=ribbon(path(row,t),path(row,t+0.02),position.y,mix(1.1,1.8,vHot)); vA=haze(gl_Position.w)*uFade*mix(1.0,0.4,uFocus*(1.0-vHot))*mix(1.0,0.4,uApart)*smoothstep(1.0-t*0.4,1.05-t*0.4,uGrow); }`,
      'uniform vec3 uHue,uCoral; uniform float uTime; varying float vT,vS,vA,vHot; void main(){ float run=pow(fract(vT*1.2-uTime*0.16),18.0); gl_FragColor=vec4((mix(uHue,uCoral,vHot)*(0.20+0.35*vHot)+mix(uHue,vec3(1.0),0.5)*run*0.8)*vA*smoothstep(1.0,0.2,abs(vS)),1.0); }', { side: THREE.DoubleSide })), 2)
  }
  /** Below the helmet a deck of thin circles, a collar where the lines meet, and one circle under every topic. */
  private buildDeck() {
    const K = this.homes.length, g = new THREE.InstancedBufferGeometry(), at = new Float32Array((K + 2) * 4)
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = K + 2
    this.homes.forEach((h, i) => at.set([h.x, h.y - this.sizes[i] * FLAT - 0.06, h.z, this.sizes[i] * 0.72], i * 4)); at.set([0, GROUND, 0, 3.4, 0, HEART - 0.92, 0, 0.44], K * 4)
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4))
    this.put(new THREE.Mesh(g, this.material(`attribute vec4 at; uniform float uHot[${HOTS}]; varying vec2 vP; varying float vR,vA,vHot; void main(){ vP=position.xz; vR=at.w; vec3 p=at.xyz; bool topic=gl_InstanceID<${K};
  if(topic){ p.xz*=1.0+uApart*0.30; p.y+=uApart*0.10; } p+=position*at.w; vHot=topic?uHot[min(gl_InstanceID,${HOTS - 1})]*uFocus:0.0; vec4 m=modelViewMatrix*vec4(p,1.0); vA=haze(-m.z)*uFade*smoothstep(0.5,0.95,uGrow)*mix(1.0,0.5,uFocus*(1.0-vHot)); gl_Position=projectionMatrix*m; }`,
      `uniform vec3 uHue,uCoral; uniform float uTime,uPulse; varying vec2 vP; varying float vR,vA,vHot;
float ln(float d,float r,float w){ float e=fwidth(d); return smoothstep(w+e*1.2,w,abs(d-r)); }
void main(){ float d=length(vP), a=atan(vP.y,vP.x)/6.28318+0.5, g; if(d>1.0) discard;
  if(vR>3.0) g=(ln(d,0.18,0.001)+ln(d,0.30,0.002)*step(0.25,fract(a*4.0+uTime*0.02))+ln(d,0.52,0.001)+ln(d,0.74,0.001)*0.7)*0.30+step(0.30,d)*step(d,0.335)*smoothstep(0.3,0.15,abs(fract(a*72.0)-0.5))*0.22+exp(-d*d*16.0)*(0.13+0.15*uPulse)+0.10*pow(fract(1.0-d+uTime*0.12),12.0)*(1.0-d);
  else g=ln(d,0.94,0.006)*0.30+ln(d,0.80,0.014)*step(0.55,fract(a*3.0+uTime*0.05))*0.32+exp(-d*d*3.0)*0.045;
  gl_FragColor=vec4(mix(uHue,uCoral,vHot)*g*vA*smoothstep(1.0,0.96,d),1.0); }`, { side: THREE.DoubleSide })), 1)
  }

  /** A point on a fibre, and the nearest of a few fibres of one limb to hang something from. */
  private onFibre(i: number, s: number) { const r = this.fibres[i], k = Math.round(clamp(s) * (PTS - 1)) * 4; return V(r[k], r[k + 1], r[k + 2]) }

  /** Give every memory its place, its strand and its colour. */
  private seat(hue: number) {
    const a = this.data, n = a.points.length, K = this.homes.length, arms = Math.max(1, Math.min(7, a.kinds?.length ?? 1))
    const tint = new Float32Array(n * 3), row = new Float32Array(n), arm = new Float32Array(n), c = new THREE.Color(), lists: number[][] = this.homes.map(() => [])
    const suit = this.form === 'suit'
    if (!suit) this.fibreOf.forEach((k, i) => lists[k].push(i))
    this.p4 = new Float32Array(n * 4); this.isle = new Float32Array(n * 3); this.limb = new Float32Array(n * 3); this.seeds = Float32Array.from({ length: n }, (_, i) => hash(i + 0.5))
    const spread = a.clusters.map((k, i) => {
      const d = a.points.filter(p => p[5] === i).map(p => Math.hypot(p[1] - k.center[0], p[2] - k.center[1], p[3] - k.center[2], p[4] - (k.center[3] ?? 0))).sort((x, y) => x - y)
      return d[Math.floor(d.length * 0.88)] || 1
    })
    const rows: number[][] = this.homes.map(() => [])
    a.points.forEach((p, i) => {
      const k = Math.min(K - 1, Math.max(0, p[5])), q = a.clusters[p[5]]?.center ?? [0, 0, 0, 0], home = this.homes[k], r = this.sizes[k], s0 = r / (spread[k] || 1)
      const o = [p[1] - q[0], p[2] - q[1], p[3] - q[2], p[4] - (q[3] ?? 0)], far = Math.hypot(...o) * s0 / r, s = s0 * (far > 1.35 ? 1.35 / far : 1)
      this.p4.set(o.map(v => v * s), i * 4); this.isle.set([home.x, home.y, home.z], i * 3)
      rows[k].push(i)
    })
    rows.forEach((r, k) => this.loosen(r, this.sizes[k]))
    a.points.forEach((p, i) => {
      const k = Math.min(K - 1, Math.max(0, p[5])), home = this.homes[k], x = home.x + this.p4[i * 4], z = home.z + this.p4[i * 4 + 2], list = lists[k]
      let best = V(), near = 1e9
      if (suit) best.copy(home); else for (let t = 0; t < 7; t++) { const l = this.onFibre(list[Math.floor(hash(i * 3.7 + t) * list.length)], 0.80 + 0.2 * hash(i * 5.1 + t)), d = (l.x - x) ** 2 + (l.z - z) ** 2; if (d < near) { near = d; best = l } }
      this.limb.set([best.x, best.y, best.z], i * 3)
      c.setHSL(((hue - 14 + (suit ? 28 : 128) * (K > 1 ? k / (K - 1) : 0.5) + (hash(i) - 0.5) * 16 + 720) % 360) / 360, 0.92, 0.58)
      tint.set([c.r, c.g, c.b], i * 3); row[i] = k; arm[i] = K + Math.min(arms - 1, Number(p[7] ?? 0))
    })
    this.buildStrands(tint)
    this.buildLinks(tint)
    this.buildFlow(tint, row, arm)
    this.buildSpirits(tint)
  }

  /** Push apart what sits too close, so that every spirit can be seen and touched on its own. Who is next to whom hardly changes. */
  private loosen(ids: number[], size: number) {
    const n = ids.length, P = this.p4, gap = Math.min(0.17, 1.5 * size / Math.cbrt(Math.max(1, n))), rounds = Math.min(16, Math.floor(3e7 / (n * n + 1)))
    for (let k = 0; k < rounds; k++) for (let x = 0; x < n; x++) {
      const a = ids[x] * 4
      for (let y = x + 1; y < n; y++) {
        const b = ids[y] * 4, d0 = P[b] - P[a], d1 = P[b + 1] - P[a + 1]
        if (d0 > gap || d0 < -gap || d1 > gap || d1 < -gap) continue
        const d2 = P[b + 2] - P[a + 2], d3 = P[b + 3] - P[a + 3], q = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3
        if (q >= gap * gap) continue
        const d = Math.sqrt(q), v = d > 1e-4 ? [d0 / d, d1 / d, d2 / d, d3 / d] : [hash(a) - 0.5, hash(a + 1) - 0.5, hash(b) - 0.5, 0], m = (gap - d) * 0.35
        for (let i = 0; i < 4; i++) { P[a + i] -= v[i] * m * (i === 3 ? 0.4 : 1); P[b + i] += v[i] * m * (i === 3 ? 0.4 : 1) }
      }
    }
    for (const i of ids) { const l = Math.hypot(P[i * 4], P[i * 4 + 1], P[i * 4 + 2], P[i * 4 + 3]) / (size * 1.4); if (l > 1) for (let j = 0; j < 4; j++) P[i * 4 + j] /= l }
  }

  private strand(free: boolean) {
    return this.material(`
uniform float uPick,uPickA,uMany,uCrowd; attribute vec3 limb,tint; attribute float seed; ${free ? 'attribute vec3 drop;' : 'attribute vec4 p4; attribute vec3 isle; attribute float hot;'} varying float vT,vS,vA,vSeed,vHot,vWave; varying vec3 vC;
varying float vMe; void main(){ float t=position.x*smoothstep(0.72,1.0,uGrow-seed*0.08), me=${free ? '0.0' : 'float(gl_InstanceID==int(uPick))*uPickA'}; vMe=me; vec3 a=bend(limb);
  ${free ? 'vec3 b=a+drop; float sw=0.05+0.05*seed; b.x+=sw*sin(uTime*0.55+seed*17.0+a.x); b.z+=sw*cos(uTime*0.47+seed*11.0);' : 'vec3 b=star(p4,isle);'}
  vec3 p=hang(a,b,t,seed); gl_Position=ribbon(p,hang(a,b,t+0.02,seed),position.y,${free ? '1.15' : 'mix(1.2,1.9,hot*uFocus)+3.0*me'});
  vT=t; vS=position.y; vSeed=seed; vC=tint; vWave=wave(p); vHot=${free ? '0.0' : 'hot*uArrive*uFocus'};
  vA=haze(gl_Position.w)*uFade*mix(1.0,${free ? '0.28' : 'mix(0.25,1.6*mix(0.4,1.0,uCrowd),hot)'},uFocus)*mix(1.0,0.45,uApart)*(1.0-0.35*uPickA*(1.0-me)); ${free ? '' : 'if(max(max(me,hot*uFocus),step(seed,uMany*1.6))<0.02){ vA=0.0; gl_Position=vec4(2.0,2.0,2.0,1.0); }'} }`,
      `uniform vec3 uHue,uHue2,uCoral; uniform float uTime; varying float vMe,vT,vS,vA,vSeed,vHot,vWave; varying vec3 vC;
void main(){ float bead=pow(0.5+0.5*cos(6.2832*(vT*${free ? '26.0' : '15.0'}+vSeed*5.0)),7.0), run=pow(fract(vT*0.8-uTime*(0.07+0.06*vSeed)+vSeed*9.0),20.0);
  float lum=${free ? '0.050+bead*0.30*smoothstep(0.12,0.75,vT)*smoothstep(1.0,0.86,vT)+run*0.55' : '0.12+bead*0.16*vT+run*0.9'};
  vec3 c=mix(vC,uCoral,vHot); c=mix(c,vec3(1.0),run*0.5);
  gl_FragColor=vec4(c*(lum+vHot*0.35+vWave*0.8)*vA*smoothstep(1.0,0.25,abs(vS)),1.0);
  if(vMe>0.01){ float w=0.0; for(int i=0;i<3;i++) w+=smoothstep(0.30,0.0,abs(vS-0.55*sin(vT*26.0+uTime*1.4+float(i)*2.0944))); gl_FragColor.rgb+=mix(vC,vec3(1.0),0.25+0.6*pow(fract(vT*2.0-uTime*0.9),8.0))*w*(0.30+1.6*pow(fract(vT*2.0-uTime*0.9),8.0))*vMe*smoothstep(0.0,0.15,vT); } }`, { side: THREE.DoubleSide })
  }
  private buildStrands(tint: Float32Array) {
    const n = this.seeds.length, g = this.strips(n > 4000 ? 10 : 18, n), set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.InstancedBufferAttribute(a, w))
    set('limb', this.limb, 3); set('p4', this.p4, 4); set('isle', this.isle, 3); set('tint', tint, 3); set('seed', this.seeds, 1); set('hot', this.hot, 1)
    const m = this.put(new THREE.Mesh(g, this.strand(false)), 3); m.name = 'strands'
  }
  /** Strands that carry nothing yet. They make the crown full, and thin out first when the machine is busy. */
  private buildSpare() {
    const N = 2600, F = this.fibres.length, limb = new Float32Array(N * 3), drop = new Float32Array(N * 3), tint = new Float32Array(N * 3), seed = new Float32Array(N), c = new THREE.Color(), K = this.homes.length
    for (let i = 0; i < N; i++) {
      const j = Math.floor(hash(i + 0.21) * F), s = 0.70 + 0.30 * Math.sqrt(hash(i + 0.37)), p = this.onFibre(j, s), len = Math.min(p.y - GROUND - 0.3, (0.35 + 1.25 * hash(i + 0.63) ** 1.6) * (0.6 + 0.5 * s))
      limb.set([p.x, p.y, p.z], i * 3); drop.set([p.x * 0.07 + (hash(i + 0.7) - 0.5) * 0.14, -Math.max(0.1, len), p.z * 0.07 + (hash(i + 0.8) - 0.5) * 0.14], i * 3)
      c.copy(this.u.uHue.value).lerp(this.u.uHue2.value, clamp(this.fibreOf[j] / Math.max(1, K - 1) + (hash(i + 0.9) - 0.5) * 0.5)); tint.set([c.r, c.g, c.b], i * 3); seed[i] = hash(i + 0.11)
    }
    const g = this.strips(16, N), set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.InstancedBufferAttribute(a, w))
    set('limb', limb, 3); set('drop', drop, 3); set('tint', tint, 3); set('seed', seed, 1)
    this.put(new THREE.Mesh(g, this.strand(true)), 2); this.spare.push({ geo: g, all: N })
  }

  /** Each memory is a small living thing: a bright seed in a soft veil, with cilia that beat slowly. */
  private buildSpirits(tint: Float32Array) {
    const n = this.seeds.length, g = new THREE.BufferGeometry(), set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.BufferAttribute(a, w))
    set('position', new Float32Array(n * 3), 3); set('p4', this.p4, 4); set('isle', this.isle, 3); set('tint', tint, 3); set('hot', this.hot, 1); set('seed', this.seeds, 1)
    this.put(new THREE.Points(g, this.material(`
attribute vec4 p4; attribute vec3 isle,tint; attribute float hot,seed; uniform float uSize,uPick,uPickA,uMany,uCrowd; varying vec3 vC; varying float vA,vSeed,vFine,vBlur,vHot;
void main(){ vec3 p=star(p4,isle); vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m;
  float me=float(gl_VertexID==int(uPick))*uPickA, h=hot*uArrive*uFocus, dim=uFocus*(1.0-hot*uArrive), z=max(-m.z,0.1), wv=wave(p); vBlur=smoothstep(1.3,3.6,abs(z-uDist));
  float px=uScale*uSize*(2.5+0.9*seed)*mix(1.0,mix(0.95,1.75,uCrowd),h)*mix(1.0,0.72,dim)*(1.0+0.35*wv+uPulse*0.22*sin(uTime*3.0+seed*6.3))*(1.0+0.35*vBlur)*(1.0+0.7*me)/z;
  if(uForm>0.5) px*=mix(1.0,0.55,h);                                 // close together around the helmet: smaller, so they stay apart
  float born=smoothstep(0.90,1.0,uGrow-seed*0.05); gl_PointSize=clamp(px*born, 2.0, 170.0); vFine=smoothstep(13.0,30.0,px)*(1.0-0.75*vBlur);
  vC=mix(tint,mix(uCoral,vec3(1.0),0.15),h); vA=mix(1.0,0.16,dim)*mix(1.0,max(1.35*uCrowd,me),h)*(1.0+1.3*wv)*haze(z)*uFade*born*mix(1.0,0.5,uApart)*(1.0-0.45*uPickA*(1.0-me))*(0.85+0.15*sin(uTime*(0.7+seed)+seed*40.0))*mix(pow(uMany,0.72),1.0,max(me,h*smoothstep(0.0,0.3,uMany))); if(uForm>0.5) vA*=mix(1.0,0.36,h); vSeed=seed; vHot=h; }`,
      `uniform float uTime,uForm; varying vec3 vC; varying float vA,vSeed,vFine,vBlur,vHot;
void main(){ vec2 p=gl_PointCoord*2.0-1.0; float d=length(p); if(d>1.0) discard;
  if(uForm>0.5){ float e=fwidth(d)*1.3, q=fract(atan(p.y,p.x)/6.28318*2.0+vSeed*7.0+uTime*(0.03+0.05*vSeed)), ring=smoothstep(e,0.0,abs(d-0.46)-0.012)*step(0.22,q)*vFine;
    gl_FragColor=vec4((vC*(exp(-d*d*16.0)*0.55+ring*0.75+pow(1.0-d,3.0)*0.10)+mix(vC,vec3(1.0),0.65)*exp(-d*d*mix(120.0,40.0,vBlur))*1.2)*vA,1.0); return; }
  float r=vSeed*6.28+uTime*(0.08+0.1*vSeed), a=atan(p.y,p.x)+r, beat=0.5+0.5*sin(uTime*(1.1+0.7*vSeed)+vSeed*30.0);
  float core=exp(-d*d*mix(70.0,26.0,vBlur)), body=exp(-d*d*14.0)*0.42, glow=pow(1.0-d,3.0)*0.11;
  float hair=pow(abs(cos(a*4.5+sin(d*(5.0+2.0*beat)-uTime*1.3+vSeed*20.0)*0.42)),26.0)*smoothstep(0.10,0.24,d)*smoothstep(0.62+0.32*beat,0.30,d);
  float tip=smoothstep(0.07,0.0,abs(d-0.56-0.12*beat))*pow(abs(cos(a*4.5+sin((0.56+0.12*beat)*(5.0+2.0*beat)-uTime*1.3+vSeed*20.0)*0.42)),18.0);
  vec3 c=vC*(body*0.62+glow*1.2+(hair*0.40+tip*0.60)*vFine)+mix(vC,vec3(1.0),0.6)*exp(-d*d*mix(170.0,40.0,vBlur))*1.1+vC*core*0.35;
  gl_FragColor=vec4(c*vA,1.0); }`)), 5)
  }

  /** Similar memories of one topic, joined by fine threads. Threads between topics only show up as bonds, on demand. */
  private buildLinks(tint: Float32Array) {
    const es = this.data.edges.filter(e => this.data.points[e[0]]?.[5] === this.data.points[e[1]]?.[5])
    if (!es.length) return
    const g = this.strips(1, es.length), fill = (src: Float32Array, w: number, end: 0 | 1) => { const a = new Float32Array(es.length * w); es.forEach((e, k) => a.set(src.subarray(e[end] * w, e[end] * w + w), k * w)); return new THREE.InstancedBufferAttribute(a, w) }
    g.setAttribute('pa', fill(this.p4, 4, 0)); g.setAttribute('pb', fill(this.p4, 4, 1)); g.setAttribute('ia', fill(this.isle, 3, 0)); g.setAttribute('tint', fill(tint, 3, 0)); g.setAttribute('hot', new THREE.InstancedBufferAttribute(new Float32Array(es.length), 1))
    this.links = this.put(new THREE.Mesh(g, this.material(`
uniform float uMany; attribute vec4 pa,pb; attribute vec3 ia,tint; attribute float hot; varying vec3 vC; varying float vA,vS;
void main(){ vec3 a=star(pa,ia), b=star(pb,ia); float h=hot*uArrive*uFocus; gl_Position=ribbon(mix(a,b,position.x),mix(a,b,position.x+0.05),position.y,mix(0.9,1.6,h));
  vS=position.y; vC=mix(tint,uCoral,h); vA=(mix(0.16,0.03,uFocus)*(1.0-h)+h*0.55)*haze(gl_Position.w)*uFade*smoothstep(0.95,1.0,uGrow); if(h<0.02&&fract(float(gl_InstanceID)*0.618)>uMany*1.6){ vA=0.0; gl_Position=vec4(2.0,2.0,2.0,1.0); } }`,
      'varying vec3 vC; varying float vA,vS; void main(){ gl_FragColor=vec4(vC*vA*smoothstep(1.0,0.3,abs(vS)),1.0); }', { side: THREE.DoubleSide })), 3)
    this.links.userData.edges = es
  }

  /** One light per memory, always on its way home; and, for hits, light that climbs from the roots to them. */
  private buildFlow(tint: Float32Array, row: Float32Array, arm: Float32Array) {
    const n = Math.min(row.length, 4000), g = new THREE.BufferGeometry(), set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.BufferAttribute(a.subarray(0, n * w), w))
    set('position', new Float32Array(n * 3), 3); set('p4', this.p4, 4); set('isle', this.isle, 3); set('limb', this.limb, 3); set('tint', tint, 3); set('row', row, 1); set('arm', arm, 1); set('seed', this.seeds, 1)
    this.put(new THREE.Points(g, this.material(`
attribute vec4 p4; attribute vec3 isle,limb,tint; attribute float row,arm,seed; uniform float uMany; varying vec3 vC; varying float vA;
void main(){ float s=fract(seed*7.31+uTime*(0.018+0.012*seed)); vec3 p=course(star(p4,isle),limb,seed,row,arm,s); float in_=smoothstep(0.36,0.5,s);
  p+=(vec3(fract(seed*91.7),fract(seed*53.9),fract(seed*37.3))-0.5)*0.15*in_; vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m;
  gl_PointSize=clamp(uScale*0.36/max(-m.z,0.1),1.5,14.0); vC=mix(tint,vec3(1.0),0.3); vA=smoothstep(0.0,0.06,s)*smoothstep(1.0,0.93,s)*0.75*sqrt(uMany)*mix(1.0,0.25,uFocus)*haze(-m.z)*uFade*smoothstep(0.96,1.0,uGrow); }`,
      'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(vC*vA*smoothstep(1.0,0.1,d),1.0); }')), 4)

    const m = MAXHITS * TRAIL, r = new THREE.BufferGeometry()
    r.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m * 3), 3))
    for (const [k, w] of [['p4', 4], ['isle', 3], ['limb', 3], ['row', 1], ['arm', 1], ['lag', 1], ['seed', 1]] as const) r.setAttribute(k, new THREE.BufferAttribute(new Float32Array(m * w), w))
    r.setDrawRange(0, 0)
    this.runners = this.put(new THREE.Points(r, this.material(`
attribute vec4 p4; attribute vec3 isle,limb; attribute float row,arm,lag,seed; varying float vA;
void main(){ float s=1.0-(uQuery*1.02-lag*0.011-fract(row*0.37)*0.02); vec3 p=course(star(p4,isle),limb,seed,row,arm,s);
  vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; float k=1.0-lag/${f(TRAIL)};
  gl_PointSize=clamp(uScale*(0.4+0.9*k)/max(-m.z,0.1),2.0,44.0); vA=k*k*step(0.0,s)*step(s,1.0)*smoothstep(1.0,0.96,s)*uFade; }`,
      'uniform vec3 uCoral; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0, c=smoothstep(0.5,0.0,d); gl_FragColor=vec4(mix(uCoral,vec3(1.0),c*0.6)*(c+0.3*smoothstep(1.0,0.0,d))*vA,1.0); }')), 6)
    this.runners.userData = { row, arm }
  }

  private billboard(size: number, body: string, order: number, extra: Partial<THREE.ShaderMaterialParameters> = {}, y = HEART) {
    return this.put(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material(`varying vec2 vP; void main(){ vP=position.xy; vec4 m=modelViewMatrix*vec4(0.0,${f(y)},0.0,1.0); m.xy+=position.xy*${f(size)}; gl_Position=projectionMatrix*m; }`,
      `uniform vec3 uHue,uHue2; uniform float uTime,uGlow,uOpen,uSpin,uGrow,uPulse; varying vec2 vP; void main(){ float d=length(vP); if(d>1.0) discard; ${body} }`, extra)), order)
  }
  /** The light in the hollow: threads of plasma that turn with thought and swell with speech. */
  private buildHeart() {
    return this.billboard(0.34, `float a=atan(vP.y,vP.x), w=0.0;
  for(int i=0;i<4;i++){ float k=float(i), r=0.20+0.13*k+0.09*uOpen+0.05*sin(a*(2.0+k)+uTime*(0.7+0.3*k)+uSpin*(1.0+k*0.4)); w+=smoothstep(0.035,0.0,abs(d-r))*(0.55-0.09*k)*(0.55+0.45*sin(a*(3.0+k)-uSpin*2.0+k*2.0)); }
  float core=exp(-d*d*(30.0-9.0*uOpen)), veil=exp(-d*d*5.0)*0.5*smoothstep(1.0,0.6,d);
  gl_FragColor=vec4((mix(uHue,uHue2,d)*(veil+w)+vec3(1.0)*core*1.3)*uGlow*smoothstep(0.25,0.5,uGrow),1.0);`, 1)
  }
  /** Air lit by the tree, in front and behind. Wide and faint. */
  private buildHalo() {
    return this.billboard(3.6, `float g=exp(-d*d*5.5)*0.13+exp(-d*d*60.0)*0.17*uGlow; float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.5);
  gl_FragColor=vec4(mix(uHue,uHue2,smoothstep(0.0,0.7,d))*g*smoothstep(1.0,0.55,d)*smoothstep(0.1,0.8,uGrow)*(0.8+0.3*uPulse)+(n-0.5)/255.0,1.0);`, 1, { depthTest: false }, 0.35)
  }
  private buildDust() {
    const n = 420, g = new THREE.BufferGeometry(), p = new Float32Array(n * 3), s = new Float32Array(n)
    for (let i = 0; i < n; i++) { const a = hash(i) * 6.283, r = 0.4 + 3.9 * Math.sqrt(hash(i + 0.3)); p.set([Math.sin(a) * r, hash(i + 0.6), Math.cos(a) * r], i * 3); s[i] = hash(i + 0.9) }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1))
    return this.put(new THREE.Points(g, this.material(`attribute float seed; varying float vA,vB;
void main(){ float k=fract(position.y+uTime*0.008*(0.5+seed)); vec3 p=vec3(position.x+0.25*sin(uTime*0.13+seed*30.0),${f(GROUND)}+k*3.9,position.z+0.25*cos(uTime*0.11+seed*50.0));
  vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; float z=max(-m.z,0.1); vB=smoothstep(1.4,4.0,abs(z-uDist)); gl_PointSize=clamp(uScale*(0.22+0.9*vB)/z,1.0,60.0);
  vA=sin(3.1416*k)*(0.5+0.5*sin(uTime*0.8+seed*70.0))*mix(0.5,0.07,vB)*uGrow; }`,
      'uniform vec3 uHue; varying float vA,vB; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(mix(uHue,vec3(1.0),0.35)*vA*smoothstep(1.0,mix(0.0,0.7,vB),d),1.0); }')), 4)
  }

  /** Moss: brighter in the hollows and close to the roots, answering every wave of light. */
  private buildLand() {
    const N = 150, R = 4.5, pos: number[] = [], tone: number[] = []
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const k = i * N + j, x = ((i + hash(k)) / N * 2 - 1) * R, z = ((j + hash(k + 0.3)) / N * 2 - 1) * R, l = Math.hypot(x, z)
      if (l > R) continue
      const h = 0.05 * noise(x * 3.1, z * 3.1 + 4) + (0.05 + 0.30 * smooth((l - 1.6) / 2.6)) * noise(x * 0.9 + 9, z * 0.9), patch = noise(x * 1.7 + 30, z * 1.7) * noise(x * 5 + 3, z * 5)
      pos.push(x, GROUND + h - 0.03, z); tone.push(patch, Math.min(1, (R - l) / 1.8) * (0.35 + 0.9 * Math.exp(-l * 0.7)), hash(k + 0.5))
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('tone', new THREE.Float32BufferAttribute(tone, 3))
    this.put(new THREE.Points(g, this.material(`attribute vec3 tone; varying float vA,vT;
void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; float l=length(position.xz), big=step(0.93,tone.z);
  gl_PointSize=clamp(uPx*(9.0+22.0*big)/max(-m.z,0.5),1.0,uPx*7.0); float ring=pow(0.5+0.5*sin(l*3.4-uTime*0.55),10.0), talk=uPulse*pow(0.5+0.5*sin(l*6.0-uTime*5.0),4.0);
  vT=tone.x; vA=(0.10+0.95*tone.x*tone.x+0.12*ring+0.6*talk+0.9*wave(position)+0.25*big*(0.5+0.5*sin(uTime+tone.z*900.0)))*tone.y*haze(-m.z)*mix(1.0,0.5,uFocus)*smoothstep(l*0.12,l*0.12+0.25,uGrow); }`,
      'uniform vec3 uHue,uHue2; varying float vA,vT; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(mix(uHue,uHue2,smoothstep(0.15,0.6,vT))*vA*smoothstep(1.0,0.3,d),1.0); }')), 1)
    const disc = this.put(new THREE.Mesh(new THREE.CircleGeometry(R, 48).rotateX(-Math.PI / 2).translate(0, GROUND - 0.04, 0), this.material('varying vec2 vP; void main(){ vP=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      `uniform vec3 uHue; uniform float uGlow,uGrow; varying vec2 vP; void main(){ float l=length(vP); gl_FragColor=vec4(uHue*(exp(-l*1.25)*0.16*uGlow+0.012*smoothstep(${f(R)},1.0,l))*uGrow,1.0); }`)), 1)
    disc.name = 'pool'
  }

  /** Lantern stalks in the moss: one per month, as tall as that month is full. Left is earlier. */
  months(m: [string, number][]) { this.monthsData = m.slice(-72); this.buildPosts() }
  private buildPosts() {
    if (this.posts) { this.group.remove(this.posts); this.posts.geometry.dispose(); (this.posts.material as THREE.Material).dispose(); this.posts.dispose(); this.posts = null }
    const m = this.monthsData
    if (!m.length || !this.data.points.length) return
    const top = Math.max(1, ...m.map(x => x[1])), g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), o = new THREE.Object3D()
    const mesh = new THREE.InstancedMesh(g, this.material(`varying vec2 vP; varying float vA,vH;
void main(){ vP=vec2(position.x*2.0,position.y); vec4 base=instanceMatrix*vec4(0.0,0.0,0.0,1.0); float h=length(instanceMatrix[1].xyz); vH=h; vec4 q=modelViewMatrix*base; float up=position.y*(h+0.05);
  q.xyz+=(viewMatrix*vec4(0.0,up,0.0,0.0)).xyz; q.x+=position.x*0.07+0.012*sin(uTime*0.7+base.x*3.0)*position.y; gl_Position=projectionMatrix*q; vA=haze(-q.z)*mix(1.0,0.4,uFocus)*smoothstep(0.6,0.9,uGrow); }`,
      `uniform vec3 uHue,uHue2; varying vec2 vP; varying float vA,vH; void main(){ float y=vP.y*(vH+0.05), x=vP.x*0.035, d=length(vec2(x,y-vH));
  float stalk=smoothstep(0.0035,0.0015,abs(x))*step(y,vH)*(0.08+0.4*vP.y*vP.y), cap=exp(-d*d*9000.0)+0.35*exp(-d*d*1300.0)*smoothstep(0.034,0.02,d);
  gl_FragColor=vec4((mix(uHue,uHue2,vP.y)*(stalk+cap)+vec3(0.35)*exp(-d*d*16000.0))*vA,1.0); }`, { side: THREE.DoubleSide }), m.length)
    m.forEach(([, n], i) => {
      const a = ((i + 0.5) / m.length - 0.5) * Math.min(2.5, m.length * 0.05), r = 1.85 + 0.16 * (hash(i + 3) - 0.5)
      o.position.set(Math.sin(a) * r, GROUND, Math.cos(a) * r); o.scale.set(1, n ? 0.05 + 0.36 * Math.sqrt(n / top) : 0.015, 1); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix)
    })
    this.posts = this.put(mesh, 3)
  }

  // ---------------------------------------------------------------- behaviour
  /** How much of the decoration is drawn, 0..1. */
  setDensity(v: number) { this.density = v; for (const s of this.spare) s.geo.instanceCount = Math.round(s.all * v) }
  /** The memory being touched: its strand turns into a bright braid and its neighbours step back. */
  hold(i: number) { if (i >= 0) this.u.uPick.value = i; this.picked.to = i >= 0 ? 1 : 0 }
  private picked = new Spring(0, 9)
  private v = V()
  setVoice(v: Voice) { this.voice = v }
  setLevel(v: number) { this.level = clamp(v) }
  /** Which bud glows because the pointer is on it; -1 is the heart itself. */
  touch(g: number | null) { this.warm.forEach((s, i) => { s.to = i === g ? 1 : 0 }); this.touched.to = g === -1 ? 1 : 0 }

  update(dt: number, time: number, calm: boolean, wants: Want[]) {
    const u = this.u, { voice, level } = this, a = u.uApart.value = this.apart.step(dt, calm ? 60 : this.apart.w)
    this.open.to = { idle: 0.10 + 0.05 * Math.sin(time * 0.8), listen: 0.75 + 0.35 * level, think: 0.45, speak: 0.25 + 0.75 * level }[voice] + 0.35 * a + 0.15 * this.touched.step(dt)
    this.power.to = { idle: 0.95 + 0.08 * Math.sin(time * 0.8), listen: 1.25 + 0.4 * level, think: 1.15 + 0.25 * Math.sin(time * 3), speak: 0.9 + 1.1 * level }[voice] + 0.35 * this.touched.x
    this.speed.to = calm ? 0 : voice === 'think' ? 2.4 : 0.14
    u.uOpen.value = this.open.step(dt, voice === 'speak' ? 20 : 8); u.uGlow.value = this.power.step(dt, voice === 'speak' ? 20 : 7); u.uSpin.value += this.speed.step(dt) * dt
    u.uTime.value = time; const near = u.uPickA.value = this.picked.step(dt)
    if (u.uPick.value >= 0 && u.uPick.value < this.seeds.length) {
      const c = u.uBloom.value, p = this.rest(u.uPick.value, this.v), k = near < 0.05 ? 1 : 1 - Math.exp(-dt * 12)
      c.set(c.x + (p.x - c.x) * k, c.y + (p.y - c.y) * k, c.z + (p.z - c.z) * k, near * 2.4 * (1 - a))
    }
    const pos = this.buds.geometry.attributes.position as THREE.BufferAttribute, warm = this.buds.geometry.attributes.warm as THREE.BufferAttribute, k = smooth(a)
    this.buds.visible = a > 0.02
    for (let i = 0; i < PARTS; i++) {
      const t = (i / (PARTS - 1) - 0.5) * 2, w = this.warm[i].step(dt), ang = t * 1.1 * k, r = 1.75 * k, q = this.budAt[i]
      q.set(Math.sin(ang) * r * 1.12, (0.86 * Math.cos(t * 1.55) - 0.22) * k + (calm ? 0 : 0.018 * Math.sin(time * 0.9 + i)), 0.55 * k + 0.45 * Math.cos(ang) * k + 0.12 * w)
      if (this.form === 'suit') { const s = t * 1.72; q.set(Math.sin(s) * 1.62 * k, (1.52 * Math.cos(s) + 0.02) * k + (calm ? 0 : 0.012 * Math.sin(time * 0.9 + i)), 0.5 * k + 0.1 * w) }
      q.applyEuler(new THREE.Euler(this.spin.pitch, this.spin.yaw, 0, 'YXZ')); q.y += HEART
      pos.setXYZ(i, q.x, q.y, q.z); warm.setX(i, w)
      if (this.apart.to > 0.5 || a > 0.35) wants.push({ key: 'bud' + i, a: ORIGIN, b: q, thick: 1.3 + w })
    }
    pos.needsUpdate = warm.needsUpdate = this.buds.visible
    this.bonds.update(dt, wants, calm)
  }
  /** World position of function i. */
  anchor(i: number, out: THREE.Vector3) { return out.copy(this.budAt[i] ?? ORIGIN) }

  /** Mark memories. Returns how many of them are on the map. */
  mark(ids: Iterable<number>): number {
    let n = 0
    const heat = this.u.uHot.value, hits: number[] = []
    this.hot.fill(0); heat.fill(0)
    for (const id of ids) {
      const i = this.index.get(id)
      if (i === undefined || this.hot[i]) continue
      this.hot[i] = 1; n++; hits.push(i); heat[Math.min(HOTS - 1, Math.max(0, this.data.points[i][5]))] = 1
    }
    // Light adds up: a whole topic lit as brightly as one answer would be a white blot. Around the helmet they are dim already.
    this.u.uCrowd.value = this.form === 'suit' ? 1 : Math.min(1, Math.max(0.2, Math.sqrt(6 / Math.max(1, n))))
    for (const o of this.group.children) { const h = (o as THREE.Mesh).geometry?.attributes.hot; if (h && h !== this.links?.geometry.attributes.hot) h.needsUpdate = true }
    if (this.links) {
      const h = this.links.geometry.attributes.hot as THREE.BufferAttribute
      ;(this.links.userData.edges as [number, number][]).forEach((e, k) => { h.array[k] = this.hot[e[0]] && this.hot[e[1]] ? 1 : 0 }); h.needsUpdate = true
    }
    if (this.runners) {
      const g = this.runners.geometry, a = g.attributes, { row, arm } = this.runners.userData as { row: Float32Array; arm: Float32Array }, some = hits.slice(0, MAXHITS)
      const copy = (k: string, src: Float32Array, i: number, to: number) => { const w = a[k].itemSize; (a[k].array as Float32Array).set(src.subarray(i * w, i * w + w), to * w) }
      some.forEach((i, h) => { for (let t = 0; t < TRAIL; t++) {
        const k = h * TRAIL + t
        copy('p4', this.p4, i, k); copy('isle', this.isle, i, k); copy('limb', this.limb, i, k); copy('row', row, i, k); copy('arm', arm, i, k); copy('seed', this.seeds, i, k); a.lag.array[k] = t
      } })
      for (const k of ['p4', 'isle', 'limb', 'row', 'arm', 'seed', 'lag']) a[k].needsUpdate = true
      g.setDrawRange(0, some.length * TRAIL)
    }
    return n
  }
  /** Memories that are really linked to this one in the data. */
  kin(i: number) { return this.near[i] ?? [] }
  where(id: number) { return this.index.get(id) }

  /** The same maths as star() in GLSL. */
  at(i: number, out: THREE.Vector3) {
    this.rest(i, out)
    const c = this.u.uBloom.value, x = out.x - c.x, y = out.y - c.y, z = out.z - c.z, l = Math.hypot(x, y, z) / ROOM, k = (1 + c.w) / (1 + c.w * l)
    return l < 1 ? out.set(c.x + x * k, c.y + y * k, c.z + z * k) : out
  }
  /** Where it would be if nobody touched anything. */
  private rest(i: number, out: THREE.Vector3) {
    const p = this.p4, o = i * 4, a = this.u.uW.value, cx = Math.cos(a.x), sx = Math.sin(a.x), cy = Math.cos(a.y), sy = Math.sin(a.y), cz = Math.cos(a.z), sz = Math.sin(a.z), k = this.u.uApart.value
    let x = p[o], y = p[o + 1], z = p[o + 2], w = p[o + 3], t: number
    t = cx * x - sx * w; w = sx * x + cx * w; x = t
    t = cy * y - sy * w; w = sy * y + cy * w; y = t
    t = cz * z - sz * w; w = sz * z + cz * w; z = t
    const s = DEPTH / Math.max(DEPTH - w, 1), q = this.isle, e = 1 + k * 0.3
    return out.set(q[i * 3] * e + x * s, q[i * 3 + 1] + k * 0.1 + y * s * FLAT, q[i * 3 + 2] * e + z * s)
  }

  /** Screen position of every memory: x, y in pixels, then how far in front of the camera it is, 0 when behind it. at() for all of them at once. */
  project(m: THREE.Matrix4, w: number, h: number, out: Float32Array) {
    const p = this.p4, q = this.isle, e = m.elements, a = this.u.uW.value, cx = Math.cos(a.x), sx = Math.sin(a.x), cy = Math.cos(a.y), sy = Math.sin(a.y), cz = Math.cos(a.z), sz = Math.sin(a.z), k = this.u.uApart.value, far = 1 + k * 0.3, c = this.u.uBloom.value
    for (let i = 0, n = this.seeds.length; i < n; i++) {
      const o = i * 4, j = i * 3, x0 = p[o], y0 = p[o + 1], z0 = p[o + 2], w0 = p[o + 3]
      const w1 = sx * x0 + cx * w0, w2 = sy * y0 + cy * w1, s = DEPTH / Math.max(DEPTH - (sz * z0 + cz * w2), 1)
      let x = q[j] * far + (cx * x0 - sx * w0) * s, y = q[j + 1] + k * 0.1 + (cy * y0 - sy * w1) * s * FLAT, z = q[j + 2] * far + (cz * z0 - sz * w2) * s
      if (c.w > 0.01) {
        const ox = x - c.x, oy = y - c.y, oz = z - c.z, l = ox * ox + oy * oy + oz * oz
        if (l < ROOM * ROOM) { const r = (1 + c.w) / (1 + c.w * Math.sqrt(l) / ROOM); x = c.x + ox * r; y = c.y + oy * r; z = c.z + oz * r }
      }
      const v = e[3] * x + e[7] * y + e[11] * z + e[15]
      out[j] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / v + 1) / 2 * w; out[j + 1] = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / v) / 2 * h; out[j + 2] = v > 0.1 ? v : 0
    }
  }

  clear() {
    this.seeds = new Float32Array(0)
    for (const o of [...this.group.children] as THREE.Mesh[]) if (!this.lasting.includes(o)) { this.group.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose(); if (o === (this.posts as unknown)) this.posts!.dispose() }
    this.runners = this.posts = null; this.links = null; this.spare = []
  }
}
export const ORIGIN = V(0, HEART, 0)
