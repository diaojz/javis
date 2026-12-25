import * as THREE from 'three'
import { f, GROUND } from './glsl'
import type { Host } from './ginkgo'
import { clamp, hash } from './spring'
import { bezier, dome, rim } from './wood'
import type { Body, Pad, Twig } from './wood'

/** Everything around the tree that shines by itself, and the night it stands in. All of it is decoration: nothing here is a memory, nothing can be picked.
 *  Two parts: `aura` belongs to one tree and is rebuilt with it; `vale` is the valley and stays. */
export interface Thin { geo: THREE.BufferGeometry; all: number }
export function thin(list: Thin[], v: number) {
  for (const { geo, all } of list) { const n = Math.round(all * v); if (geo instanceof THREE.InstancedBufferGeometry) geo.instanceCount = n; else geo.setDrawRange(0, n) }
}
const TAU = Math.PI * 2
const gauss = (i: number) => (hash(i) + hash(i + 0.37) + hash(i + 0.71) - 1.5) * 0.9
/** The planet's own table of random numbers, so that noise costs two look-ups. */
const NOISE = /* glsl */`
uniform highp sampler3D uNoise;
float ns(vec3 p){ vec3 i=floor(p), u=p-i; ivec3 k=ivec3(i)&63; u=u*u*(3.0-2.0*u); vec4 a=mix(texelFetch(uNoise,k,0),texelFetch(uNoise,ivec3(k.xy,(k.z+1)&63),0),u.z); vec2 b=mix(a.xz,a.yw,u.x); return mix(b.x,b.y,u.y); }
float fbm(vec3 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*ns(p); p=p.yzx*2.03+7.1; a*=0.5; } return s*1.032; }
float soft(vec3 p){ return ns(p)*0.56+ns(p.yzx*2.03+7.1)*0.29+ns(p.zxy*4.1+3.3)*0.15; }`
const points = (h: Host, n: number, sets: [string, Float32Array, number][], vs: string, fs: string, order: number, extra = {}) => {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  for (const [k, a, w] of sets) g.setAttribute(k, new THREE.BufferAttribute(a, w))
  return h.put(new THREE.Points(g, h.material(vs, fs, extra)), order)
}
const quads = (n: number, sets: [string, Float32Array, number][]) => {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = n
  for (const [k, a, w] of sets) g.setAttribute(k, new THREE.InstancedBufferAttribute(a, w))
  return g
}

/** Not worth a second drawing in the water: only the eye itself sees this layer. */
export const DRY = 1
const dry = <T extends THREE.Object3D>(o: T) => { o.layers.set(DRY); return o }

/** What hangs on, glitters in and shines out of one tree. */
export function aura(h: Host, at: Pad[], twigs: Twig[], body: Body): Thin[] {
  const out: Thin[] = [], area = at.map(p => p.size ** 2), all = area.reduce((a, b) => a + b, 0), pick = (x: number) => { x *= all; let k = 0; for (; k < area.length - 1 && x > area[k]; k++) x -= area[k]; return k }

  // Threads of light under the clouds. They hang in bundles with gaps between them, longest at the outside.
  { const N = 3000, g = h.strips(14, N), a = new Float32Array(N * 4), b = new Float32Array(N * 3)
    for (let i = 0; i < N; i++) {
      const k = pick(hash(i + 0.11)), p = at[k], c = Math.floor(hash(i + 0.23) * 13), ca = (c + hash(c + k * 31)) / 13 * TAU, cl = 0.35 + 0.62 * Math.sqrt(hash(c * 3.7 + k * 17)), s = 0.085 * (0.6 + p.size)
      const x = Math.sin(ca) * cl * p.size * rim(ca, k) + gauss(i + 0.3) * s, z = Math.cos(ca) * cl * p.size * rim(ca, k) + gauss(i + 0.6) * s, l = Math.hypot(x, z), y = p.y + dome(Math.min(l, p.size * 1.1), p.size) - 0.02
      const far = clamp((Math.hypot(p.x + x, p.z + z) - 0.5) / 1.5), len = Math.min(y - GROUND - 0.30, (0.35 + 1.25 * far) * (0.45 + 0.55 * hash(c + k * 7.7)) * (0.55 + 0.45 * hash(i + 0.9)))
      a.set([p.x + x, y, p.z + z, far < 0.06 ? 0 : len], i * 4); b.set([hash(i + 0.77), clamp(hash(c * 1.9 + k * 5.3) * 0.75 + hash(i + 0.5) * 0.25), hash(c + k * 11)], i * 3)
    }
    g.setAttribute('at', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('kind', new THREE.InstancedBufferAttribute(b, 3))
    h.put(new THREE.Mesh(g, h.material(`attribute vec4 at; attribute vec3 kind; varying float vS,vT,vA,vSeed; varying vec3 vC;
vec3 hang(float t, float len){ vec3 p=bend(at.xyz); float s=t*len, w=uTime*0.55+at.x*1.3+at.z*0.9+kind.z*2.0; p.y-=s; p.xz+=vec2(sin(w)+0.45*sin(w*2.3+kind.x*6.0+s*2.0),cos(w*0.83)+0.45*cos(w*1.9+kind.x*9.0+s*2.0))*0.050*s*s+vec2(sin(kind.x*40.0),cos(kind.x*40.0))*0.018*s; return p; }
void main(){ float live=smoothstep(0.86+0.10*kind.x,1.04+0.12*kind.x,uGrow), t=position.x, len=at.w*live; vec3 p=hang(t,len); float z=max(0.1,distance(p,cameraPosition));
  gl_Position=ribbon(p,hang(t+0.03,len),position.y,clamp(8.5/z,0.75,2.6));
  // The curtain parts in front of the trunk, from wherever one looks.
  vec2 e=normalize(cameraPosition.xz+1e-4); float ahead=dot(at.xz,e), side=abs(at.x*e.y-at.z*e.x), veil=mix(0.07,1.0,max(smoothstep(0.15,-0.35,ahead),smoothstep(0.42,1.05,side)));
  vS=position.y; vT=t; vSeed=kind.x; vC=mix(vec3(0.16,0.42,1.0),vec3(0.62,0.24,1.0),kind.y);
  vA=veil*uFade*mix(1.0,0.14,uFocus)*(0.55+0.45*sin(kind.z*50.0+uTime*0.35))*clamp(1.25-(z-uDist)*0.14,0.25,1.2)*(1.0+1.2*wave(p)); if(len<0.02) gl_Position=vec4(2.0,2.0,2.0,1.0); }`,
      `uniform float uTime,uPulse; varying float vS,vT,vA,vSeed; varying vec3 vC;
void main(){ float bead=pow(0.5+0.5*cos(6.2832*(vT*(16.0+9.0*vSeed)+vSeed*7.0)),5.0), run=pow(fract(vT*0.7-uTime*0.10+vSeed*13.0),14.0), end=smoothstep(0.90,1.0,vT);
  float l=0.15*(1.0-0.55*vT)+0.13*bead+run*(0.55+1.3*uPulse)+end*0.55; gl_FragColor=vec4((vC*l+vec3(0.8,0.85,1.0)*(run*0.25+end*0.22))*vA*smoothstep(1.0,0.15,abs(vS))*smoothstep(0.0,0.06,vT),1.0); }`, { side: THREE.DoubleSide })), 4)
    out.push({ geo: g, all: N }) }

  // Glitter: in the clouds, and thinner over the whole vault between them, so that the crown is one.
  { const N = 7000, a = new Float32Array(N * 4), b = new Float32Array(N * 2)
    for (let i = 0; i < N; i++) {
      const s = hash(i + 0.61)
      if (i % 5 < 3 && twigs.length) { const t = twigs[Math.floor(hash(i + 0.13) * twigs.length)], p = bezier(t.p, hash(i + 0.27)), k = 0.055 + 0.06 * hash(i + 0.4); a.set([p.x + gauss(i + 0.1) * k, p.y + gauss(i + 0.2) * k + 0.03, p.z + gauss(i + 0.5) * k, s], i * 4); b.set([t.topic / at.length, 1], i * 2) }
      else { const w = hash(i + 0.33) * TAU, u = hash(i + 0.47) ** 0.75, r = (2.15 + 0.18 * Math.sin(3 * w + 1) + 0.12 * Math.sin(7 * w)) * Math.sqrt(u) * (0.93 + 0.1 * hash(i + 0.7)); a.set([Math.sin(w) * r, 0.62 + 1.32 * Math.sqrt(Math.max(0, 1 - u)) + 0.10 * Math.sin(4 * w + r * 3) + gauss(i + 0.8) * 0.16, Math.cos(w) * r, s], i * 4); b.set([(0.5 + 0.5 * Math.sin(w * 2)), 0.55], i * 2) }
    }
    const p = points(h, N, [['at', a, 4], ['kind', b, 2]], `attribute vec4 at; attribute vec2 kind; varying vec3 vC; varying float vA;
void main(){ float s=at.w; vec3 p=bend(at.xyz); vec4 m=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; float z=max(-m.z,0.1), big=step(0.965,s), tw=0.5+0.5*sin(uTime*(0.6+2.0*fract(s*17.0))+s*300.0);
  gl_PointSize=clamp(uScale*(0.26+0.22*fract(s*7.0)+1.35*big)/z,1.6,60.0); vC=mix(vec3(0.06,0.62,0.95),mix(vec3(0.10,0.28,1.0),vec3(0.46,0.22,1.0),smoothstep(0.55,1.0,kind.x)),smoothstep(0.1,0.6,kind.x)); vC=mix(vC,vec3(0.75,0.92,1.0),big*0.55+0.15*tw);
  vA=(0.20+0.80*tw*tw)*kind.y*mix(0.85,1.0,big)*clamp(1.2-(z-uDist)*0.16,0.25,1.2)*uFade*mix(1.0,0.10,uFocus)*smoothstep(0.80+0.12*fract(s*5.0),1.02+0.10*fract(s*5.0),uGrow)*(1.0+uPulse*0.8+2.0*wave(p)); }`,
      'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; gl_FragColor=vec4(vC*vA*(exp(-d*d*14.0)*1.5+exp(-d*d*4.0)*0.22*(1.0-d)),1.0); }', 4)
    out.push({ geo: p.geometry, all: N }) }

  // Small golden lamps along the wood, as if somebody lived there. They are what makes the tree look enormous.
  { const n = body.info.length / 4, a: number[] = []
    for (let i = 0; i < 14000 && a.length < 2600 * 4; i++) {
      const k = Math.floor(hash(i + 0.19) * n), w = body.info[k * 4], x = body.position[k * 3], y = body.position[k * 3 + 1], z = body.position[k * 3 + 2]
      const crowd = 0.5 + 0.5 * Math.sin(x * 5.1 + y * 2.3) * Math.cos(z * 4.7 - y * 3.1), low = clamp((-0.75 - y) / 0.6)
      if (y < GROUND + 0.01 || hash(i + 0.57) > 0.12 + 0.75 * crowd ** 2 * (w < 0.2 ? 0.5 + 0.5 * low : 0.75)) continue
      a.push(x + body.normal[k * 3] * 0.008, y + body.normal[k * 3 + 1] * 0.008, z + body.normal[k * 3 + 2] * 0.008, hash(i + 0.83))
    }
    const p = points(h, a.length / 4, [['at', new Float32Array(a), 4]], `attribute vec4 at; varying float vA,vS; void main(){ float s=at.w; vec3 p=bend(at.xyz); vec4 m=modelViewMatrix*vec4(p,1.0); m.z+=0.012; gl_Position=projectionMatrix*m; float z=max(-m.z,0.1), big=step(0.93,s);
  gl_PointSize=clamp(uScale*(0.20+0.16*fract(s*9.0)+1.0*big)/z,1.7,48.0); vS=s; vA=(0.65+0.35*sin(uTime*(0.5+1.7*fract(s*23.0))+s*90.0))*mix(0.95,0.75,big)*uFade*mix(1.0,0.18,uFocus)*smoothstep(0.45+0.5*fract(s*3.0),0.60+0.5*fract(s*3.0),uGrow)*clamp(1.25-(z-uDist)*0.2,0.2,1.2); }`,
      'varying float vA,vS; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; gl_FragColor=vec4((vec3(1.0,0.56,0.16)*(exp(-d*d*9.0)+0.16*(1.0-d)*exp(-d*2.5))+vec3(1.0,0.85,0.6)*exp(-d*d*40.0)*0.8)*vA,1.0); }', 4)
    out.push({ geo: p.geometry, all: a.length / 4 }) }

  // Light that fills the inside of the crown. It stands behind the clouds, so that wood and leaves are seen against it.
  { const n = at.length + 1, a = new Float32Array(n * 4), b = new Float32Array(n * 2)
    at.forEach((p, k) => { a.set([p.x * 0.92, p.y + 0.02, p.z * 0.92, p.size * 1.35], k * 4); b.set([k / at.length, 0.8], k * 2) }); a.set([0, 0.98, 0, 1.75], at.length * 4); b.set([0.12, 1.25], at.length * 2)
    h.put(new THREE.Mesh(quads(n, [['at', a, 4], ['kind', b, 2]]), h.material(`attribute vec4 at; attribute vec2 kind; varying vec2 vP; varying vec3 vC; varying float vA; void main(){ vP=position.xy; vec4 m=modelViewMatrix*vec4(bend(at.xyz),1.0); m.z-=at.w*0.45; m.xy+=position.xy*vec2(1.0,0.74)*at.w; gl_Position=projectionMatrix*m;
  vC=mix(vec3(0.04,0.52,0.86),mix(vec3(0.06,0.20,1.0),vec3(0.34,0.14,1.0),smoothstep(0.6,1.0,kind.x)),smoothstep(0.1,0.6,kind.x)); vA=kind.y*uFade*mix(1.0,0.22,uFocus)*smoothstep(0.75,1.1,uGrow)*(0.8+0.35*uGlow*0.6+0.6*uPulse); }`,
      `${NOISE} uniform float uTime; varying vec2 vP; varying vec3 vC; varying float vA; void main(){ float d=length(vP); if(d>1.0) discard; float n=ns(vec3(vP*2.4,uTime*0.05)+vC*9.0); gl_FragColor=vec4(vC*vA*0.21*(exp(-d*d*3.4)-0.033)*(0.35+1.3*n),1.0); }`)), 1) }

  // Shafts of light that fall out of the crown.
  { const n = 11, a = new Float32Array(n * 4), b = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) { const w = (i + 0.5 * hash(i)) / n * TAU, r = 0.75 + 0.95 * hash(i + 0.4); a.set([Math.sin(w) * r, 0.95 + 0.35 * hash(i + 0.2), Math.cos(w) * r, 1.9 + 0.9 * hash(i + 0.7)], i * 4); b.set([hash(i + 0.9), 0.10 + 0.20 * hash(i + 0.6), 0.30 + 0.30 * hash(i + 0.8)], i * 3) }
    dry(h.put(new THREE.Mesh(quads(n, [['at', a, 4], ['kind', b, 3]]), h.material(`attribute vec4 at; attribute vec3 kind; varying vec2 vP; varying float vA,vS; void main(){ vP=vec2(position.x,0.5-0.5*position.y); vS=kind.x; vec3 o=at.xyz*vec3(1.0+vP.y*kind.z,1.0,1.0+vP.y*kind.z); o.y-=vP.y*at.w; vec4 m=modelViewMatrix*vec4(o,1.0); m.x+=position.x*kind.y*(0.6+1.3*vP.y); gl_Position=projectionMatrix*m;
  vA=uFade*mix(1.0,0.15,uFocus)*smoothstep(0.9,1.15,uGrow)*(0.55+0.45*sin(uTime*0.23+kind.x*40.0))*(1.0+uPulse); }`,
      `${NOISE} uniform float uTime; varying vec2 vP; varying float vA,vS; void main(){ float x=max(0.0,1.0-vP.x*vP.x), n=0.45+0.9*ns(vec3(vP.x*2.6+vS*30.0,vP.y*0.8,uTime*0.10+vS*9.0)); gl_FragColor=vec4(mix(vec3(0.10,0.42,1.0),vec3(0.30,0.24,1.0),vS)*x*x*n*smoothstep(0.0,0.16,vP.y)*pow(max(0.0,1.0-vP.y),1.3)*vA*0.17,1.0); }`, { side: THREE.DoubleSide })), 4)) }
  return out
}

/** Directions in the sky, as one sees them from where the eye first arrives. */
const dir = (yaw: number, up: number) => { const a = yaw * Math.PI / 180, b = up * Math.PI / 180; return new THREE.Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)) }
const vec = (v: THREE.Vector3) => `vec3(${v.toArray().map(n => n.toFixed(4)).join(',')})`
const RIVER = new THREE.Vector3().crossVectors(dir(30, 2), dir(2, 24)).normalize()

/** The valley: a river of stars, worlds in the sky, rocks that float over the lagoon and let their water go, clouds beneath them, and what glows on the shore. */
export function vale(h: Host): { parts: THREE.Object3D[]; spare: Thin[]; paint: (gl: THREE.WebGLRenderer) => void } {
  const parts: THREE.Object3D[] = [], spare: Thin[] = [], add = <T extends THREE.Object3D>(o: T) => { parts.push(o); return o }, SEA = GROUND - 0.15
  const over: Partial<THREE.ShaderMaterialParameters> = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide }

  // The river of stars, with dark banks of dust in it. It never changes, so it is painted once, on a map of the whole sky; w holds how clear the view is.
  const map = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false }); map.texture.wrapS = THREE.RepeatWrapping
  const painter = new THREE.Scene(), eye = new THREE.Camera(), brush = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), h.material('varying vec2 vU; void main(){ vU=uv; gl_Position=vec4(position.xy,0.0,1.0); }', `${NOISE} varying vec2 vU; const vec3 RIVER=${vec(RIVER)};
void main(){ float a=(vU.x-0.5)*6.2831853, e=(vU.y-0.5)*3.1415927; vec3 d=vec3(sin(a)*cos(e),sin(e),cos(a)*cos(e)); float w=fbm(d*3.1+4.0), b=dot(d,RIVER)+(w-0.5)*0.20, in_=exp(-b*b*30.0), core=exp(-b*b*150.0), n=fbm(d*7.5+w*2.0), dust=smoothstep(0.44,0.64,fbm(d*5.2+vec3(9.0,3.0,1.0)+n*0.9))*exp(-pow(b*5.5+0.12,2.0));
  gl_FragColor=vec4((vec3(0.030,0.13,0.50)*in_*(0.35+1.5*n*n*1.6)+vec3(0.12,0.25,0.68)*core*smoothstep(0.36,0.72,n)*0.85+vec3(0.18,0.07,0.38)*in_*smoothstep(0.50,0.75,w)*0.45)*(1.0-0.90*dust),1.0-0.65*dust); }`, { blending: THREE.NoBlending }))
  brush.frustumCulled = false; painter.add(brush); h.u.uRiver = { value: map.texture }
  add(h.put(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), h.material('varying vec3 vD; void main(){ vD=transpose(mat3(viewMatrix))*vec3((position.x+projectionMatrix[2][0])/projectionMatrix[0][0],(position.y+projectionMatrix[2][1])/projectionMatrix[1][1],-1.0); gl_Position=vec4(position.xy,1.0,1.0); }',
    `${NOISE} uniform sampler2D uRiver; uniform float uTime,uGrow,uFocus; varying vec3 vD; const vec3 RIVER=${vec(RIVER)};
vec4 rnd(ivec3 k){ return vec4(texelFetch(uNoise,k&63,0).x,texelFetch(uNoise,(k.yzx+17)&63,0).x,texelFetch(uNoise,(k.zxy+37)&63,0).x,texelFetch(uNoise,(k+29)&63,0).x); }
vec3 stars(vec3 d, float n, float few, float px){ vec3 p=d*n, i=floor(p); vec4 r=rnd(ivec3(i)); if(r.w<few) return vec3(0.0); vec3 at=i+0.2+0.6*r.xyz; float size=max(px*n*0.85,0.02), q=length(p-at*dot(p,p)/max(1.0,dot(at,p)))/size, m=pow(fract(r.x*7.7+r.y*3.1),5.0);
  return mix(vec3(0.55,0.72,1.0),vec3(1.0,0.90,0.80),step(0.8,r.z))*(0.10+1.7*m)*exp(-q*q)*(1.0+0.35*sin(uTime*(1.0+3.0*r.y)+r.z*60.0)); }
/** A world: where it stands, how large it looks, from where it is lit. */
void orb(inout vec3 c, vec3 d, vec3 to, float size, vec3 L, float seed, float fine){ float a=dot(d,to); if(a<0.0) return; vec3 x=(d-to*a)/size; float l=length(x); vec3 rim=x/max(l,1e-4); float side=smoothstep(-0.35,0.9,dot(rim,L));
  if(l>1.0){ c+=vec3(0.10,0.34,1.0)*side*(exp(-(l-1.0)*26.0)*0.42+exp(-(l-1.0)*6.0)*0.085); return; }
  float e=fwidth(l)*1.5; vec3 n=x-to*sqrt(1.0-l*l); float t=soft(n*2.3+seed), u=fbm(n*6.5+seed+t*2.5), land=smoothstep(0.46,0.62,t*0.62+u*0.42), day=max(0.0,dot(n,L)), dusk=smoothstep(-0.55,0.55,dot(n,L));
  vec3 s=mix(vec3(0.012,0.040,0.13),vec3(0.24,0.42,0.72),land*(0.35+0.9*u)); s+=vec3(0.45,0.60,0.85)*smoothstep(0.55,0.80,soft(n*vec3(3.0,8.0,3.0)+seed*2.0+t))*0.45;
  vec3 k=s*(day*1.5+dusk*0.10+0.03)+vec3(0.12,0.40,1.0)*(pow(l,9.0)*0.85+pow(l,3.0)*0.10)*side*(0.25+day); k+=vec3(1.0,0.50,0.14)*fine*land*(1.0-dusk)*smoothstep(0.80,0.86,ns(n*90.0+seed))*0.25;
  c=mix(c,k,smoothstep(1.0,1.0-e,l)); }
void main(){ vec3 d=normalize(vD); float up=max(d.y,0.0), px=length(fwidth(d))*0.7; if(d.y<-0.02||uGrow<0.55) discard;
  vec3 c=mix(vec3(0.0050,0.020,0.075),vec3(0.0012,0.0042,0.022),smoothstep(0.0,0.7,up))+vec3(0.012,0.075,0.21)*exp(-up*11.0);
  vec4 river=texture2D(uRiver,vec2(atan(d.x,d.z)/6.2831853+0.5,asin(clamp(d.y,-1.0,1.0))/3.1415927+0.5)); float b=dot(d,RIVER), in_=exp(-b*b*30.0); c+=river.rgb;
  c+=(stars(d,64.0,0.55,px)+stars(d.zxy,150.0,0.62-0.45*in_,px)*0.6+stars(d.yzx,260.0,0.95-0.75*in_,px)*0.32)*river.a*smoothstep(0.0,0.12,up);
  { float k=uTime/11.0, i=floor(k), t=fract(k)*9.0; if(t<1.0){ vec3 a=normalize(vec3(sin(i*2.4)*0.6,0.62,cos(i*2.4))), g=normalize(cross(a,vec3(0.3,1.0,0.2))+vec3(0.0,-0.45,0.0)), o=d-normalize(a+g*t*0.55); float s=dot(o,-g), q=length(o+g*s); c+=vec3(0.65,0.85,1.0)*smoothstep(px*1.6,0.0,q)*smoothstep(0.16,0.0,s)*step(0.0,s)*sin(3.14*t)*1.4; } }
  orb(c,d,${vec(dir(-15, 9.5))},0.200,normalize(vec3(0.72,0.55,0.42)),3.0,1.0); orb(c,d,${vec(dir(-3.5, 12))},0.016,normalize(vec3(0.6,0.4,0.7)),11.0,0.0); orb(c,d,${vec(dir(14, 8.2))},0.036,normalize(vec3(-0.5,0.5,0.75)),21.0,0.0);
  orb(c,d,${vec(dir(148, 17))},0.170,normalize(vec3(-0.6,0.5,0.3)),31.0,1.0); orb(c,d,${vec(dir(100, 24))},0.045,normalize(vec3(0.3,0.6,0.5)),41.0,0.0);
  float on=smoothstep(0.55,1.0,uGrow); gl_FragColor=vec4(c*on*mix(1.0,0.45,uFocus),on*smoothstep(-0.02,0.01,d.y)); }`, { ...over, side: THREE.FrontSide })), -2))
  // Also after the graphics card was lost and came back.
  const paint = (gl: THREE.WebGLRenderer) => { const kept = gl.properties.get(map) as { __webglFramebuffer?: unknown }; if (kept.__webglFramebuffer) return; const old = gl.getRenderTarget(); gl.setRenderTarget(map); gl.render(painter, eye); gl.setRenderTarget(old) }

  // Floating rocks. x y z, width, depth, seed.
  const isles = [[-13.5, 1.5, -15, 2.5, 3.6, 1], [13.8, 2.7, -14.5, 2.2, 3.4, 2], [-24, 4.4, -29, 3.9, 6.0, 3], [23, 1.1, -30, 4.6, 4.4, 4], [4.5, 6.6, -34, 3.0, 4.8, 5], [17, 2.4, 10, 2.8, 4.0, 6], [-17.5, 3.4, 9, 2.6, 4.2, 7], [-3, 2.6, 25, 3.8, 5.0, 8], [-8.5, 0.5, -27, 1.7, 2.0, 9], [9.2, 0.2, -23, 1.5, 1.8, 10]]
  const pos: number[] = [], ix: number[] = [], lamp: number[] = [], fall: number[] = [], A = 72, B = 30
  for (const [X, Y, Z, W, D, S] of isles) {
    const base = pos.length / 3, wob = (a: number, t: number) => 0.20 * Math.sin(a * 2 + S * 3) + 0.13 * Math.sin(a * 3 + S * 7 + t * 2) + 0.09 * Math.sin(a * 7 + S + t * 5) + 0.06 * Math.sin(a * 13 + S * 5 - t * 9)
    const top = (a: number, k: number) => 0.06 * W * (Math.sin(a * 2 + S) * k + 0.6 * Math.sin(k * 7 + a * 3 + S * 2) * (1 - k * k)) + 0.55 * W * Math.max(0, 1 - ((k - 0.35) / 0.4) ** 2) * Math.max(0, Math.sin(a + S * 2)) ** 3
    for (let j = 0; j <= B; j++) for (let i = 0; i < A; i++) {
      const a = i / A * TAU, v = j / B, k = Math.min(1, v / 0.3), t = Math.max(0, (v - 0.3) / 0.7), crag = 0.14 * Math.abs(Math.sin(a * 5 + S * 2 + Math.sin(t * 6 + S) * 0.8)) + 0.10 * hash(i * 1.7 + j * 91 + S * 777), step = 0.07 * Math.sin(t * 22 + Math.sin(a * 3) * 2)
      const r = t > 0 ? W * (1 + wob(a, t) * (1 - t * 0.4)) * ((1 - t ** 1.5) * (1 - 0.22 * Math.sin(t * 5.5)) + step * (1 - t)) * (1 - crag * Math.min(1, t * 5)) : W * (1 + wob(a, 0)) * k
      pos.push(X + Math.sin(a) * r, t > 0 ? Y + top(a, 1) - D * t ** 1.05 * (0.85 + 0.3 * Math.sin(a * 2 + S * 1.3) ** 2) : Y + top(a, k), Z + Math.cos(a) * r)
      if (j < B) { const p = base + j * A + i, q = base + j * A + (i + 1) % A; ix.push(p, p + A, q, q, p + A, q + A) }
    }
    const here = Math.atan2(-X, -Z)
    for (let i = 0; i < 46 * Math.min(2, W / 2.4); i++) { const c = Math.floor(hash(i + S) * 4), a = here + (c - 1.5) * 0.85 + gauss(i + S * 3) * 0.7, k = Math.min(0.97, 0.45 + 0.5 * Math.sqrt(hash(i * 1.3 + S * 5))), r = W * (1 + wob(a, 0)) * k; lamp.push(X + Math.sin(a) * r, Y + top(a, k) + 0.03 + 0.10 * hash(i + S * 9), Z + Math.cos(a) * r, hash(i * 2.1 + S)) }
    for (let i = 0; i < (W > 2 ? 3 : 1); i++) { const a = here + (i - 1) * 0.62 + (hash(S * 3 + i) - 0.5) * 0.4, r = W * (1 + wob(a, 0)) * 0.985; fall.push(X + Math.sin(a) * r, Y + top(a, 1) + 0.015, Z + Math.cos(a) * r, (0.10 + 0.17 * hash(S + i * 7)) * W * 0.6, a, hash(S * 11 + i)) }
  }
  const rock = new THREE.BufferGeometry(); rock.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rock.setIndex(ix); rock.computeVertexNormals()
  /** Air between here and a thing far away. */
  const AIR = 'vec3 airy(vec3 c, vec3 p, vec3 eye){ float z=distance(p,eye), a=(1.0-exp(-max(0.0,z-8.0)*0.022))*mix(1.0,0.55,smoothstep(-1.0,5.0,p.y)); return mix(c,vec3(0.010,0.052,0.150),a); }'
  add(h.put(new THREE.Mesh(rock, h.material('varying vec3 vP,vN; void main(){ vP=position; vP.y+=0.05*sin(uTime*0.25+position.x*0.05); vN=normal; gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.0); }',
    `${NOISE}${AIR} uniform sampler2D uBark,uRelief,uSoil; uniform float uGrow,uFocus,uTime; varying vec3 vP,vN;
void main(){ float on=smoothstep(0.60,1.0,uGrow); if(on<=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(0.0671,0.00584))))) discard; vec3 N=normalize(vN), w=pow(abs(N),vec3(4.0)); w/=w.x+w.y+w.z; vec3 q=vP*0.42; if(N.y<-0.2&&w.y>0.5) w=vec3(0.5,0.0,0.5);
  vec3 t=(texture2D(uBark,q.zy).rgb*w.x+texture2D(uBark,q.xy).rgb*w.z+texture2D(uSoil,q.xz).rgb*w.y); vec2 r=(texture2D(uRelief,q.zy).xy*w.x+texture2D(uRelief,q.xy).xy*w.z+0.5*w.y)*2.0-1.0; float cave=ns(vP*2.6)*0.6+ns(vP*6.1)*0.4;
  N=normalize(N+vec3(r.x*w.z,r.y,r.x*w.x)*1.3+(vec3(ns(vP*3.3),ns(vP*3.3+9.0),ns(vP*3.3+19.0))-0.5)*1.1); vec3 V=normalize(cameraPosition-vP), L=normalize(vec3(0.55,0.55,-0.62)); float g=smoothstep(0.45,0.8,N.y);
  vec3 c=mix(vec3(dot(t,vec3(0.7)))*vec3(0.55,0.66,0.85),t*vec3(0.20,0.55,0.50),g)*(0.35+1.1*cave); float fres=pow(1.0-max(0.0,dot(N,V)),3.0);
  c=c*(vec3(0.16,0.42,1.0)*(max(0.0,dot(N,L))*2.1+0.30+0.45*max(0.0,N.y)))+vec3(0.05,0.20,0.62)*fres*0.42*max(0.0,0.5+N.y); c+=vec3(0.03,0.55,0.75)*g*smoothstep(0.62,0.80,ns(vP*9.0))*0.40;
  gl_FragColor=vec4(airy(c,vP,cameraPosition)*mix(1.0,0.45,uFocus),1.0); }`, { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.DoubleSide })), 0))

  add(points(h, lamp.length / 4, [['at', new Float32Array(lamp), 4]], 'attribute vec4 at; varying float vA; void main(){ vec3 p=at.xyz; p.y+=0.05*sin(uTime*0.25+p.x*0.05); vec4 m=viewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*m; gl_PointSize=clamp(uScale*(0.9+2.2*step(0.85,at.w))/max(-m.z,0.1),1.6,30.0); vA=(0.6+0.4*sin(uTime*(0.4+at.w)+at.w*80.0))*smoothstep(0.8,1.1,uGrow)*mix(1.0,0.3,uFocus); }',
    'varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; gl_FragColor=vec4(vec3(1.0,0.55,0.18)*(exp(-d*d*8.0)+0.12*(1.0-d))*vA*0.9,1.0); }', 3))

  // Water that leaves them.
  { const n = fall.length / 6, g = h.strips(20, n), a = new Float32Array(n * 4), b = new Float32Array(n * 2); for (let i = 0; i < n; i++) { a.set(fall.slice(i * 6, i * 6 + 4), i * 4); b.set(fall.slice(i * 6 + 4, i * 6 + 6), i * 2) }
    g.setAttribute('at', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('kind', new THREE.InstancedBufferAttribute(b, 2))
    add(h.put(new THREE.Mesh(g, h.material(`attribute vec4 at; attribute vec2 kind; varying vec2 vU; varying vec3 vP; varying float vS,vW,vH; void main(){ float t=position.x, all=at.y-(${f(SEA)}); vec3 o=vec3(sin(kind.x),0.0,cos(kind.x)), s=vec3(o.z,0.0,-o.x); vec3 p=at.xyz+o*(0.04+0.42*sqrt(t)*min(1.0,all*0.3))+s*position.y*at.w*(1.0+0.5*t); p.y+=0.05*sin(uTime*0.25+at.x*0.05)*(1.0-t)-t*all; vU=vec2(position.y,t*all); vH=t; vS=kind.y; vW=at.w; vP=p; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }`,
      `${NOISE} uniform float uTime,uGrow,uFocus; varying vec2 vU; varying vec3 vP; varying float vS,vW,vH; void main(){ float v=vU.y, x=vU.x*vW, s=sqrt(v+0.05)*3.2-uTime*1.5; float n=ns(vec3(x*22.0+vS*50.0,s*1.1,vS*9.0))*0.6+ns(vec3(x*58.0,s*3.1,vS*20.0))*0.4, edge=smoothstep(1.0,0.55,abs(vU.x)+0.35*(ns(vec3(v*3.0-uTime*2.0,vS*40.0,step(0.0,vU.x)*9.0))-0.5));
  float a=edge*smoothstep(0.22,0.72,n+0.16*(1.0-vH))*mix(1.0,0.30,vH)*smoothstep(0.7,1.05,uGrow); gl_FragColor=vec4(mix(vec3(0.05,0.24,0.74),vec3(0.50,0.80,1.15),n*n*1.3)*a*0.62*exp(-max(0.0,distance(vP,cameraPosition)-14.0)*0.022)*mix(1.0,0.4,uFocus),a*0.45); }`, over)), 1)) }

  // A sea of clouds low over the lagoon, and spray where the water arrives.
  { const N = 44, a = new Float32Array(N * 4), b = new Float32Array(N * 2), F = fall.length / 6
    for (let i = 0; i < N; i++) {
      if (i < F) { const o = i * 6; a.set([fall[o] + Math.sin(fall[o + 4]) * 0.5, SEA + 0.35, fall[o + 2] + Math.cos(fall[o + 4]) * 0.5, 1.5 + fall[o + 3] * 2], i * 4); b.set([hash(i + 0.2), 1], i * 2) }
      else { const w = (i + hash(i)) * 2.39996, r = 15 + 20 * hash(i + 0.7); a.set([Math.sin(w) * r, SEA + 0.5 + 1.1 * hash(i + 0.3) + (r - 15) * 0.03, Math.cos(w) * r, 3.6 + 3.8 * hash(i + 0.5)], i * 4); b.set([hash(i + 0.9), 0], i * 2) }
    }
    add(h.put(new THREE.Mesh(quads(N, [['at', a, 4], ['kind', b, 2]]), h.material('attribute vec4 at; attribute vec2 kind; varying vec2 vP; varying float vS,vK,vZ,vY; void main(){ vP=position.xy; vS=kind.x; vK=kind.y; vec4 m=viewMatrix*vec4(at.xyz+vec3(0.35*sin(uTime*0.03+kind.x*9.0),0.0,0.0),1.0); m.xy+=position.xy*at.w*vec2(1.0,mix(0.40,0.55,kind.y)); vZ=-m.z; vY=at.y+position.y*at.w*mix(0.40,0.55,kind.y); gl_Position=projectionMatrix*m; }',
      `${NOISE} uniform float uTime,uGrow,uFocus; varying vec2 vP; varying float vS,vK,vZ,vY;
float puff(vec2 p){ float d=length(p*vec2(1.0,1.05)); return smoothstep(0.30,0.78,soft(vec3(p*vec2(2.1,1.5)+vS*40.0,uTime*0.035+vS*7.0))+0.42-d*0.82); }
void main(){ if(dot(vP,vP)>1.0||vZ<4.0) discard; float a=puff(vP); if(a<0.004) discard; float lit=clamp(a-puff(vP+vec2(0.10,0.16)),0.0,1.0); a*=smoothstep(1.0,0.72,length(vP))*smoothstep(-1.0,-0.45,vP.y)*smoothstep(${f(SEA)},${f(SEA + 1.1)},vY)*smoothstep(4.0,9.0,vZ)*smoothstep(0.6,1.0,uGrow)*mix(0.62,0.42,vK);
  vec3 c=mix(vec3(0.010,0.045,0.150),vec3(0.10,0.27,0.62),clamp(lit*1.5+0.30*vP.y+0.18,0.0,1.0))+vec3(0.04,0.16,0.34)*vK; gl_FragColor=vec4(c*a*mix(1.0,0.4,uFocus),a); }`, over)), 2)) }

  // The shore: blades with lit tips, and small caps that shine from below.
  { const N = 6500, g = h.strips(4, N), a = new Float32Array(N * 4), b = new Float32Array(N * 2)
    let n = 0
    for (let i = 0; n < N && i < N * 8; i++) { const w = hash(i + 0.15) * TAU, r = 0.75 + 3.35 * Math.sqrt(hash(i + 0.35)), x = Math.sin(w) * r, z = Math.cos(w) * r, tuft = 0.5 + 0.5 * Math.sin(x * 2.9 + 1.7 * Math.sin(z * 1.9)) * Math.cos(z * 3.3 + 1.3 * Math.sin(x * 2.3)); if (hash(i + 0.55) > tuft ** 3 * (0.35 + 0.65 * r / 4)) continue; a.set([x, GROUND - 0.09, z, (0.07 + 0.17 * hash(i + 0.75) * tuft)], n * 4); b.set([hash(i + 0.95), tuft], n * 2); n++ }
    g.setAttribute('at', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('kind', new THREE.InstancedBufferAttribute(b, 2)); g.instanceCount = n
    add(dry(h.put(new THREE.Mesh(g, h.material(`attribute vec4 at; attribute vec2 kind; varying float vT,vS,vA; varying vec3 vC; vec3 on(float t){ float a=kind.x*39.0, l=at.w*(0.6+0.4*smoothstep(0.7,1.05,uGrow)); vec3 p=at.xyz; p.y+=l*t; p.xz+=(vec2(sin(a),cos(a))*0.55+vec2(sin(uTime*0.9+at.x*2.0),cos(uTime*0.7+at.z*2.0))*0.12)*l*t*t; return p; }
void main(){ float t=position.x; vec3 p=on(t); vec4 m=viewMatrix*vec4(p,1.0); vec3 V=normalize(cameraPosition-p), s=normalize(cross(on(t+0.05)-p,V)+1e-5); p+=s*position.y*0.0075*(1.0-0.85*t); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); vT=t; vS=kind.x; vA=smoothstep(0.7,1.0,uGrow)*uFade*clamp(1.2+(uDist-6.0+m.z+6.0)*0.10,0.35,1.2)*mix(1.0,0.35,uFocus)*(1.0+2.0*wave(p)); vC=mix(vec3(0.02,0.55,0.62),vec3(0.20,0.24,1.0),smoothstep(0.35,0.9,fract(at.x*0.23+at.z*0.17))); if(vA<0.01) gl_Position=vec4(2.0,2.0,2.0,1.0); }`,
      'uniform float uTime; varying float vT,vS,vA; varying vec3 vC; void main(){ float lit=step(0.62,vS); gl_FragColor=vec4((vec3(0.004,0.016,0.020)+vC*(0.018+0.085*vT*vT+lit*pow(vT,5.0)*(0.65+0.35*sin(uTime*0.9+vS*70.0))))*vA,1.0); }', { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.DoubleSide })), 0)))
    spare.push({ geo: g, all: n }) }
  { const N = 130, prof: [number, number][] = [[0.16, 0], [0.11, 0.35], [0.10, 0.72], [0.30, 0.70], [0.74, 0.66], [1.0, 0.70], [0.93, 0.80], [0.62, 0.93], [0.28, 0.99], [0, 1]], src = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 18), g = new THREE.InstancedBufferGeometry(), a = new Float32Array(N * 4), b = new Float32Array(N * 2)
    g.setAttribute('position', src.attributes.position); g.setAttribute('normal', src.attributes.normal); g.setAttribute('uv', src.attributes.uv); g.setIndex(src.index); g.instanceCount = N
    for (let i = 0; i < N; i++) { const c = Math.floor(i / 7), w = hash(c + 0.3) * TAU, r = 1.15 + 2.6 * Math.sqrt(hash(c + 0.6)), s = 0.055 + 0.10 * hash(i + 0.4) ** 2; a.set([Math.sin(w) * r + gauss(i + 0.2) * 0.32, GROUND - 0.095, Math.cos(w) * r + gauss(i + 0.8) * 0.32, s], i * 4); b.set([hash(i + 0.7), hash(c + 0.1)], i * 2) }
    g.setAttribute('at', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('kind', new THREE.InstancedBufferAttribute(b, 2))
    add(h.put(new THREE.Mesh(g, h.material(`attribute vec4 at; attribute vec2 kind; varying vec3 vN,vP,vC; varying vec2 vL; varying float vA,vR; void main(){ float live=smoothstep(0.75+0.2*kind.x,1.0+0.1*kind.x,uGrow), lean=(kind.x-0.5)*0.35; vec3 q=position*vec3(0.62,1.25+kind.x*0.6,0.62); q.x+=lean*q.y*q.y*0.5; vec3 p=at.xyz+q*at.w*live; vL=vec2(position.y,atan(position.x,position.z)); vR=length(position.xz); vN=normalize(normal*vec3(1.0,0.7,1.0)); vP=p; gl_Position=live<0.02?vec4(2.0,2.0,2.0,1.0):projectionMatrix*viewMatrix*vec4(p,1.0);
  vC=kind.y<0.45?vec3(0.05,0.62,0.95):kind.y<0.75?vec3(0.55,0.16,1.0):vec3(0.16,0.30,1.0); vA=(0.8+0.2*sin(uTime*0.8+kind.x*30.0))*uFade*mix(1.0,0.35,uFocus)*(1.0+1.5*wave(p)); }`,
      'varying vec3 vN,vP,vC; varying vec2 vL; varying float vA,vR; void main(){ vec3 N=normalize(vN), V=normalize(cameraPosition-vP); float fr=pow(1.0-abs(dot(N,V)),2.0), stem=smoothstep(0.71,0.60,vL.x)*step(vR,0.22), under=smoothstep(0.735,0.69,vL.x)*(1.0-stem), gill=0.55+0.45*cos(vL.y*36.0), top=(1.0-under)*(1.0-stem), spot=smoothstep(0.80,0.95,sin(vL.y*7.0)*sin(vL.x*46.0)); vec3 c=vC*(under*(0.42+0.55*gill)+top*(0.085+0.38*fr+0.42*spot)+stem*(0.10+0.50*vL.x)); c+=vec3(0.7,0.85,1.0)*under*0.10; gl_FragColor=vec4(c*vA,1.0); }', { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.DoubleSide })), 0))
    // The light they throw on the ground around them.
    const flat = quads(N, [['at', a, 4], ['kind', b, 2]]); add(dry(h.put(new THREE.Mesh(flat, h.material('attribute vec4 at; attribute vec2 kind; varying vec2 vP; varying vec3 vC; varying float vA; void main(){ vP=position.xy; vec3 p=at.xyz+vec3(position.x,0.0,position.y)*at.w*3.4; p.y+=0.045; vA=smoothstep(0.85,1.1,uGrow)*uFade*mix(1.0,0.3,uFocus); vC=kind.y<0.45?vec3(0.05,0.62,0.95):kind.y<0.75?vec3(0.55,0.16,1.0):vec3(0.16,0.30,1.0); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }',
      'varying vec2 vP; varying vec3 vC; varying float vA; void main(){ float d=length(vP); if(d>1.0) discard; gl_FragColor=vec4(vC*vA*0.11*(exp(-d*d*4.0)-0.018),1.0); }', { side: THREE.DoubleSide })), 1))) }
  return { parts, spare, paint }
}
