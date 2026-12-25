import * as THREE from 'three'
import { RADIUS, SEA } from './planet'
import { place } from './marks'
import { h } from './dom'
import type { Stage } from './stage'

export interface Spot { key: number; title: string; lit: boolean; i: number }
const MOST = 400, UP = RADIUS * 1.012, SHOWN = 0.07

/** Worries over the planet, each at its own place: a wisp while it is open, a steady light once somebody has seen something in it. */
export class Lights {
  readonly box = h('div', { class: 'fogs' })
  onpick: (s: Spot, x: number, y: number) => void = () => {}
  private spots: Spot[] = []; private els: HTMLButtonElement[] = []
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4); private look = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 4), 4)
  private born: number | null = null; private bornAt = 0; private near = -1; private v = new THREE.Vector3(); private n = new THREE.Vector3(); private eye = new THREE.Vector3()

  constructor(private sky: Stage) {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(2, 2)
    g.index = q.index; g.setAttribute('position', q.getAttribute('position')); g.setAttribute('aAt', this.at); g.setAttribute('aLook', this.look); g.instanceCount = 0
    this.look.setUsage(THREE.DynamicDrawUsage)
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 }, uA: { value: 0 } },
      // aLook: lit, hovered, how far a new light has grown, seed.
      vertexShader: 'attribute vec4 aAt,aLook; varying vec2 vUv; varying vec4 vL; varying float vEdge; void main(){ vUv=position.xy; vL=aLook; vec3 n=normalize(aAt.xyz-vec3(0.0,' + (SEA - RADIUS).toFixed(2) + ',0.0)), e=normalize(cameraPosition-aAt.xyz); vEdge=smoothstep(0.02,0.30,dot(n,e)); vec4 m=viewMatrix*vec4(aAt.xyz,1.0); m.xy+=position.xy*aAt.w*(1.0+0.25*aLook.y+1.6*aLook.x*sin(aLook.z*3.1416)); gl_Position=projectionMatrix*m; }',
      fragmentShader: `uniform float uTime,uA; varying vec2 vUv; varying vec4 vL; varying float vEdge;
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
void main(){ float r=length(vUv), t=uTime*0.10+vL.w*17.0; if(r>1.0) discard;
  vec2 p=vUv*1.9+vL.w*31.0; float w=noise(p+vec2(t,-t*0.6)+noise(p*1.7-t)*1.4)*0.62+noise(p*2.7-vec2(t*1.3,0.0))*0.38;
  float fade=smoothstep(1.0,0.15,r), wisp=smoothstep(0.30,0.85,w)*fade*fade, glim=exp(-r*r*26.0)*(0.55+0.45*sin(uTime*0.7+vL.w*40.0));
  vec3 mist=vec3(0.62,0.78,0.90)*(wisp*0.62+glim*0.20)*(1.0+0.7*vL.y);
  float g=vL.z, ring=exp(-pow((r-g*0.95)*9.0,2.0))*(1.0-g)*step(0.001,g);
  vec3 lamp=vec3(1.0,0.72,0.40)*(exp(-r*r*150.0)*2.6+exp(-r*r*17.0)*0.42+exp(-r*6.0)*0.20)*fade*(1.0+0.35*vL.y)*g+vec3(1.0,0.80,0.55)*ring*0.9;
  gl_FragColor=vec4(mix(mist,lamp,vL.x)*uA*vEdge,1.0); }` }))
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; this.mesh.visible = false
    const scene = sky.tree.group.parent as THREE.Scene
    scene.add(this.mesh); scene.onBeforeRender = (_r, _s, cam) => this.frame(cam)
    this.box.addEventListener('wheel', e => { e.preventDefault(); document.getElementById('sky')!.dispatchEvent(new WheelEvent('wheel', e)) }, { passive: false })
  }

  /** `born`: this one has just been lit, so it may be seen to grow. */
  set(spots: Spot[], born: number | null = null) {
    this.spots = spots.slice(-MOST); this.born = born; this.bornAt = 0; this.near = -1
    this.spots.forEach((s, k) => { const [x, y, z] = place(s.i); this.at.setXYZW(k, x * UP, y * UP + SEA - RADIUS, z * UP, 330); this.look.setXYZW(k, s.lit ? 1 : 0, 0, s.key === born ? 0 : 1, (s.i * 0.618) % 1) })
    this.at.needsUpdate = this.look.needsUpdate = true; this.mesh.geometry.instanceCount = this.spots.length
    this.els = this.spots.map((s, k) => {
      const el = h('button', { type: 'button', class: s.lit ? 'fog lit' : 'fog', 'aria-label': s.key < 0 ? '走进一团新的雾' : `${s.lit ? '已经点亮的雾' : '一团雾'}：${s.title}`, onclick: () => { const r = el.getBoundingClientRect(); this.onpick(s, r.x + r.width / 2, r.y + r.height / 2) } }, h('span', {}, s.title))
      for (const [ev, on] of [['pointerenter', true], ['focus', true], ['pointerleave', false], ['blur', false]] as const) el.addEventListener(ev, () => { this.near = on ? k : -1; this.sky.pace.poke(1200) })
      return el
    })
    this.box.replaceChildren(...this.els); this.sky.pace.poke(3000)
  }
  /** Where it stands on the screen now. */
  spot(key: number) { const r = this.els[this.spots.findIndex(s => s.key === key)]?.getBoundingClientRect(); return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null }

  private frame(cam: THREE.Camera) {
    const u = this.mesh.material.uniforms, p = this.sky.way.p, to = Math.max(0, 1 - p / SHOWN), now = performance.now() / 1000, dt = Math.min(0.06, now - this.last), o = this.look.array as Float32Array
    this.last = now; u.uTime.value = this.sky.calm ? 1 : now; u.uA.value += (to - u.uA.value) * (this.sky.calm ? 1 : Math.min(1, dt * 5))
    this.mesh.visible = u.uA.value > 0.01; this.box.classList.toggle('off', to < 0.6)
    if (!this.mesh.visible) return
    this.eye.setFromMatrixPosition(cam.matrixWorld)
    this.spots.forEach((s, k) => {
      o[k * 4 + 1] += ((this.near === k ? 1 : 0) - o[k * 4 + 1]) * Math.min(1, dt * 8)
      if (s.key === this.born) { this.bornAt ||= now + 0.9; const g = o[k * 4 + 2] = this.sky.calm ? 1 : Math.min(1, Math.max(0, (now - this.bornAt) / 3.2)); if (g < 1) this.sky.pace.poke(500) }
      const v = this.v.fromBufferAttribute(this.at, k), n = this.n.copy(v).setY(v.y - SEA + RADIUS).normalize(), el = this.els[k]
      el.hidden = n.x * (this.eye.x - v.x) + n.y * (this.eye.y - v.y) + n.z * (this.eye.z - v.z) < 0.12 * v.distanceTo(this.eye)
      v.project(cam)
      if (!el.hidden) el.style.transform = `translate(${((v.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - v.y) / 2 * innerHeight).toFixed(1)}px) translate(-50%,-50%)`
    })
    this.look.needsUpdate = true
  }
  private last = 0
}
