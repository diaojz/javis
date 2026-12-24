import * as THREE from 'three'
import { LIB } from './glsl'
import { Spring } from './spring'

const LINKS = 34, HAIRS = 7, SEG = 36
export interface Want { key: string; a: THREE.Vector3; b: THREE.Vector3; heat?: number; thick?: number; /** How far it grows; below 1 it searches but never arrives. */ reach?: number }
interface Slot { key: string; a: THREE.Vector3; b: THREE.Vector3; grow: Spring; heat: number; thick: number; seed: number }

/** Living connections. Each one is a braid of fine hairs that searches its way across, wraps around itself on arrival,
 *  and then carries signals. Ask for the ones you want every frame; the rest let go by themselves. */
export class Bonds {
  readonly mesh: THREE.Mesh
  private slots: Slot[] = []
  /** Many at once: each a little fainter, so that together they stay threads and do not melt into one light. */
  private crowd = { value: 1 }
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute; private s: THREE.InstancedBufferAttribute
  private geo = new THREE.InstancedBufferGeometry()

  constructor(uniforms: Record<string, THREE.IUniform>) {
    const n = LINKS * HAIRS, v: number[] = [], ix: number[] = []
    for (let i = 0; i <= SEG; i++) v.push(i / SEG, -1, 0, i / SEG, 1, 0)
    for (let i = 0; i < SEG; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3)
    const make = (w: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * w), w).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute
    this.a = make(4); this.b = make(4); this.s = make(4)
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); this.geo.setIndex(ix)
    this.geo.setAttribute('a', this.a); this.geo.setAttribute('b', this.b); this.geo.setAttribute('s', this.s)
    this.geo.instanceCount = 0
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uCrowd: this.crowd }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      // a.w = growth, b.w = heat, s = (hair 0..1, seed, thickness, length)
      vertexShader: LIB + /* glsl */`
attribute vec4 a,b,s; varying float vT,vS,vA,vHeat,vSeed,vTip;
vec3 at(float t){
  vec3 d=b.xyz-a.xyz; float len=max(s.w,1e-3); vec3 f=d/len, u=normalize(cross(f,abs(f.y)<0.9?vec3(0,1,0):vec3(1,0,0))), v=cross(f,u);
  float g=a.w, held=smoothstep(0.9,1.0,g), ang=s.x*6.2832+s.y*20.0+t*(5.0+len*5.0)*(0.35+0.65*held)-uTime*(0.5+0.5*held);
  float body=sin(3.1416*min(t,1.0)), tight=clamp(len*2.2,0.25,1.0), r=s.z*tight*(0.010+0.030*body*(1.0-0.45*held));
  float seek=smoothstep(g-0.4,g,t)*(1.0-held)*0.11*tight;                       // loose ends feel around before they meet
  r+=seek*(0.6+0.4*sin(uTime*7.0+s.x*40.0));
  r+=held*0.028*s.z*tight*smoothstep(0.90,1.0,t);                               // and curl around what they found
  vec3 p=a.xyz+d*t+(u*cos(ang)+v*sin(ang))*r;
  if(uForm>0.5) return a.xyz+d*t+(u*cos(ang)+v*sin(ang))*r*0.3;       // around the head of 守汐: straight, thin, technical
  p.y-=body*0.16*len*(1.0-0.4*held); p+=v*body*(fract(s.y*7.7)-0.5)*0.45*len+u*body*0.05*len*sin(uTime*0.9+s.y*31.0);
  return p; }
void main(){ float t=position.x*a.w; vec3 p=at(t), q=at(t+0.012);
  gl_Position=ribbon(p,q,position.y,mix(1.3,0.8,position.x)*(0.8+0.4*s.z));
  vT=t; vS=position.y; vHeat=b.w; vSeed=s.x+s.y; vTip=smoothstep(0.86,1.0,position.x);
  vA=smoothstep(0.0,0.05,a.w)*smoothstep(0.0,0.04,position.x+0.01)*haze(gl_Position.w); }`,
      fragmentShader: /* glsl */`uniform vec3 uHue,uHue2,uCoral; uniform float uTime,uCrowd; varying float vT,vS,vA,vHeat,vSeed,vTip;
void main(){ float go=fract(vT*1.6-uTime*0.75+vSeed*3.7), back=fract(-vT*1.3-uTime*0.5+vSeed*5.1);
  float sig=pow(go,14.0)+0.6*pow(back,18.0); vec3 c=mix(mix(uHue,uHue2,vT),uCoral,vHeat);
  c=mix(c,vec3(1.0),clamp(sig*0.6+vTip*0.25,0.0,0.7));
  gl_FragColor=vec4(c*(0.42+2.1*sig+0.30*vTip)*uCrowd*mix(0.10,1.0,smoothstep(0.0,0.45,vT))*vA*smoothstep(1.0,0.2,abs(vS)),1.0); }`,
    }))
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6
  }

  update(dt: number, wants: Want[], calm: boolean) {
    for (const s of this.slots) s.grow.to = 0
    for (const w of wants) {
      let s = this.slots.find(x => x.key === w.key)
      if (!s) { if (this.slots.length >= LINKS) continue; s = { key: w.key, a: new THREE.Vector3(), b: new THREE.Vector3(), grow: new Spring(0, 7), heat: 0, thick: 1, seed: Math.random() }; this.slots.push(s) }
      s.a.copy(w.a); s.b.copy(w.b); s.grow.to = w.reach ?? 1; s.heat = w.heat ?? 0; s.thick = w.thick ?? 1
    }
    this.slots = this.slots.filter(s => (calm ? (s.grow.jump(s.grow.to), s.grow.x) : s.grow.step(dt, s.grow.to ? 6.5 : 9)) > 0.015 || s.grow.to > 0)
    let n = 0
    for (const s of this.slots) for (let h = 0; h < HAIRS; h++, n++) {
      this.a.setXYZW(n, s.a.x, s.a.y, s.a.z, s.grow.x > 0.995 ? 1 : s.grow.x); this.b.setXYZW(n, s.b.x, s.b.y, s.b.z, s.heat); this.s.setXYZW(n, h / HAIRS, s.seed, s.thick, s.a.distanceTo(s.b))
    }
    this.crowd.value += (1.5 / Math.sqrt(Math.max(1.5, this.slots.length / 2)) - this.crowd.value) * Math.min(1, dt * 6)
    this.geo.instanceCount = n; this.mesh.visible = n > 0
    this.a.needsUpdate = this.b.needsUpdate = this.s.needsUpdate = n > 0
  }
  get busy() { return this.slots.some(s => Math.abs(s.grow.to - s.grow.x) > 0.01) }
}
