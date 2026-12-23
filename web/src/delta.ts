import * as THREE from 'three'
import type { Atlas } from './api'

const DEPTH = 3.2, FLAT = 0.66, GROUND = -1.32, LEN = 64, MOUTH = 1.7
const MAXHITS = 60, TRAIL = 16
/** Shared GLSL: where a memory is, and where its water runs. */
const LIB = /* glsl */`
uniform vec3 uW; uniform float uPulse,uTime,uDist,uFade,uFocus,uArrive; uniform sampler2D uPath;
vec3 star(vec4 p, vec3 isle){
  float c=cos(uW.x), s=sin(uW.x); p.xw=vec2(c*p.x-s*p.w, s*p.x+c*p.w);
  c=cos(uW.y); s=sin(uW.y); p.yw=vec2(c*p.y-s*p.w, s*p.y+c*p.w);
  c=cos(uW.z); s=sin(uW.z); p.zw=vec2(c*p.z-s*p.w, s*p.z+c*p.w);
  vec3 q=p.xyz*(${DEPTH.toFixed(1)}/max(${DEPTH.toFixed(1)}-p.w, 1.0));
  q*=1.0+uPulse*0.07*sin(uTime*3.0-length(q)*5.0);
  return isle+vec3(q.x, q.y*${FLAT}, q.z);
}
vec3 path(float row, float s){
  float x=clamp(s,0.0,1.0)*${LEN - 1}.0; int i=min(int(x),${LEN - 2});
  return mix(texelFetch(uPath,ivec2(i,int(row)),0).xyz, texelFetch(uPath,ivec2(i+1,int(row)),0).xyz, x-float(i));
}
/** 0 = the memory itself, .3 = the foot of its island, .85 = the river mouth, 1 = its own kind's arm of the sea. */
vec3 course(vec3 from, float row, float arm, float s){
  vec3 foot=path(row,0.0);
  if(s<0.3){ float k=s/0.3; vec3 bend=mix(from,foot,0.45); bend.xz+=normalize(foot.xz+vec2(1e-3))*0.12; return mix(mix(from,bend,k),mix(bend,foot,k),k); }
  return s<0.85 ? path(row,(s-0.3)/0.55) : path(arm,(s-0.85)/0.15);
}
float haze(float z){ return clamp(1.12-(z-uDist)*0.15, 0.22, 1.15); }`

/** Hits, and only hits, use this colour. */
const CORAL = new THREE.Color(1.0, 0.42, 0.29)
const hash = (i: number) => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v) }
function noise(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), at = (a: number, b: number) => hash(a * 57 + b * 131)
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
}
type XZ = [number, number]
const stem = (z: number): XZ => [0.22 * Math.sin(z * 1.35 + 0.6), z]

/** The tidal delta: islands of memories, and the river system that drains them. Every bright point, line and
 *  moving light is a real memory or a real link. Terrain is the only decoration: dimmer, and never pickable. */
export class Delta {
  readonly group = new THREE.Group()
  readonly u = {
    uW: { value: new THREE.Vector3() }, uPulse: { value: 0 }, uTime: { value: 0 }, uDist: { value: 7 }, uFade: { value: 0 }, uFocus: { value: 0 }, uArrive: { value: 1 },
    uScale: { value: 1 }, uPath: { value: null as THREE.DataTexture | null }, uQuery: { value: 2 }, uView: { value: new THREE.Vector2(1, 1) }, uPx: { value: 1 },
    uCoral: { value: CORAL }, uHue: { value: new THREE.Color() }, uHot: { value: new Float32Array(20) },
  }
  data: Atlas = { total: 0, clusters: [], edges: [], points: [] }
  hot = new Float32Array(0)
  /** Where each island floats. */
  homes: THREE.Vector3[] = []
  sizes: number[] = []
  private index = new Map<number, number>()
  private p4 = new Float32Array(0)
  private isle = new Float32Array(0)
  private paths: Float32Array[] = []
  private stars: THREE.Points | null = null
  private links: THREE.Mesh[] = []
  private runners: THREE.Points | null = null
  private posts: THREE.InstancedMesh | null = null
  private monthsData: [string, number][] = []

  load(a: Atlas, hue: number) {
    this.clear()
    this.data = a
    this.index = new Map(a.points.map((p, i) => [p[0], i]))
    this.u.uHue.value.setHSL(hue / 360, 0.55, 0.6)
    this.u.uHot.value.fill(0); this.u.uFocus.value = 0; this.u.uQuery.value = 2; this.u.uArrive.value = 1
    const n = a.points.length, K = a.clusters.length
    this.hot = new Float32Array(n)
    this.layout()
    this.rivers()
    const tint = new Float32Array(n * 3), row = new Float32Array(n), arm = new Float32Array(n), c = new THREE.Color()
    this.p4 = new Float32Array(n * 4); this.isle = new Float32Array(n * 3)
    const spread = a.clusters.map((k, i) => {
      const d = a.points.filter(p => p[5] === i).map(p => Math.hypot(p[1] - k.center[0], p[2] - k.center[1], p[3] - k.center[2], p[4] - k.center[3])).sort((x, y) => x - y)
      return d[Math.floor(d.length * 0.88)] || 1
    })
    // Islands fan out around the persona's own hue instead of using the whole rainbow.
    const hues = a.clusters.map((_, i) => ((hue + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 15 + 720) % 360) / 360)
    const kinds = Math.max(1, this.paths.length - K)
    a.points.forEach((p, i) => {
      const k = p[5], q = a.clusters[k]?.center ?? [0, 0, 0, 0], home = this.homes[k] ?? new THREE.Vector3(), r = this.sizes[k] ?? 0.5, f = r / (spread[k] || 1)
      const o = [p[1] - q[0], p[2] - q[1], p[3] - q[2], p[4] - (q[3] ?? 0)], far = Math.hypot(...o) * f / r, s = f * (far > 1.35 ? 1.35 / far : 1)
      this.p4.set(o.map(v => v * s), i * 4)
      this.isle.set([home.x, home.y, home.z], i * 3)
      c.setHSL(hues[k] ?? hue / 360, 0.6, 0.62 + (i % 7) * 0.025)
      tint.set([c.r, c.g, c.b], i * 3)
      row[i] = Math.max(0, k); arm[i] = K + Math.min(kinds - 1, Number(p[7] ?? 0))
    })
    if (!n) return
    this.buildStars(tint, row, arm)
    this.buildLinks(tint)
    this.buildWater()
    this.buildFlow(tint, row, arm)
    this.buildLand()
    this.buildPosts()
  }

  /** Islands stand on a ring that leaves the front open. Their order around it follows the data's own layout. */
  private layout() {
    const cs = this.data.clusters, K = cs.length, total = cs.reduce((n, c) => n + c.count, 0) || 1
    this.homes = cs.map(() => new THREE.Vector3()); this.sizes = cs.map(c => Math.min(0.72, 0.30 + 0.82 * Math.sqrt(c.count / total)))
    const order = cs.map((c, i) => ({ i, a: Math.atan2(c.center[0], c.center[2]) })).sort((x, y) => x.a - y.a)
    order.forEach(({ i }, k) => {
      const f = K === 1 ? 0.3 : k / (K - 1), a = (-64 - 232 * f) * Math.PI / 180, back = Math.sin(f * Math.PI), r = 2.02 + 0.5 * back + 0.24 * (k % 2)
      this.homes[i].set(Math.sin(a) * r, 0.12 + 1.42 * back ** 1.3 + (k % 2 ? 0.26 : -0.16), Math.cos(a) * r)
    })
  }

  /** Feet → tributaries → one stem → the mouth → one arm per kind of memory. Sampled evenly, as rows of a texture. */
  private rivers() {
    const K = this.data.clusters.length, arms = Math.max(1, Math.min(7, this.data.kinds?.length ?? 1)), raw: XZ[][] = []
    for (let i = 0; i < K; i++) {
      const h = this.homes[i], foot: XZ = [h.x * 1.02, h.z * 1.02], side = Math.sign(foot[0]) || 1
      const slope = Math.tan((58 + 24 * hash(i + 3)) * Math.PI / 180), z = Math.min(MOUTH - 0.35 - 0.12 * (i % 3), Math.max(-2.3, foot[1] + Math.abs(foot[0]) / slope)), join = stem(z), pts: XZ[] = []
      for (let k = 0; k <= 30; k++) {
        const t = k / 30, u = 1 - t, c1: XZ = [foot[0] * 0.72, foot[1] + 0.05], c2: XZ = [join[0] + side * 0.2, z - 0.42]
        const wave = 0.085 * Math.sin(t * 9 + i * 1.7) * Math.sin(Math.PI * t)
        pts.push([u ** 3 * foot[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * join[0], u ** 3 * foot[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * join[1] + wave])
      }
      for (let y = z + 0.06; y < MOUTH; y += 0.06) pts.push(stem(y))
      pts.push(stem(MOUTH)); raw.push(pts)
    }
    const m = stem(MOUTH)
    for (let i = 0; i < arms; i++) {
      const a = (arms === 1 ? 0 : (i / (arms - 1) - 0.5) * 2.1) + 0.12 * (hash(i + 40) - 0.5), pts: XZ[] = []
      for (let k = 0; k <= 20; k++) { const t = k / 20, l = t * (1.5 + 0.25 * hash(i)), b = a * (0.35 + 0.65 * t); pts.push([m[0] + Math.sin(b) * l + 0.05 * Math.sin(t * 8 + i), m[1] + Math.cos(b) * l]) }
      raw.push(pts)
    }
    this.paths = raw.map(resample)
    const tex = new Float32Array(this.paths.length * LEN * 4)
    this.paths.forEach((p, r) => { for (let i = 0; i < LEN; i++) tex.set([p[i * 2], GROUND + 0.012, p[i * 2 + 1], 1], (r * LEN + i) * 4) })
    this.u.uPath.value?.dispose()
    if (!raw.length) return
    const t = this.u.uPath.value = new THREE.DataTexture(tex, LEN, this.paths.length, THREE.RGBAFormat, THREE.FloatType)
    t.needsUpdate = true
  }

  private material(vertexShader: string, fragmentShader: string, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
    return new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: LIB + vertexShader, fragmentShader, ...extra })
  }
  private put<T extends THREE.Object3D>(o: T, order: number) { o.frustumCulled = false; o.renderOrder = order; this.group.add(o); return o }

  private buildStars(tint: Float32Array, row: Float32Array, arm: Float32Array) {
    const n = row.length, g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    const set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.BufferAttribute(a, w))
    set('p4', this.p4, 4); set('isle', this.isle, 3); set('tint', tint, 3); set('hot', this.hot, 1); set('row', row, 1); set('arm', arm, 1)
    this.stars = this.put(new THREE.Points(g, this.material(`
attribute vec4 p4; attribute vec3 isle,tint; attribute float hot; uniform float uScale; uniform vec3 uCoral; varying vec3 vC; varying float vA;
void main(){ vec4 m=modelViewMatrix*vec4(star(p4,isle),1.0); gl_Position=projectionMatrix*m;
  float h=hot*uArrive*uFocus, dim=uFocus*(1.0-hot*uArrive);
  gl_PointSize=clamp(uScale*mix(1.0,1.9,h)*mix(1.0,0.72,dim)/max(-m.z,0.1), 3.0, 90.0);
  vC=mix(tint,mix(uCoral,vec3(1.0),0.22),h); vA=mix(0.92,0.17,dim)*mix(1.0,1.5,h)*haze(-m.z)*uFade; }`,
      `varying vec3 vC; varying float vA;
void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard;
  float core=smoothstep(0.42,0.16,d), halo=pow(1.0-d,3.0);
  gl_FragColor=vec4(mix(vC,vec3(1.0),core*0.35)*(core+halo*0.4)*vA,1.0); }`)), 4)
  }

  /** Links as thin bands with a real width in pixels. Links between islands dip down to the water on the way. */
  private buildLinks(tint: Float32Array) {
    const at = (i: number) => this.data.points[i][5], inside: [number, number][] = [], across: [number, number][] = []
    for (const e of this.data.edges) (at(e[0]) === at(e[1]) ? inside : across).push(e)
    const make = (es: [number, number][], seg: number) => {
      const g = new THREE.InstancedBufferGeometry(), v: number[] = [], ix: number[] = []
      for (let i = 0; i <= seg; i++) v.push(i / seg, -1, 0, i / seg, 1, 0)
      for (let i = 0; i < seg; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.instanceCount = es.length
      const fill = (src: Float32Array, w: number, end: 0 | 1) => { const a = new Float32Array(es.length * w); es.forEach((e, k) => a.set(src.subarray(e[end] * w, e[end] * w + w), k * w)); return new THREE.InstancedBufferAttribute(a, w) }
      g.setAttribute('pa', fill(this.p4, 4, 0)); g.setAttribute('pb', fill(this.p4, 4, 1)); g.setAttribute('ia', fill(this.isle, 3, 0)); g.setAttribute('ib', fill(this.isle, 3, 1))
      g.setAttribute('ta', fill(tint, 3, 0)); g.setAttribute('tb', fill(tint, 3, 1)); g.setAttribute('hot', new THREE.InstancedBufferAttribute(new Float32Array(es.length), 1))
      const m = this.put(new THREE.Mesh(g, this.material(`
attribute vec4 pa,pb; attribute vec3 ia,ib,ta,tb; attribute float hot; uniform vec2 uView; uniform float uPx; uniform vec3 uCoral; varying vec3 vC; varying float vA,vS;
vec3 at(vec3 a, vec3 b, float t){ ${seg === 1 ? 'return mix(a,b,t);' : `vec3 c=vec3(ia.x,${(GROUND + 0.1).toFixed(2)},ia.z)*vec3(0.8,1.0,0.8), d=vec3(ib.x,${(GROUND + 0.1).toFixed(2)},ib.z)*vec3(0.8,1.0,0.8); float u=1.0-t; return u*u*u*a+3.0*u*u*t*c+3.0*u*t*t*d+t*t*t*b;`} }
void main(){ vec3 a=star(pa,ia), b=star(pb,ib); float t=position.x;
  vec4 p=projectionMatrix*modelViewMatrix*vec4(at(a,b,t),1.0), q=projectionMatrix*modelViewMatrix*vec4(at(a,b,t<0.5?t+0.02:t-0.02),1.0);
  vec2 d=(q.xy/q.w-p.xy/p.w)*uView*(t<0.5?1.0:-1.0); d=length(d)>1e-5?normalize(d):vec2(1.0,0.0);
  float h=hot*uArrive*uFocus; p.xy+=vec2(-d.y,d.x)*position.y*mix(1.1,1.7,h)*uPx/uView*p.w; gl_Position=p; vS=position.y;
  vC=mix(mix(ta,tb,t),uCoral,h); vA=mix(${seg === 1 ? '0.30' : '0.085*(0.35+0.65*abs(2.0*t-1.0))'},${seg === 1 ? '0.055' : '0.018'},uFocus)*(1.0-h)+h*0.6; vA*=haze(p.w)*uFade; }`,
        'varying vec3 vC; varying float vA,vS; void main(){ gl_FragColor=vec4(vC*vA*smoothstep(1.0,0.35,abs(vS)),1.0); }', { side: THREE.DoubleSide })), 3)
      m.userData.edges = es
      this.links.push(m)
    }
    if (inside.length) make(inside, 1)
    if (across.length) make(across, 18)
  }

  /** Width follows how much each branch carries. */
  private buildWater() {
    const cs = this.data.clusters, K = cs.length, total = cs.reduce((n, c) => n + c.count, 0) || 1, pos: number[] = [], at: number[] = [], ix: number[] = []
    const strip = (p: Float32Array, from: number, to: number, w: (f: number) => number, id: number, s0: number, s1: number) => {
      const base = pos.length / 3
      for (let i = from; i <= to; i++) {
        const a = Math.max(0, i - 1), b = Math.min(LEN - 1, i + 1), dx = p[b * 2] - p[a * 2], dz = p[b * 2 + 1] - p[a * 2 + 1], l = Math.hypot(dx, dz) || 1, f = (i - from) / (to - from || 1), h = w(f)
        for (const e of [-1, 1]) { pos.push(p[i * 2] - dz / l * h * e, GROUND + 0.004, p[i * 2 + 1] + dx / l * h * e); at.push(s0 + (s1 - s0) * f, e, id, h) }
        if (i < to) { const k = base + (i - from) * 2; ix.push(k, k + 1, k + 2, k + 2, k + 1, k + 3) }
      }
    }
    const width = (share: number) => 0.018 + 0.085 * Math.sqrt(share)
    let first = MOUTH
    for (let i = 0; i < K; i++) {
      const p = this.paths[i]
      let j = 0                                              // where it meets the stem
      while (j < LEN - 1 && Math.abs(p[j * 2] - stem(p[j * 2 + 1])[0]) > 0.012) j++
      const w = width(cs[i].count / total)
      first = Math.min(first, p[j * 2 + 1])
      strip(p, 0, Math.min(LEN - 1, j + 1), f => w * (0.35 + 0.65 * f), i, 0.3, 0.3 + 0.55 * j / (LEN - 1))
    }
    const main = resample(Array.from({ length: 60 }, (_, i) => stem(first + (MOUTH - first) * i / 59)))
    const carried = (z: number) => cs.reduce((n, c, i) => { const p = this.paths[i]; let j = 0; while (j < LEN - 1 && Math.abs(p[j * 2] - stem(p[j * 2 + 1])[0]) > 0.012) j++; return n + (p[j * 2 + 1] <= z + 0.12 ? c.count : 0) }, 0) / total
    const flow = Array.from({ length: 65 }, (_, i) => width(carried(first + (MOUTH - first) * i / 64)))
    for (let k = 0; k < 6; k++) for (let i = 1; i < 64; i++) flow[i] = (flow[i - 1] + flow[i] + flow[i + 1]) / 3
    strip(main, 0, LEN - 1, f => flow[Math.round(f * 64)], 18, 0.42, 0.85)
    for (let r = K; r < this.paths.length; r++) strip(this.paths[r], 0, LEN - 1, f => width(1 / Math.max(1, this.paths.length - K)) * (1 - 0.6 * f), 19, 0.85, 1)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('at', new THREE.Float32BufferAttribute(at, 4)); g.setIndex(ix)
    this.put(new THREE.Mesh(g, this.material(`
attribute vec4 at; uniform float uHot[20]; varying vec4 vAt; varying float vZ,vHot;
void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; vAt=at; vZ=haze(-m.z); vHot=uHot[int(at.z+0.5)]; }`,
      `uniform float uTime,uFade,uFocus,uQuery; uniform vec3 uHue,uCoral; varying vec4 vAt; varying float vZ,vHot;
float h1(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y); }
void main(){ float e=abs(vAt.y), body=1.0-smoothstep(0.55,1.0,e);
  float thread=pow(n2(vec2(vAt.x*46.0-uTime*0.55, vAt.y*vAt.w*42.0+vAt.z*7.0)),3.0);
  float bank=smoothstep(0.62,0.86,e)*(1.0-smoothstep(0.86,1.0,e));
  float front=1.0-uQuery*1.02, wash=vHot*uFocus*smoothstep(front-0.02,front+0.05,vAt.x);   // light has come up to here
  float glow=body*(0.075+0.55*thread)+bank*0.16;
  vec3 c=mix(uHue*mix(1.0,0.42,uFocus),uCoral*1.15,wash);
  gl_FragColor=vec4(c*glow*vZ*uFade*mix(1.0,1.9,wash),1.0); }`, { side: THREE.DoubleSide })), 2)
  }

  /** One light per memory, always on its way from that memory to the sea. */
  private buildFlow(tint: Float32Array, row: Float32Array, arm: Float32Array) {
    const n = row.length, g = new THREE.BufferGeometry(), seed = Float32Array.from({ length: n }, (_, i) => hash(i + 0.5))
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    const set = (k: string, a: Float32Array, w: number) => g.setAttribute(k, new THREE.BufferAttribute(a, w))
    set('p4', this.p4, 4); set('isle', this.isle, 3); set('tint', tint, 3); set('row', row, 1); set('arm', arm, 1); set('seed', seed, 1)
    this.put(new THREE.Points(g, this.material(`
attribute vec4 p4; attribute vec3 isle,tint; attribute float row,arm,seed; uniform float uScale; varying vec3 vC; varying float vA;
void main(){ float s=fract(seed*7.31+uTime*(0.018+0.012*seed)); vec3 p=course(star(p4,isle),row,arm,s);
  float wet=smoothstep(0.26,0.34,s); p.xz+=(vec2(fract(seed*91.7),fract(seed*37.3))-0.5)*0.09*wet; p.y+=0.012*wet;
  vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m;
  gl_PointSize=clamp(uScale*0.34/max(-m.z,0.1),1.5,14.0);
  vC=tint; vA=smoothstep(0.0,0.06,s)*smoothstep(1.0,0.93,s)*mix(0.26,0.8,wet)*mix(1.0,0.3,uFocus)*haze(-m.z)*uFade; }`,
      'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(vC*vA*smoothstep(1.0,0.2,d),1.0); }')), 3)

    const m = MAXHITS * TRAIL, r = new THREE.BufferGeometry()
    r.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m * 3), 3))
    for (const [k, w] of [['p4', 4], ['isle', 3], ['row', 1], ['arm', 1], ['lag', 1]] as const) r.setAttribute(k, new THREE.BufferAttribute(new Float32Array(m * w), w))
    r.setDrawRange(0, 0)
    this.runners = this.put(new THREE.Points(r, this.material(`
attribute vec4 p4; attribute vec3 isle; attribute float row,arm,lag; uniform float uScale,uQuery; varying float vA;
void main(){ float s=1.0-(uQuery*1.02-lag*0.011-fract(row*0.37)*0.02); vec3 p=course(star(p4,isle),row,arm,s); p.y+=0.02;
  vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; float k=1.0-lag/${TRAIL}.0;
  gl_PointSize=clamp(uScale*(0.35+0.75*k)/max(-m.z,0.1),2.0,40.0);
  vA=k*k*step(0.0,s)*step(s,1.0)*smoothstep(1.0,0.96,s)*uFade; }`,
      'uniform vec3 uCoral; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; float c=smoothstep(0.5,0.1,d); gl_FragColor=vec4(mix(uCoral,vec3(1.0),c*0.6)*(c+pow(max(0.0,1.0-d),2.5)*0.5)*vA,1.0); }')), 6)
    this.runners.userData = { row, arm }
  }

  /** Points like a lidar survey: height over the river decides the shade, on a log scale, so faint old channels show. */
  private buildLand() {
    const N = 190, R = 4.7, pos: number[] = [], tone: number[] = [], river: number[] = []
    for (const p of this.paths) for (let i = 0; i < LEN; i += 2) river.push(p[i * 2], p[i * 2 + 1])
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const k = i * N + j, x = ((i + hash(k)) / N * 2 - 1) * R, z = ((j + hash(k + 0.3)) / N * 2 - 1) * R, l = Math.hypot(x, z)
      if (l > R) continue
      let d = 9
      for (let r = 0; r < river.length; r += 2) { const q = (river[r] - x) ** 2 + (river[r + 1] - z) ** 2; if (q < d) d = q }
      d = Math.sqrt(d)
      const rise = 1 - Math.exp(-Math.max(0, d - 0.03) * 2.1), h = rise * (0.10 + 0.34 * noise(x * 1.3 + 9, z * 1.3) + 0.13 * noise(x * 3.7, z * 3.7 + 4) + 0.035 * noise(x * 11, z * 11))
      if (d < 0.05 && hash(k + 0.7) < 0.7) continue
      pos.push(x, GROUND + h, z)
      tone.push(Math.log(1 + h * 26) / Math.log(12), Math.min(1, (R - l) / 1.5))
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('tone', new THREE.Float32BufferAttribute(tone, 2))
    this.put(new THREE.Points(g, this.material(`
attribute vec2 tone; uniform float uPx; varying float vA,vT;
void main(){ vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(uPx*8.5/max(-m.z,0.5),1.0,uPx*2.6);
  float ring=smoothstep(0.35,0.0,abs(fract(tone.x*5.0)-0.5)); vT=tone.x; vA=(0.05+0.17*tone.x+0.05*ring)*tone.y*haze(-m.z)*mix(1.0,0.6,uFocus)*uFade; }`,
      'uniform vec3 uHue; varying float vA,vT; void main(){ if(length(gl_PointCoord-0.5)>0.5) discard; gl_FragColor=vec4(mix(uHue,vec3(0.82,0.88,0.86),vT*0.55)*vA,1.0); }')), 1)
  }

  /** Tide posts along the shore: one per month, as tall as that month is full. Left is earlier. */
  months(m: [string, number][]) { this.monthsData = m.slice(-72); this.buildPosts() }
  private buildPosts() {
    if (this.posts) { this.group.remove(this.posts); this.posts.geometry.dispose(); (this.posts.material as THREE.Material).dispose(); this.posts.dispose(); this.posts = null }
    const m = this.monthsData
    if (!m.length || !this.data.points.length) return
    const top = Math.max(1, ...m.map(x => x[1])), g = new THREE.BoxGeometry(0.014, 1, 0.014).translate(0, 0.5, 0), o = new THREE.Object3D()
    const mesh = new THREE.InstancedMesh(g, this.material(`varying float vY,vA;
void main(){ vY=position.y; vec4 q=modelViewMatrix*instanceMatrix*vec4(position,1.0); gl_Position=projectionMatrix*q; vA=haze(-q.z)*mix(1.0,0.5,uFocus)*uFade; }`,
      'uniform vec3 uHue; varying float vY,vA; void main(){ gl_FragColor=vec4(mix(uHue*0.25,mix(uHue,vec3(1.0),0.4),vY*vY)*vA*0.6,1.0); }'), m.length)
    m.forEach(([, n], i) => {
      const a = ((i + 0.5) / m.length - 0.5) * Math.min(1.9, m.length * 0.05), r = 2.62
      o.position.set(Math.sin(a) * r, GROUND, Math.cos(a) * r); o.rotation.y = a; o.scale.set(1, n ? 0.03 + 0.34 * Math.sqrt(n / top) : 0.012, 1); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix)
    })
    this.posts = this.put(mesh, 2)
  }

  /** Mark memories. Returns how many of them are on the map. */
  mark(ids: Iterable<number>): number {
    let n = 0
    const heat = this.u.uHot.value, hits: number[] = []
    this.hot.fill(0); heat.fill(0)
    for (const id of ids) {
      const i = this.index.get(id)
      if (i === undefined || this.hot[i]) continue
      this.hot[i] = 1; n++; hits.push(i); heat[Math.min(17, Math.max(0, this.data.points[i][5]))] = 1
    }
    if (n) heat[18] = heat[19] = 1
    if (this.stars) this.stars.geometry.attributes.hot.needsUpdate = true
    for (const l of this.links) {
      const h = l.geometry.attributes.hot as THREE.BufferAttribute
      ;(l.userData.edges as [number, number][]).forEach((e, k) => { h.array[k] = this.hot[e[0]] && this.hot[e[1]] ? 1 : 0 }); h.needsUpdate = true
    }
    if (this.runners) {
      const g = this.runners.geometry, a = g.attributes, { row, arm } = this.runners.userData as { row: Float32Array; arm: Float32Array }, some = hits.slice(0, MAXHITS)
      some.forEach((i, h) => { for (let t = 0; t < TRAIL; t++) {
        const k = h * TRAIL + t
        ;(a.p4.array as Float32Array).set(this.p4.subarray(i * 4, i * 4 + 4), k * 4); (a.isle.array as Float32Array).set(this.isle.subarray(i * 3, i * 3 + 3), k * 3)
        a.row.array[k] = row[i]; a.arm.array[k] = arm[i]; a.lag.array[k] = t
      } })
      for (const k of ['p4', 'isle', 'row', 'arm', 'lag']) a[k].needsUpdate = true
      g.setDrawRange(0, some.length * TRAIL)
    }
    return n
  }

  /** The same maths as star() in GLSL, for picking. */
  at(i: number, out: THREE.Vector3) {
    const p = this.p4, o = i * 4, a = this.u.uW.value
    let x = p[o], y = p[o + 1], z = p[o + 2], w = p[o + 3], t: number
    t = Math.cos(a.x) * x - Math.sin(a.x) * w; w = Math.sin(a.x) * x + Math.cos(a.x) * w; x = t
    t = Math.cos(a.y) * y - Math.sin(a.y) * w; w = Math.sin(a.y) * y + Math.cos(a.y) * w; y = t
    t = Math.cos(a.z) * z - Math.sin(a.z) * w; w = Math.sin(a.z) * z + Math.cos(a.z) * w; z = t
    const s = DEPTH / Math.max(DEPTH - w, 1), q = this.isle
    return out.set(q[i * 3] + x * s, q[i * 3 + 1] + y * s * FLAT, q[i * 3 + 2] + z * s)
  }
  where(id: number) { return this.index.get(id) }

  clear() {
    for (const o of [...this.group.children] as THREE.Mesh[]) { this.group.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose(); if (o === (this.posts as unknown)) this.posts!.dispose() }
    this.stars = this.runners = this.posts = null; this.links = []
  }
}

/** Evenly spaced samples along a polyline, so that light moves at a steady speed. */
function resample(p: XZ[]): Float32Array {
  const d = [0]
  for (let i = 1; i < p.length; i++) d.push(d[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]))
  const out = new Float32Array(LEN * 2), all = d[d.length - 1]
  for (let i = 0, k = 1; i < LEN; i++) {
    const at = all * i / (LEN - 1)
    while (k < p.length - 1 && d[k] < at) k++
    const f = Math.min(1, Math.max(0, (at - d[k - 1]) / (d[k] - d[k - 1] || 1)))
    out[i * 2] = p[k - 1][0] + (p[k][0] - p[k - 1][0]) * f; out[i * 2 + 1] = p[k - 1][1] + (p[k][1] - p[k - 1][1]) * f
  }
  return out
}
