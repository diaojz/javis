import * as THREE from 'three'
import type { Atlas } from './api'
import { f, FLAT, GROUND, HEART } from './glsl'
import { SHADE, SKY } from './light'
import { clamp, hash } from './spring'
import { aura } from './spirit'
import type { Thin } from './spirit'
import { bezier, cords, dome, FOOT, fork, kin, melt, pads, rim, route, tone } from './wood'
import type { Body, Cord, Pad, Twig } from './wood'

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
export const MAXHITS = 60
const TRAIL = 26, STOPS = 64
/** What the tree lends to its parts. */
export interface Host {
  u: Record<string, THREE.IUniform>
  material(vs: string, fs: string, extra?: Partial<THREE.ShaderMaterialParameters>): THREE.ShaderMaterial
  put<T extends THREE.Object3D>(o: T, order: number): T
  strips(seg: number, n: number): THREE.InstancedBufferGeometry
}
export interface Seats { p4: Float32Array; isle: Float32Array; limb: Float32Array; seeds: Float32Array; tint: Float32Array; hot: Float32Array; arm: Uint8Array }

/** The same numbers give the same wood, so changing shape and coming back costs nothing. */
const cache = new Map<string, { cs: Cord[]; body: Body }>()
function timber(at: Pad[], shares: number[], arms: number) {
  const key = JSON.stringify([at, arms]), old = cache.get(key)
  if (old) return old
  const cs = cords(at, shares, arms), made = { cs, body: melt(cs) }
  if (cache.size > 3) cache.delete(cache.keys().next().value!)
  cache.set(key, made)
  return made
}
/** Topics in the order they stand around the trunk, and where each cloud hangs. */
export function stand(a: Atlas) {
  const cs = a.clusters, K = cs.length || 6, total = cs.reduce((n, c) => n + c.count, 0) || 1, share = Array.from({ length: K }, (_, i) => cs[i] ? cs[i].count / total : 1 / 6)
  const order = share.map((_, i) => ({ i, a: cs[i] ? Math.atan2(cs[i].center[0], cs[i].center[2]) : i })).sort((x, y) => x.a - y.a).map(o => o.i), at: Pad[] = []
  pads(order.map(i => share[i])).forEach((p, k) => { at[order[k]] = p })
  return { order, share, at }
}

/** Light on anything that grows here: the lamp in the trunk, the last of the evening from behind, the sky. */
const LIGHT = /* glsl */`${SHADE}
const vec3 MOON=vec3(0.36,0.58,1.0)*1.05;
uniform vec3 uHue,uHue2,uCoral,uDeep,uLamp; uniform float uTime,uFocus,uQuery,uGlow,uGrow,uFade,uSpin,uOpen,uPulse;
const vec3 EVE=normalize(vec3(-0.42,0.42,-0.80)), SKYC=vec3(0.10,0.26,0.62), DAWN=vec3(0.30,0.50,1.0);
/** The crown shines on everything under and inside it. */
vec3 crown(vec3 p, vec3 N){ vec3 d=vec3(0.0,1.05,0.0)-p; float l=length(d); return mix(vec3(0.05,0.55,0.95),vec3(0.22,0.22,1.0),smoothstep(-0.4,-1.5,p.y))*(0.35+0.65*max(0.0,dot(N,d/l)))*1.5/(0.55+l*l); }
float h1(vec3 p){ p=fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float n3(vec3 x){ vec3 i=floor(x), w=fract(x); w=w*w*(3.0-2.0*w); return mix(mix(mix(h1(i),h1(i+vec3(1,0,0)),w.x),mix(h1(i+vec3(0,1,0)),h1(i+vec3(1,1,0)),w.x),w.y),mix(mix(h1(i+vec3(0,0,1)),h1(i+vec3(1,0,1)),w.x),mix(h1(i+vec3(0,1,1)),h1(i+vec3(1,1,1)),w.x),w.y),w.z); }
float dim(){ return mix(1.0,0.60,uFocus); }`
const SOLID: Partial<THREE.ShaderMaterialParameters> = { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.DoubleSide }

/** A thin leaf: lit from the front, glowing when lit from behind, a little waxy. */
const LEAF = /* glsl */`
vec3 leaf(vec3 col, vec3 N, vec3 V, float open, float sun, vec3 L, float d, float gloss){ float nl=dot(N,KEY), nv=dot(N,V), through=max(0.0,-nl); col*=0.62; vec3 T=col*col*2.6+col*0.20;
    vec3 c=col*(SKYC*(0.10+1.15*open*open*(0.6+0.4*N.y))+MOON*max(0.0,nl)*sun)+T*MOON*through*sun*0.80*(0.7+0.6*max(0.0,dot(-V,KEY)))+T*DAWN*0.30*open*max(0.0,-dot(N,EVE));
    c+=MOON*pow(max(0.0,dot(N,normalize(KEY+V))),34.0)*0.11*sun*gloss*step(0.0,nl)+SKYC*pow(1.0-abs(nv),4.0)*0.10*open;
    vec3 l=L/d; float w=dot(N,l); return c+uLamp*uGlow*dim()*(col*max(0.0,w)+T*max(0.0,-w)*0.8+col*0.15)*1.1/(0.35+d*d); }`
/** A ginkgo leaf: a fan with a notch. Points are leaf coordinates: x sideways -1..1, y from the foot 0 to the edge 1, z curl. */
function fan(cols: number[], rows: number[]) {
  const v: number[] = [], uv: number[] = [], ix: number[] = [], W = cols.length
  for (const r of rows) for (const c of cols) {
    const open = 0.30 + 0.86 * Math.sqrt(r), a = c * open, edge = 1 - 0.30 * Math.exp(-((c / 0.085) ** 2)) + 0.025 * Math.sin(c * 11) - 0.10 * Math.abs(c) ** 5, l = r * (r > 0.99 ? edge : 1 - (1 - edge) * r * r)
    v.push(Math.sin(a) * l * 0.92, Math.cos(a) * l, 0.20 * Math.sin(a) ** 2 * r - 0.10 * r * r + 0.03 * Math.sin(c * 9) * r); uv.push(c, r)
  }
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < W - 1; i++) { const k = j * W + i; ix.push(k, k + 1, k + W, k + 1, k + W + 1, k + W) }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix)
  return g
}
const FINE = [-1, -0.8, -0.55, -0.32, -0.15, -0.055, 0, 0.055, 0.15, 0.32, 0.55, 0.8, 1], PLAIN = [-1, -0.5, -0.09, 0, 0.09, 0.5, 1], ROUGH = [-1, -0.45, 0, 0.45, 1]
/** Sets a leaf on its stalk: \`along\` is where it points, \`face\` where its upper side looks. */
const POSE = /* glsl */`
mat3 pose(vec3 along, vec3 face){ vec3 z=normalize(face), y=normalize(along-z*dot(along,z)+vec3(1e-4,2e-4,0.0)); return mat3(cross(y,z),y,z); }`

/** An old tree on a wet shore. Every topic is a limb with one cloud of leaves, every memory is a leaf on its own twig,
 *  every kind of memory is a root, every year is a ring on the water. The lamp inside the trunk is JARVIS.
 *  Small dark leaves and those that fall are decoration: never pickable. */
export class Ginkgo {
  /** Decoration that thins out when the machine is busy. */
  /** The same shapes once more, only as deep as they are, for the shadows. */
  readonly casts = new THREE.Scene()
  private cast(of: THREE.Mesh) {
    const m = of.material as THREE.ShaderMaterial, c = new THREE.Mesh(of.geometry, new THREE.ShaderMaterial({ uniforms: this.h.u, defines: { CAST: 1 }, side: THREE.DoubleSide, colorWrite: false, vertexShader: '#define cameraPosition uSeer\nuniform vec3 uSeer;\n' + m.vertexShader, fragmentShader: 'varying float vLive; void main(){ if(vLive<0.04) discard; gl_FragColor=vec4(1.0); }' }))
    c.frustumCulled = false; this.casts.add(c)
  }
  readonly spare: Thin[] = []
  private cs: Cord[]; private body: Body
  private twigs: Twig[] = []
  private owner: Int32Array
  private heat!: THREE.BufferAttribute; private warm!: THREE.InstancedBufferAttribute
  private runners: THREE.Points; private stops = new Float32Array(MAXHITS * STOPS * 4); private routes: THREE.DataTexture
  private leafAt: (i: number) => THREE.Vector3

  constructor(private h: Host, private a: Atlas, private at: Pad[], share: number[], private s: Seats) {
    const n = a.points.length, old = n - (a.late ?? 0), arms = Math.max(1, Math.min(7, a.kinds?.length ?? 1))
    ;({ cs: this.cs, body: this.body } = timber(at, share, arms))
    this.leafAt = i => { const p = s.p4, k = 3.2 / Math.max(3.2 - p[i * 4 + 3], 1); return V(s.isle[i * 3] + p[i * 4] * k, s.isle[i * 3 + 1] + p[i * 4 + 1] * k * FLAT, s.isle[i * 3 + 2] + p[i * 4 + 2] * k) }
    this.owner = new Int32Array(Math.max(n, at.length * 60)).fill(-1)
    const lists: number[][] = at.map(() => []); a.points.slice(0, old).forEach((p, i) => lists[clamp(p[5], 0, at.length - 1)].push(i))
    at.forEach((h, k) => {
      const c = this.cs.find(c => c.topic === k && c.main)!, end = c.p[c.p.length - 1], dir = end.clone().sub(c.p[c.p.length - 6]).normalize()
      if (n) { fork(lists[k], this.leafAt, end, dir, k, 3, this.twigs, this.owner); return }
      // Nobody has told anything yet: the tree is there, with bare twigs that wait.
      const wait = Array.from({ length: 48 }, (_, i) => { const a = i * 2.39996, l = h.size * Math.sqrt((i + 0.5) / 48) * rim(a, k); return V(h.x + Math.sin(a) * l, h.y + dome(l, h.size), h.z + Math.cos(a) * l) })
      fork(wait.map((_, i) => k * 48 + i), i => wait[i - k * 48], end, dir, k, 3, this.twigs, this.owner)
    })
    // Newcomers hang on the twig of the leaf next to them, so that the wood does not move either.
    for (let i = old; i < n; i++) { const l = lists[clamp(a.points[i][5], 0, at.length - 1)]; if (l.length) this.owner[i] = this.owner[l[kin(this.leafAt(i).toArray(), l.map(j => this.leafAt(j).toArray()))]] }
    for (let i = 0; i < n; i++) { const t = this.twigs[this.owner[i]]; if (t) s.limb.set([t.p[3].x, t.p[3].y, t.p[3].z], i * 3) }
    this.buildWood(); this.buildTwigs(); this.buildSpare(n); this.buildFalling()
    if (n) { this.buildLeaves(); this.buildStalks() }
    this.spare.push(...aura(h, at, this.twigs, this.body))
    this.routes = new THREE.DataTexture(this.stops, STOPS, MAXHITS, THREE.RGBAFormat, THREE.FloatType); this.routes.needsUpdate = true
    h.u.uRoute.value = this.routes
    this.runners = this.buildRunners()
  }

  private buildWood() {
    const b = this.body, g = new THREE.BufferGeometry(), set = (k: string, a: Float32Array, w: number) => { const x = new THREE.BufferAttribute(a, w); g.setAttribute(k, x); return x }
    set('position', b.position, 3); set('normal', b.normal, 3); set('core', b.core, 3); set('info', b.info, 4); this.heat = set('heat', new Float32Array(b.info.length / 4), 1); g.setIndex(new THREE.BufferAttribute(b.index, 1))
    set('grain', b.grain, 4); set('across', b.across, 3)
    this.cast(this.h.put(new THREE.Mesh(g, this.h.material(`${SKY} attribute vec3 core,across; attribute vec4 info,grain; attribute float heat; varying vec3 vP,vN,vO,vE; varying vec4 vI,vG; varying float vHeat,vZ,vWave,vTip,vLive,vSky;
void main(){ float g=info.x<0.2?(0.2-info.x)*1.6:(info.x-0.2)*1.1, live=smoothstep(g,g+0.13,uGrow); vec3 p=bend(mix(core,position,live)); vec4 m=modelViewMatrix*vec4(p,1.0);
  gl_Position=projectionMatrix*m; vLive=live; vP=p; vN=normal; vO=position-core; vE=across; vG=grain; vI=info; vHeat=heat; vZ=haze(-m.z); vWave=wave(p); vTip=(1.0-live)*step(uGrow,0.999);
#ifndef CAST
  vSky=sky(p+normal*0.05);
#endif
}`,
      `${LIGHT} uniform sampler2D uBark,uRelief; varying vec3 vP,vN,vO,vE; varying vec4 vI,vG; varying float vHeat,vZ,vWave,vTip,vLive,vSky;
void main(){ if(vLive<0.04) discard; vec3 V=normalize(cameraPosition-vP), Ng=normalize(vN), T=normalize(vG.xyz), E=normalize(vE-T*dot(vE,T)), F=cross(T,E);
  // Photographed bark, laid along the grain of every cord from two sides.
  float a=abs(dot(Ng,F)), b=abs(dot(Ng,E)); a*=a*a; b*=b*b; float k=a/max(a+b,1e-4), away=vI.w*0.377; const float S=1.15;
  vec2 u1=vec2(dot(vO,E)*S*1.25+away,vG.w*S+away*3.1), u2=vec2(dot(vO,F)*S*1.25+away+0.43,vG.w*S+away*1.7);
  vec3 dif=mix(texture2D(uBark,u2).rgb,texture2D(uBark,u1).rgb,k), n1=texture2D(uRelief,u1).xyz, n2=texture2D(uRelief,u2).xyz; float high=mix(n2.z,n1.z,k), seam=smoothstep(0.10,0.75,vI.y);
  // Where cords melt together neither side fits: there the bark simply runs upwards.
  { float g=abs(Ng.z)/(abs(Ng.x)+abs(Ng.z)+1e-3); g=smoothstep(0.35,0.65,g); vec2 w=vec2(mix(vP.z,vP.x,g)*S*1.3,vP.y*S); dif=mix(dif,texture2D(uBark,w).rgb,seam); high=mix(high,texture2D(uRelief,w).z,seam); }
  n1.xy=n1.xy*2.0-1.0; n2.xy=n2.xy*2.0-1.0; vec3 N=normalize(Ng+2.3*(E*n1.x*k+F*n2.x*(1.0-k)+T*mix(n2.y,n1.y,k))); if(dot(N,V)<0.02) N=normalize(N+V*(0.02-dot(N,V)));
  float up=smoothstep(${f(FOOT)},0.70,vI.x), low=smoothstep(-0.70,-1.50,vP.y), cave=smoothstep(0.12,0.62,high)*mix(1.0,0.22,seam), patch1=n3(vP*3.1+4.0), patch2=n3(vP*13.0);
  vec3 wood=dif*mix(vec3(0.40,0.31,0.23),vec3(0.62,0.54,0.45),patch1); wood=mix(wood,wood*vec3(0.42,0.38,0.36),low*0.45);
  // Moss sits where rain stays: on top of roots and limbs, and in the cracks near the water.
  float moss=smoothstep(0.50,0.78,Ng.y*0.42+patch1*0.42+patch2*0.24+low*0.20-high*0.16); wood=mix(wood,mix(vec3(0.008,0.034,0.034),vec3(0.030,0.120,0.105),patch2*high*1.6),moss*0.85); N=normalize(mix(N,Ng+0.5*vec3(n3(vP*70.0)-0.5,0.3,n3(vP*70.0+9.0)-0.5),moss*0.6));
  vec3 L=vec3(0.0,${f(HEART)},0.0)-vP; float d=length(L), inside=max(0.0,dot(N,L/max(d,1e-3))), nl=max(0.0,dot(N,KEY)), sun=nl>0.0?moonlit(vP+Ng*0.02,0.035,0.012):0.0, eve=max(0.0,dot(N,EVE)*0.75+0.25), open=vSky*vSky;
  vec3 c=wood*(SKYC*(0.10+0.62*open*(0.55+0.45*N.y))*cave+MOON*nl*sun*mix(1.0,cave,0.6)+DAWN*eve*0.22*cave*vSky);
  float wet=low*0.75+0.12, gl=mix(14.0,70.0,wet), nh=max(0.0,dot(N,normalize(KEY+V))); c+=MOON*pow(nh,gl)*nl*sun*mix(0.030,0.26,wet)*(1.0-moss)*cave; c+=SKYC*pow(1.0-max(0.0,dot(N,V)),4.0)*0.22*vSky*cave*(0.3+wet);
  float lamp=uGlow*dim(); c+=wood*crown(vP,N)*cave*dim()*1.05;
  c+=wood*uLamp*lamp*cave*(inside*1.7/(0.16+d*d*6.0)+0.75*max(0.0,-N.y*0.6+0.4)/(0.6+d*d));   // what the lamp reaches directly, and what the water sends back
  // Light in the seams: strong by the heart, then thinner; and slow sap that rises.
  float sap=pow(0.5+0.5*sin(vI.x*30.0-uTime*0.9+vI.w*1.9),6.0);
  float crack=smoothstep(0.55,0.98,seam)*smoothstep(0.40,0.66,n3(vP*vec3(5.0,1.7,5.0)+vec3(0.0,-uTime*0.03,3.0))+0.22*exp(-d*1.6)), run=smoothstep(1.6,0.2,abs(vP.y+0.15));
  c+=(uLamp*crack*(0.20+0.80*high)*(exp(-d*d*5.0)*0.75+run*0.30+0.30*sap*(1.0-up*0.5)+uPulse*0.6*exp(-d))+vec3(0.30,0.85,1.0)*pow(crack,4.0)*high*exp(-d*d*4.0)*1.1)*lamp;
  float rim=pow(1.0-max(0.0,dot(N,V)),2.5); c+=mix(uHue,vec3(1.0),0.4)*vWave*(0.04+rim*0.35+0.30*high*high);
  float front=uQuery*1.02, wash=smoothstep(0.25,0.95,vHeat)*uFocus*smoothstep(vI.x-0.01,vI.x+0.05,front);
  c=c*mix(1.0,0.50,uFocus*(1.0-wash))+uCoral*wash*(0.02+0.42*high*high*high+0.08*rim);
  c+=uLamp*vTip*0.5;
  gl_FragColor=vec4(mix(uDeep*0.5,c,clamp(vZ,0.0,1.0))*mix(0.2,1.0,uFade),1.0); }`, SOLID)), 0))
  }

  private buildTwigs() {
    const ts = this.twigs, n = ts.length, g = this.h.strips(n > 3000 ? 4 : 8, n), set = (k: string, w: number, get: (t: Twig, i: number) => number[]) => { const a = new Float32Array(n * w); ts.forEach((t, i) => a.set(get(t, i), i * w)); const x = new THREE.InstancedBufferAttribute(a, w); g.setAttribute(k, x); return x }
    for (const k of [0, 1, 2, 3]) set('p' + k, 3, t => { const p = t.p[k]; return [p.x, p.y, p.z] })
    set('size', 4, t => [t.r0, t.r1, t.w0, t.w1]); this.warm = set('heat', 1, () => [0])
    this.cast(this.h.put(new THREE.Mesh(g, this.h.material(`${SKY} attribute vec3 p0,p1,p2,p3; attribute vec4 size; attribute float heat; varying vec3 vP,vSide,vView; varying float vX,vW,vHeat,vZ,vWave,vSky,vLive;
vec3 on(float t){ float u=1.0-t; return u*u*u*p0+3.0*u*u*t*p1+3.0*u*t*t*p2+t*t*t*p3; }
void main(){ float w=mix(size.z,size.w,position.x), g=(w-0.2)*1.1, live=smoothstep(g,g+0.10,uGrow); vec3 p=bend(on(position.x)), q=bend(on(position.x+0.03)); vec4 m=modelMatrix*vec4(p,1.0);
  vec3 view=normalize(cameraPosition-m.xyz), side=normalize(cross(normalize(q-p),view)+vec3(1e-5)); float z=length(cameraPosition-m.xyz), r=max(mix(size.x,size.y,position.x),z*0.00052/uPx*2.0);
  m.xyz+=side*position.y*r*live; gl_Position=live<0.01?vec4(2.0,2.0,2.0,1.0):projectionMatrix*viewMatrix*m; vP=p; vSide=side; vView=view; vX=position.y; vW=w; vHeat=heat; vZ=haze(-(viewMatrix*m).z); vWave=wave(p); vLive=live;
#ifndef CAST
  vSky=sky(p);
#endif
}`,
      `${LIGHT} varying vec3 vP,vSide,vView; varying float vX,vW,vHeat,vZ,vWave,vSky,vLive;
void main(){ vec3 N=normalize(vSide*vX+vView*sqrt(max(0.0,1.0-vX*vX))), L=vec3(0.0,${f(HEART)},0.0)-vP; float d=length(L), eve=max(0.0,dot(N,EVE)*0.75+0.25);
  vec3 wood=vec3(0.135,0.098,0.080)*mix(vec3(1.0),uHue+0.35,0.22);
  vec3 c=wood*(SKYC*(0.08+0.5*vSky*vSky*(N.y*0.5+0.5))+DAWN*eve*0.2*vSky+MOON*max(0.0,dot(N,KEY))*moonlit(vP,0.03,0.03)+uLamp*uGlow*dim()*1.2*max(0.0,dot(N,L/d)*0.6+0.4)/(0.6+d*d)+crown(vP,N)*dim());
  c+=mix(uHue,vec3(1.0),0.4)*vWave*0.35; float wash=vHeat*uFocus*smoothstep(vW-0.01,vW+0.04,uQuery*1.02);
  c=c*mix(1.0,0.55,uFocus*(1.0-wash))+uCoral*wash*0.62; gl_FragColor=vec4(mix(uDeep*0.5,c,clamp(vZ,0.0,1.0))*mix(0.2,1.0,uFade),1.0); }`, SOLID)), 0))
  }

  /** The leaves nobody has written on: they make the clouds full. */
  private buildSpare(n: number) {
    const ts = this.twigs, area = this.at.map(h => h.size ** 2), all = area.reduce((a, b) => a + b, 0), N = Math.round(clamp(all * 13000, 9000, 28000) * clamp(1500 / Math.max(1, n), 0.25, 1))
    const at = new Float32Array(N * 4), dir = new Float32Array(N * 4), tint = new Float32Array(N * 3), by: Twig[][] = this.at.map((_, k) => ts.filter(t => t.topic === k)), c = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 }
    this.h.u.uHue.value.getHSL(hsl)
    const boughs = this.at.map((_, k) => this.cs.filter(o => o.topic === k).flatMap(o => o.p.filter(p => p.y > 0.62 && Math.hypot(p.x, p.z) > 0.42)))
    let k = 0, left = 0
    for (let i = 0; i < N; i++) {
      // Shuffled over the clouds, so that every share of them still covers the whole tree.
      let x = hash(i + 0.17) * all; for (k = 0; k < area.length - 1 && x > area[k]; k++) x -= area[k]
      const h = this.at[k], list = by[k], t = list[Math.floor(hash(i + 0.31) * list.length)]
      if (!t) { left++; continue }
      // One in four sits on the limbs instead, so that the clouds grow together into one crown.
      const limb = i % 4 === 0 ? boughs[k] : [], on = limb[Math.floor(hash(i + 0.37) * limb.length)]
      const base = on ? on.clone() : bezier(t.p, 0.25 + 0.75 * hash(i + 0.43)), a = hash(i + 0.57) * 6.2832, out = V(base.x - h.x, 0, base.z - h.z).multiplyScalar(0.9 / h.size), reach = on ? 0.05 + 0.20 * hash(i + 0.71) ** 1.5 : (0.03 + 0.12 * hash(i + 0.71)) * (0.6 + h.size)
      const d = V(Math.sin(a), (hash(i + 0.83) - (on ? 0.12 : 0.40)) * 1.5, Math.cos(a)).addScaledVector(out, on ? 0 : 0.9).normalize(), p = base.addScaledVector(d, reach)
      at.set([p.x, p.y, p.z, 0.012 + 0.015 * hash(i + 0.91)], (i - left) * 4); dir.set([d.x, d.y, d.z, hash(i + 0.97)], (i - left) * 4)
      const under = clamp((p.y - h.y) / (0.3 * h.size) + 0.5)
      c.setHSL(((tone(hsl.h * 360, this.at.length, k) + (hash(i + 0.13) - 0.5) * 14) / 360 + 1) % 1, 0.80 + 0.14 * hash(i + 0.23), 0.15 + 0.05 * under + 0.12 * hash(i + 0.29)); tint.set([c.r, c.g, c.b], (i - left) * 3)
    }
    const g = fan(PLAIN, [0, 1]), M = N - left
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('dir', new THREE.InstancedBufferAttribute(dir, 4)); g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3)); g.instanceCount = M
    this.cast(this.h.put(new THREE.Mesh(g, this.h.material(`${SKY}${POSE} attribute vec4 at,dir; attribute vec3 tint; varying vec3 vC,vN,vP; varying vec2 vL; varying float vZ,vWave,vTop,vSky,vLive;
void main(){ vTop=dir.w; float s=dir.w, live=smoothstep(0.74+0.16*s,0.98+0.10*s,uGrow); vec3 o=bend(at.xyz), face=vec3(sin(s*39.0)*0.55+0.05*sin(uTime*(0.9+s)+s*50.0),0.9,cos(s*57.0)*0.55+0.06*sin(uTime*(0.7+s)+s*80.0));
  mat3 M=pose(dir.xyz+vec3(0.0,-0.25,0.0),face); vec3 p=o+M*(position*vec3(1.0,1.0,1.3))*at.w*2.0*live; vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=live<0.01?vec4(2.0,2.0,2.0,1.0):projectionMatrix*m; vC=tint; vN=M*normalize(vec3(-position.x*0.5,0.15,1.0)); vP=p; vL=uv; vZ=haze(-m.z); vWave=wave(p); vLive=live;
#ifndef CAST
  vSky=sky(p);
#endif
}`,
      `${LIGHT}${LEAF} varying vec3 vC,vN,vP; varying vec2 vL; varying float vZ,vWave,vTop,vSky;
void main(){ vec3 N=normalize(vN), V=normalize(cameraPosition-vP), L=vec3(0.0,${f(HEART)},0.0)-vP; if(dot(N,V)<0.0) N=-N;
  vec3 col=vC*(0.72+0.40*vL.y)*mix(0.78,1.12,vTop); float own=smoothstep(0.35,1.0,vTop)*(0.75+0.25*sin(uTime*0.6+vTop*90.0+vP.x*2.0));
  vec3 c=leaf(col,N,V,vSky,moonlit(vP,0.05,0.035),L,length(L),0.7); c+=col*(0.10+0.62*own*own)*(0.45+0.55*vL.y)+mix(uHue,vec3(1.0),0.3)*vWave*0.30; c*=mix(1.0,0.22,uFocus);
  gl_FragColor=vec4(mix(uDeep*0.5,c,clamp(vZ,0.0,1.0))*mix(0.2,1.0,uFade),1.0); }`, SOLID)), 0))
    this.spare.push({ geo: g, all: M })
  }

  /** The memories themselves. */
  private buildLeaves() {
    const { p4, isle, limb, tint, hot, seeds } = this.s, n = seeds.length, g = fan(n > 6000 ? ROUGH : n > 2500 ? PLAIN : FINE, n > 6000 ? [0, 0.6, 1] : [0, 0.3, 0.65, 1]), glow = new THREE.BufferGeometry()
    for (const [k, a, w] of [['p4', p4, 4], ['isle', isle, 3], ['limb', limb, 3], ['tint', tint, 3], ['hot', hot, 1], ['seed', seeds, 1]] as const) { g.setAttribute(k, new THREE.InstancedBufferAttribute(a, w)); glow.setAttribute(k, new THREE.BufferAttribute(a, w)) }
    g.instanceCount = n
    const state = 'attribute vec4 p4; attribute vec3 isle,limb,tint; attribute float hot,seed; uniform float uSize,uPick,uPickA,uCrowd,uMany;'
    this.cast(this.h.put(new THREE.Mesh(g, this.h.material(`${SKY}${POSE} ${state} varying vec3 vC,vN,vP; varying vec2 vL; varying float vA,vHot,vMe,vWave,vPx,vSeed,vSky,vLive;
void main(){ float me=float(gl_InstanceID==int(uPick))*uPickA, h=hot*uArrive*uFocus, live=smoothstep(0.84+0.06*seed,1.02+0.10*seed,uGrow); live*=1.0+0.35*sin(3.1416*live); vec3 o=star(p4,isle), from=bend(limb), view=normalize(cameraPosition-o);
  vec3 along=normalize(o-from+vec3(1e-4))+vec3(0.0,0.42,0.0); along-=view*dot(along,view)*0.55;
  vec3 face=vec3(0.7*sin(seed*47.0)+0.07*sin(uTime*(0.6+seed*0.5)+seed*50.0),0.85,0.7*cos(seed*91.0)+0.08*sin(uTime*(0.5+seed*0.4)+seed*70.0)); mat3 M=pose(along,normalize(mix(normalize(face),view,0.56+0.30*me)));
  float size=uSize*(0.060+0.022*seed)*mix(1.0,mix(1.0,1.45,uCrowd),h)*(1.0+0.45*me)*(1.0+0.12*wave(o)+0.05*uPulse*sin(uTime*5.0+seed*6.0))*live*smoothstep(0.0,0.5,uFade)*mix(1.0,0.8,uApart);
  vec3 p=o+M*(position-vec3(0.0,0.56,0.0))*size; vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m;
  // Drawn as if a little nearer, so that what decorates never lies on what means something.
#ifndef CAST
  vSky=sky(p); vec4 z=projectionMatrix*(m+vec4(0.0,0.0,0.07+0.22*max(h,me),0.0)); gl_Position.z=z.z/z.w*gl_Position.w;
#endif
  vLive=live; if(live<0.01) gl_Position=vec4(2.0,2.0,2.0,1.0);
  vC=tint; vHot=h; vMe=me; vWave=wave(o); vL=uv; vSeed=seed; vN=M*normalize(vec3(-position.x*0.6,0.1,1.0)); vP=p; vPx=size*uScale*32.0/max(-m.z,0.1); vA=haze(-m.z)*(1.0-0.30*uPickA*(1.0-me)); }`,
      `${LIGHT}${LEAF} uniform float uMany,uCrowd; varying vec3 vC,vN,vP; varying vec2 vL; varying float vA,vHot,vMe,vWave,vPx,vSeed,vSky;
void main(){ vec3 N=normalize(vN), V=normalize(cameraPosition-vP); if(dot(N,V)<0.0) N=-N; float r=vL.y, x=vL.x;
  // Veins leave the foot together and fork on their way out, as in the real leaf.
  float n1=x*7.0, n2=x*14.0, w1=fwidth(n1), w2=fwidth(n2), v1=smoothstep(0.10+w1,0.02,abs(fract(n1)-0.5)), v2=smoothstep(0.13+w2,0.03,abs(fract(n2+0.5)-0.5))*smoothstep(0.35,0.6,r), fine=smoothstep(14.0,42.0,vPx);
  float vein=max(v1,v2*0.8)*fine*smoothstep(0.0,0.2,r), age=smoothstep(0.55,1.0,r+(n3(vec3(x*3.0,r*3.0,vSeed*90.0))-0.5)*0.7)*smoothstep(0.35,0.9,fract(vSeed*13.7));
  // Every leaf differs a little; some turn at the edge first.
  vec3 col=vC*(0.80+0.35*fract(vSeed*7.3))*(0.74+0.34*r); col=mix(col,col.brg*0.6+col*0.4,age*0.35); col*=1.0+0.30*vein; col=mix(col,uCoral,vHot);
  vec3 L=vec3(0.0,${f(HEART)},0.0)-vP, c=leaf(col,N,V,mix(vSky,1.0,vHot),mix(moonlit(vP,0.05,0.035),1.0,vHot),L,length(L),1.0);
  c+=col*(0.34+0.10*sin(uTime*0.7+vSeed*50.0))*(0.35+0.65*r)+mix(col,vec3(0.8,0.95,1.0),0.55)*vein*0.42*(0.4+dot(vC,vec3(0.5)))+col*0.35*smoothstep(0.88,1.0,r);
  c=mix(c,c*0.10+uDeep*0.35,uFocus*(1.0-vHot)*(1.0-vMe)); c*=mix(1.0,mix(0.56,0.95,uCrowd),vHot); c+=uCoral*vHot*(0.10+0.22*uCrowd)+mix(col,vec3(1.0),0.5)*(vMe*0.55+vWave*0.45);
  gl_FragColor=vec4(mix(uDeep*0.5,c,clamp(vA,0.0,1.15)),1.0); }`, SOLID)), 0))
    this.h.put(new THREE.Points(glow, this.h.material(`${state} varying vec3 vC; varying float vA;
void main(){ float me=float(gl_VertexID==int(uPick))*uPickA, h=hot*uArrive*uFocus; vec3 p=star(p4,isle); vec4 m=modelViewMatrix*vec4(p,1.0); m.z+=0.05; gl_Position=projectionMatrix*m; float z=max(-m.z,0.1);
  gl_PointSize=clamp(uScale*uSize*(6.2+4.0*max(h*uCrowd,me)+3.0*wave(p))/z,2.0,220.0); vC=mix(tint,uCoral,h);
  vA=(0.016*uMany*mix(1.0,0.10,uFocus*(1.0-h))+h*0.17*uCrowd+me*0.20+0.20*wave(p)*uMany)*haze(z)*uFade*smoothstep(0.92,1.1,uGrow); }`,
      'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; gl_FragColor=vec4(vC*vA*(exp(-d*d*5.0)-0.0067),1.0); }')), 5)
  }
  private buildStalks() {
    const { p4, isle, limb, tint, hot, seeds } = this.s, n = seeds.length, g = this.h.strips(5, n)
    for (const [k, a, w] of [['p4', p4, 4], ['isle', isle, 3], ['limb', limb, 3], ['tint', tint, 3], ['hot', hot, 1]] as const) g.setAttribute(k, new THREE.InstancedBufferAttribute(a, w))
    this.h.put(new THREE.Mesh(g, this.h.material(`uniform float uPick,uPickA,uMany; attribute vec4 p4; attribute vec3 isle,limb,tint; attribute float hot; varying vec3 vC; varying float vS,vT,vMe;
void main(){ float me=float(gl_InstanceID==int(uPick))*uPickA, h=hot*uArrive*uFocus, live=smoothstep(0.80,0.98,uGrow); vec3 a=bend(limb), b=star(p4,isle), c=mix(a,b,0.5)+vec3(0.0,-0.10*distance(a,b),0.0);
  float t=position.x*live, u=t+0.03; vec3 p=mix(mix(a,c,t),mix(c,b,t),t), q=mix(mix(a,c,u),mix(c,b,u),u); gl_Position=ribbon(p,q,position.y,mix(1.0,1.8,max(h,me)));
  vS=position.y; vT=position.x; vMe=me; vC=mix(tint,uCoral,h)*mix(0.30,1.0,max(h,me))*mix(1.0,0.2,uFocus*(1.0-h))*haze(gl_Position.w)*uFade*mix(0.4,1.0,uMany); }`,
      'uniform float uTime; varying vec3 vC; varying float vS,vT,vMe; void main(){ gl_FragColor=vec4(vC*(1.0+2.0*vMe*pow(fract(vT-uTime*0.8),6.0))*smoothstep(1.0,0.3,abs(vS)),1.0); }', { side: THREE.DoubleSide })), 3)
  }

  /** A few leaves let go. Some more lie on the water. */
  private buildFalling() {
    const N = 210, F = 34, at = new Float32Array(N * 4), kind = new Float32Array(N * 2), tint = new Float32Array(N * 3), c = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 }, g = fan(PLAIN, [0, 0.55, 1])
    this.h.u.uHue.value.getHSL(hsl)
    for (let i = 0; i < N; i++) {
      const fall = i < F, k = Math.floor(hash(i + 0.4) * this.at.length), h = this.at[k], a = hash(i + 0.1) * 6.2832, l = Math.sqrt(hash(i + 0.2))
      if (fall) at.set([h.x + Math.sin(a) * l * h.size, h.y - 0.05, h.z + Math.cos(a) * l * h.size, 0.075], i * 4)
      else { const r = 0.55 + 2.7 * l; at.set([h.x * 0.35 + Math.sin(a) * r, GROUND - 0.022, h.z * 0.35 + Math.cos(a) * r, 0.055 + 0.03 * hash(i + 0.6)], i * 4) }
      kind.set([fall ? 1 : 0, hash(i + 0.8)], i * 2); c.setHSL((tone(hsl.h * 360, this.at.length, k) / 360 + 1) % 1, 0.62, 0.36); tint.set([c.r, c.g, c.b], i * 3)
    }
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('kind', new THREE.InstancedBufferAttribute(kind, 2)); g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3)); g.instanceCount = N
    this.h.put(new THREE.Mesh(g, this.h.material(`${POSE} attribute vec4 at; attribute vec2 kind; attribute vec3 tint; varying vec3 vC,vP; varying vec2 vL; varying float vZ,vS,vF;
void main(){ float s=kind.y, k=fract(s*7.7+uTime*0.020*(0.7+0.6*s)), drop=at.y-(${f(GROUND - 0.02)}); vec3 o=at.xyz, along, face; float size=at.w*smoothstep(0.95,1.12,uGrow);
  if(kind.x>0.5){ float t=k*1.12, w=t*9.0+s*40.0; o.y-=min(t,1.0)*drop; o.xz+=vec2(sin(w)*0.16+t*0.35,cos(w*0.8)*0.13)*min(1.0,t*4.0); float down=step(1.0,t); along=mix(vec3(cos(w),-0.5,sin(w)),vec3(cos(s*9.0),0.0,sin(s*9.0)),down); face=mix(vec3(sin(w)*0.9,0.7,cos(w*0.8)*0.8),vec3(0.0,1.0,0.0),down); size*=smoothstep(0.0,0.05,k)*smoothstep(1.0,0.94,k); }
  else { o.y+=0.004*sin(uTime*0.7+s*30.0); along=vec3(sin(s*90.0),0.0,cos(s*90.0)); face=vec3(0.05*sin(uTime*0.6+s*20.0),1.0,0.05*cos(uTime*0.5+s*50.0)); }
  mat3 M=pose(along,face); vec3 p=o+M*(position-vec3(0.0,0.5,0.0))*size; vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; vP=p; vL=uv; vZ=haze(-m.z); vC=tint; vS=s; vF=kind.x; }`,
      `${LIGHT} varying vec3 vC,vP; varying vec2 vL; varying float vZ,vS,vF; void main(){ float d=length(vec3(0.0,${f(HEART)},0.0)-vP); vec3 base=vC*(0.7+0.6*vS)+0.02;
  vec3 c=base*(SKYC*0.45+MOON*0.22*moonlit(vP,0.05,0.03)+uLamp*uGlow*dim()*0.9/(0.5+d*d))*(0.6+0.6*vL.y); gl_FragColor=vec4(mix(uDeep*0.5,c*mix(1.0,0.6,uFocus),clamp(vZ,0.0,1.0))*uFade,1.0); }`, SOLID)), 0)
  }

  private buildRunners() {
    const m = MAXHITS * TRAIL, g = new THREE.BufferGeometry(), id = new Float32Array(m * 2)
    for (let i = 0; i < m; i++) id.set([Math.floor(i / TRAIL), i % TRAIL], i * 2)
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m * 3), 3)); g.setAttribute('id', new THREE.BufferAttribute(id, 2)); g.setDrawRange(0, 0)
    return this.h.put(new THREE.Points(g, this.h.material(`uniform highp sampler2D uRoute; attribute vec2 id; varying float vA;
void main(){ float s=uQuery*1.02-id.y*0.0075-fract(id.x*0.37)*0.03, x=clamp(s,0.0,1.0)*${f(STOPS - 1)}; int i=min(int(x),${STOPS - 2}), r=int(id.x);
  vec3 p=bend(mix(texelFetch(uRoute,ivec2(i,r),0).xyz,texelFetch(uRoute,ivec2(i+1,r),0).xyz,x-float(i))); vec4 m=modelViewMatrix*vec4(p,1.0); m.z+=0.09; gl_Position=projectionMatrix*m; float k=1.0-id.y/${f(TRAIL)};
  gl_PointSize=clamp(uScale*(0.35+1.2*k)/max(-m.z,0.1),2.0,44.0); vA=k*k*step(0.0,s)*step(s,1.0)*uFade; }`,
      'uniform vec3 uCoral; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0, c=smoothstep(0.5,0.0,d); gl_FragColor=vec4(mix(uCoral,vec3(1.0),c*0.6)*(c+0.3*smoothstep(1.0,0.0,d))*vA,1.0); }')), 6)
  }

  /** Light every way that leads to these memories: root, trunk, limb, twigs. */
  mark(hits: number[]) {
    const { points } = this.a, info = this.body.info, heat = this.heat.array as Float32Array, warm = this.warm.array as Float32Array, topics = new Set<number>(), arms = new Set<number>()
    for (const i of hits) { topics.add(points[i][5]); arms.add(this.s.arm[i]) }
    const roots = new Set([...arms].map(a => this.cs.findIndex(c => c.arm === a))), limbs = this.cs.map(c => topics.has(c.topic))
    for (let k = 0; k < heat.length; k++) { const w = info[k * 4], c = info[k * 4 + 3]; heat[k] = w < 0.21 ? +roots.has(c) : +(limbs[c] && this.cs[c].main) }
    // Cords meet along ragged lines of triangles; a few rounds of averaging turn those into a soft edge.
    const ix = this.body.index, sum = new Float32Array(heat.length), n = new Float32Array(heat.length)
    if (hits.length) for (let t = 0; t < 3; t++) { sum.fill(0); n.fill(0); for (let k = 0; k < ix.length; k += 3) { const a = ix[k], b = ix[k + 1], c = ix[k + 2], s = heat[a] + heat[b] + heat[c]; sum[a] += s; sum[b] += s; sum[c] += s; n[a] += 3; n[b] += 3; n[c] += 3 } for (let k = 0; k < heat.length; k++) if (n[k]) heat[k] = sum[k] / n[k] }
    warm.fill(0); for (const i of hits) for (let t = this.owner[i]; t >= 0 && !warm[t]; t = this.twigs[t].up) warm[t] = 1
    this.heat.needsUpdate = this.warm.needsUpdate = true
    const some = hits.slice(0, MAXHITS)
    some.forEach((i, r) => route(this.cs, this.twigs, points[i][5], this.s.arm[i], this.owner[i], this.leafAt(i), STOPS).forEach((p, k) => this.stops.set([p.x, p.y, p.z, 1], (r * STOPS + k) * 4)))
    if (some.length) this.routes.needsUpdate = true
    this.runners.geometry.setDrawRange(0, some.length * TRAIL)
  }
  dispose() { this.routes.dispose(); for (const c of this.casts.children as THREE.Mesh[]) (c.material as THREE.Material).dispose(); this.casts.clear() }
}

/** Rings on the water, one per year, the oldest in the middle, as in wood. Each has twelve pieces, one per month, as bright as that month is full. */
export function rings(h: Host, months: [string, number][]) {
  const first = +months[0][0].slice(0, 4), years = Math.min(14, +months[months.length - 1][0].slice(0, 4) - first + 1), top = Math.max(1, ...months.map(m => m[1])), data = new Uint8Array(12 * years * 4)
  for (const [m, n] of months) { const y = +m.slice(0, 4) - first, k = +m.slice(5, 7) - 1; if (y >= 0 && y < years && k >= 0 && k < 12) data[(y * 12 + k) * 4] = n ? 60 + 195 * Math.sqrt(n / top) : 0 }
  const tex = new THREE.DataTexture(data, 12, years); tex.needsUpdate = true
  const gap = Math.min(0.27, 1.75 / years), R = 1.30 + gap * years + 0.3, m = h.material(`varying vec2 vP; varying float vZ,vW; void main(){ vP=position.xz; vec4 m=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*m; vZ=haze(-m.z); vW=0.0; }`,
    `${LIGHT} uniform sampler2D uYears; uniform vec4 uWave; uniform float uWaveA; varying vec2 vP; varying float vZ,vW;
void main(){ float l=length(vP), a=atan(vP.x,vP.y)/6.28318+0.5, wob=0.012*sin(a*37.7+1.0)+0.010*sin(a*81.7+uTime*0.3), x=(l+wob-1.30)/${f(gap)}, y=floor(x), e=fwidth(l)/${f(gap)}; if(y<0.0||y>=${f(years)}) discard;
  float mo=a*12.0, k=floor(mo), q=abs(fract(mo)-0.5)*2.0, cut=1.0-smoothstep(1.0-0.10/max(l,0.5)-fwidth(mo)*2.0,1.0-0.06/max(l,0.5),q), full=texelFetch(uYears,ivec2(int(k)%12,int(y)),0).r;
  float d=abs(fract(x)-0.5), wide=0.012+0.040*full, line=smoothstep(wide+e*1.3,wide,d)*full*min(1.0,wide*2.4/e), base=smoothstep(e*1.5+0.012,0.004,d)*0.06*min(1.0,0.03/e), soft=exp(-d*d*26.0)*full*0.16, talk=uPulse*pow(0.5+0.5*sin(l*6.0-uTime*5.0),4.0), w=(distance(vec3(vP.x,${f(GROUND)},vP.y),uWave.xyz)-uWave.w)*3.2, wv=uWaveA*exp(-w*w);
  float born=smoothstep(l*0.22+0.10,l*0.22+0.35,uGrow); vec3 c=mix(uLamp,mix(uHue,vec3(1.0),0.25),0.35+0.45*(y+0.5)/${f(years)});
  gl_FragColor=vec4(c*((line*0.085+soft*0.30)*(0.72+0.28*sin(vP.x*7.0+sin(vP.y*9.0+uTime*0.4)*2.0))*cut*(1.0+talk+1.5*wv)+base*0.5)*vZ*born*uFade*mix(1.0,0.45,uFocus),1.0); }`)
  m.uniforms = { ...h.u, uYears: { value: tex } }
  const mesh = h.put(new THREE.Mesh(new THREE.CircleGeometry(R, 72).rotateX(-Math.PI / 2).translate(0, GROUND - 0.03, 0), m), 1)
  mesh.addEventListener('removed', () => tex.dispose())
  return mesh
}
