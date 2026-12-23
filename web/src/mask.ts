import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

/** Critically damped spring, solved exactly: reaches its target without overshoot, and can be redirected at any moment. */
export class Spring {
  v = 0; x: number; to: number; w: number
  constructor(x = 0, w = 8) { this.x = this.to = x; this.w = w }
  step(dt: number, w = this.w) {
    const d = this.x - this.to, e = Math.exp(-w * dt), t = (this.v + w * d) * dt
    this.v = (this.v - w * t) * e
    this.x = this.to + (d + t) * e
    return this.x
  }
  jump(x: number) { this.x = this.to = x; this.v = 0 }
}
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (v: number) => { v = clamp(v); return v * v * (3 - 2 * v) }

export type Voice = 'idle' | 'listen' | 'think' | 'speak'
interface Rib { node: THREE.Object3D; base: THREE.Vector3; n: THREE.Vector3; t: number; g: number; j: number; lit: { value: number }; warm: { value: number }; probes: THREE.Vector3[] }
const GROUPS = 7, PER = 6

/** The mask 弦面: 41 ceramic staves around one off-centre iris. Everything it does is a function of a few springs,
 *  so any motion can be interrupted and runs back exactly the way it came. */
export class Mask {
  readonly group = new THREE.Group()
  readonly ready: Promise<void>
  loaded = false
  /** 0 whole, 1 apart. */
  readonly apart = new Spring(0, 5.6)
  /** The opening: 0 scattered and dark, 1 in place. */
  readonly appear = new Spring(0, 3)
  private pulling = false
  private ribs: Rib[] = []
  private iris: THREE.Object3D | null = null
  private irisBase = new THREE.Vector3()
  private irisAxis = new THREE.Vector3(0, 0, 1)
  private blades: { node: THREE.Object3D; axis: THREE.Vector3 }[] = []
  private inner: THREE.Object3D | null = null
  private eye: THREE.Mesh
  private lamp = new THREE.PointLight(0xffffff, 0, 3.2, 1.6)
  private hole = new Spring(0.05, 9)
  private light = new Spring(0, 9)
  private speed = new Spring(0, 3)
  private turned = 0
  private warm = Array.from({ length: GROUPS }, () => new Spring(0, 14))
  private voice: Voice = 'idle'
  private level = 0
  private u = { uGlow: { value: new THREE.Color() }, uCore: { value: new THREE.Vector3() }, uInk: { value: new THREE.Color() }, uTime: { value: 0 } }
  private tint = new THREE.Color()
  private core = new THREE.Vector3(0.12, 0.25, 0.05)
  private anchors = Array.from({ length: GROUPS }, () => new THREE.Vector3())

  constructor() {
    this.eye = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: { ...this.u, uPower: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uGlow; uniform float uPower; varying vec2 vUv;
void main(){ float d=length(vUv); float a=exp(-d*d*7.0)+0.35*exp(-d*d*2.4); a*=smoothstep(1.0,0.7,d); gl_FragColor=vec4(mix(uGlow,vec3(1.0),exp(-d*d*16.0)*0.7)*a*uPower,a); }`,
    }))
    this.eye.scale.setScalar(0.62)
    this.group.add(this.eye, this.lamp)
    this.ready = this.build()
  }

  private async build() {
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'scene/mask.glb')
    const ceramic = (lit: { value: number }, warm: { value: number }, colour: number, rough: number) => this.ceramic(lit, warm, colour, rough)
    const always = { value: 1 }, cold = { value: 0 }
    scene.updateMatrixWorld(true)
    const extras = (o: THREE.Object3D, k = 'n') => o.userData[k] as number[]
    for (const o of [...scene.children]) {
      const rib = /^rib_(\d+)$/.exec(o.name)
      if (rib) {
        const i = +rib[1], lit = { value: 0 }, warm = { value: 0 }, m = ceramic(lit, warm, 0xe9ebe4, 0.4)
        this.dress(o, () => m)
        const g = Math.min(GROUPS - 1, Math.floor(i / PER))
        this.ribs.push({ node: o, base: o.position.clone(), n: new THREE.Vector3(...extras(o)), t: o.userData.t as number, g, j: i - g * PER - (g === GROUPS - 1 ? 2 : 2.5), lit, warm, probes: this.probe(o) })
      } else if (o.name === 'iris') {
        this.iris = o; this.irisBase.copy(o.position); this.irisAxis.set(...(extras(o) as [number, number, number])).normalize()
        const ring = ceramic(always, cold, 0xdfe3dd, 0.32), leaf = ceramic(always, cold, 0x9fb0b0, 0.36)
        this.dress(o, name => name === 'coral' ? new THREE.MeshStandardMaterial({ color: 0xe8664c, emissive: 0xff5a3a, emissiveIntensity: 0.55, roughness: 0.4 }) : name === 'blade' ? leaf : ring)
        for (const b of o.children) if (b.name.startsWith('blade_')) this.blades.push({ node: b, axis: this.irisAxis })
      } else if (o.name === 'inner') { this.inner = o; const m = this.ink(); this.dress(o, () => m) }
      this.group.add(o)
    }
    this.eye.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.irisAxis)
    this.eye.position.copy(this.irisBase).addScaledVector(this.irisAxis, -0.09)
    this.ribs.sort((a, b) => a.t - b.t)
    this.loaded = true
  }

  private dress(root: THREE.Object3D, pick: (name: string) => THREE.Material) {
    root.traverse(o => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const old = m.material as THREE.Material
      m.material = pick(old.name); old.dispose(); m.frustumCulled = false
    })
  }

  /** Nine points along a rib, for picking: vertices grouped by how far down the rib they sit. */
  private probe(root: THREE.Object3D) {
    const sums = Array.from({ length: 9 }, () => ({ p: new THREE.Vector3(), n: 0 })), v = new THREE.Vector3(), back = new THREE.Matrix4().copy(root.matrixWorld).invert()
    root.traverse(o => {
      const g = (o as THREE.Mesh).geometry
      if (!g?.attributes.color) return
      for (let i = 0; i < g.attributes.position.count; i++) {
        const s = sums[Math.min(8, Math.floor(g.attributes.color.getY(i) * 9))]
        s.p.add(v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(o.matrixWorld).applyMatrix4(back)); s.n++
      }
    })
    return sums.filter(s => s.n).map(s => s.p.divideScalar(s.n))
  }

  /** Ceramic lets light through where it is thin: more from behind, less the further it is from the lamp inside. */
  private ceramic(lit: { value: number }, warm: { value: number }, colour: number, roughness: number) {
    const m = new THREE.MeshStandardMaterial({ color: colour, roughness, metalness: 0, vertexColors: true, envMapIntensity: 0.75 })
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.u, { uLit: lit, uWarm: warm })
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAt=(modelMatrix*vec4(transformed,1.0)).xyz;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; uniform vec3 uGlow,uCore; uniform float uLit,uWarm;')
        .replace('#include <color_fragment>', '')
        .replace('#include <emissivemap_fragment>', `
          float back=1.0-vColor.b, near=exp(-distance(vAt,uCore)*2.1), rim=pow(1.0-abs(dot(normal,normalize(vViewPosition))),3.0);
          totalEmissiveRadiance+=uGlow*(vColor.r*(0.10+1.25*back*back)*near*1.7+rim*0.10+uWarm*(0.10+0.5*rim+0.35*back));`)
        .replace('#include <opaque_fragment>', 'outgoingLight*=uLit;\n#include <opaque_fragment>')
    }
    m.customProgramCacheKey = () => 'ceramic'
    return m
  }

  private ink() {
    return new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vAt,vN,vV; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vAt=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vV=cameraPosition-w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: `uniform vec3 uGlow,uCore,uInk; uniform float uTime; varying vec3 vAt,vN,vV;
void main(){ float d=distance(vAt,uCore), f=pow(1.0-abs(dot(normalize(vN),normalize(vV))),2.0);
  float drift=0.86+0.14*sin(vAt.y*9.0-uTime*0.7+sin(vAt.x*7.0+uTime*0.3)*1.5);
  gl_FragColor=vec4(uInk+uGlow*(exp(-d*2.3)*0.62*drift+f*0.05), 0.82); }`,
    })
  }

  setHue(h: number) {
    this.tint.setHSL(h / 360, 0.72, 0.6)
    this.u.uInk.value.setHSL(h / 360, 0.6, 0.022)
    this.lamp.color.setHSL(h / 360, 0.6, 0.68)
  }
  setVoice(v: Voice) { this.voice = v }
  setLevel(v: number) { this.level = clamp(v) }
  /** Which group glows because the pointer is on it. */
  touch(g: number | null) { this.warm.forEach((s, i) => { s.to = i === g || g === -1 ? (g === -1 ? 0.35 : 1) : 0 }) }
  /** Follow two hands directly, or (null) let go. */
  pull(v: number | null) { this.pulling = v !== null; if (v !== null) this.apart.to = v }

  update(dt: number, time: number, calm: boolean) {
    this.u.uTime.value = time
    const e = this.apart.step(dt, calm ? 60 : this.pulling ? 20 : this.apart.w), a = this.appear.step(dt, calm ? 60 : this.appear.w)
    const { voice, level } = this
    this.hole.to = { idle: 0.45, listen: 0.88 + 0.1 * level, think: 0.6, speak: 0.36 + 0.5 * level }[voice] * smooth(a * 1.6 - 0.5)
    this.light.to = ({ idle: 0.85, listen: 1.15 + 0.5 * level, think: 1.05 + 0.18 * Math.sin(time * 2.4), speak: 0.8 + 1.5 * level }[voice] + (voice === 'idle' ? 0.06 * Math.sin(time * 0.9) : 0)) * smooth(a * 2)
    this.speed.to = voice === 'think' ? (calm ? 0 : 0.7) : 0
    this.turned += this.speed.step(dt) * dt
    const hole = this.hole.step(dt, voice === 'speak' ? 22 : 9), power = this.light.step(dt, voice === 'speak' ? 20 : 7)
    this.u.uGlow.value.copy(this.tint).multiplyScalar(power)
    this.lamp.intensity = power * 1.5
    this.lamp.position.copy(this.core)
    ;(this.eye.material as THREE.ShaderMaterial).uniforms.uPower.value = power * (0.35 + 0.75 * hole)

    this.anchors.forEach(v => v.set(0, 0, 0))
    const count = Array(GROUPS).fill(0) as number[], warm = this.warm.map(s => s.step(dt))
    for (const r of this.ribs) {
      // Outer ribs leave first and come home last; the opening runs the other way, from the middle out.
      const edge = Math.abs(r.t), k = smooth(e * 1.36 - (1 - edge) * 0.36), in_ = smooth(a * 1.8 - edge * 0.8), out = 1 - in_
      const lift = k * (0.20 + 0.035 * (r.j + 2.5) + 0.16 * (1 - edge)) + 0.12 * warm[r.g] * k + out * 0.8
      r.node.position.copy(r.base).addScaledVector(r.n, lift)
      r.node.position.x += k * ((r.g - 3) * 0.235 + r.j * 0.014)
      r.node.position.y += (calm ? 0 : Math.sin(time * 0.8 + r.g * 0.9) * 0.014 * k) - out * 0.35
      r.node.rotation.y = out * 0.9 * Math.sign(r.t || 1) - k * r.t * 0.35
      r.node.visible = in_ > 0.001
      r.lit.value = in_
      r.warm.value = warm[r.g]
      this.anchors[r.g].add(r.node.position); count[r.g]++
    }
    this.anchors.forEach((v, g) => { if (count[g]) v.divideScalar(count[g]) })
    if (this.iris) {
      const s = smooth(a * 2.2 - 0.6)
      this.iris.visible = s > 0.001
      this.iris.scale.setScalar(0.6 + 0.4 * s)
      this.iris.position.copy(this.irisBase).addScaledVector(this.irisAxis, -0.10 * e + (1 - s) * 0.4)
      this.iris.quaternion.setFromAxisAngle(this.irisAxis, this.turned)
      for (const b of this.blades) b.node.quaternion.setFromAxisAngle(b.axis, (1 - hole) * 0.86)
    }
    if (this.inner) this.inner.visible = a > 0.3
    this.group.updateMatrixWorld(true)
    this.u.uCore.value.copy(this.core).applyMatrix4(this.group.matrixWorld)
  }

  /** World position for the label of group g. Neighbours alternate in height so names never touch. */
  anchor(g: number, out: THREE.Vector3) {
    out.copy(this.anchors[g]); out.y = g % 2 ? 1.36 : 1.52
    out.y -= Math.abs(g - 3) * 0.13
    return this.group.localToWorld(out)
  }

  /** The rib nearest to a point on screen: its group and depth, or null when none is close. */
  hit(x: number, y: number, reach: number, project: (v: THREE.Vector3) => THREE.Vector3): { g: number; z: number } | null {
    if (!this.loaded || this.appear.x < 0.8) return null
    const a = new THREE.Vector3(), b = new THREE.Vector3()
    let best = reach * reach, hit: { g: number; z: number } | null = null
    for (const r of this.ribs) for (let i = 0; i < r.probes.length; i++) {
      b.copy(r.probes[i]).applyMatrix4(r.node.matrixWorld); project(b)
      if (i) {
        const dx = b.x - a.x, dy = b.y - a.y, k = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))), d = (a.x + dx * k - x) ** 2 + (a.y + dy * k - y) ** 2
        if (d < best) { best = d; hit = { g: r.g, z: a.z + (b.z - a.z) * k } }
      }
      a.copy(b)
    }
    return hit
  }
}
