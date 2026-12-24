import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { Face, Look } from './face'
import { GROUND, HEART } from './glsl'
import { clamp, smooth, Spring } from './spring'
import type { Cue, Tune } from './sfx'
import type { Tree, Voice } from './tree'
import { grunge, LOOKS, worn } from './worn'
import type { Cut } from './worn'

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const WHITE = new THREE.Color(1, 1, 1)
/** Size of the head, and the axis through the ears on which the visor swings up. */
const SIZE = 0.88, FLOOR = -14.2, TALL = 0.49, HINGE = V(0, 0.10, -0.06)
/** Where every plate comes from, and in which order they close. */
const FROM: Record<string, [THREE.Vector3, number]> = {
  back: [V(0, 0, -1.6), 0], crown: [V(0, 1.5, -0.5), 0.12], side_l: [V(-1.5, 0, 0), 0.24], side_r: [V(1.5, 0, 0), 0.24], ear_l: [V(-2.2, 0, 0), 0.4], ear_r: [V(2.2, 0, 0), 0.4],
}
/** The same for the body, from the feet up. Names without a side stand for both. */
const BODY: Record<string, [THREE.Vector3, number]> = {
  sole: [V(0.5, -2, 0), 0], foot: [V(1, 0, 5), 0.02], shin: [V(4, 0, 2), 0.08], kneestrip: [V(0, 0, 3), 0.14], knee: [V(0, 0, 5), 0.18], thigh: [V(4, 0, 1), 0.2],
  belt: [V(0, 0, 6), 0.3], apron: [V(0, -1, 6), 0.34], tasset: [V(5, 0, 0), 0.36], belly: [V(0, 0, 5), 0.38], spine: [V(0, 0, -7), 0.44], chest: [V(0, 0, 7), 0.46],
  fingers: [V(3, -2, 0), 0.4], hand: [V(4, -1, 0), 0.42], forearm: [V(5, 0, 1), 0.46], elbow: [V(4, 0, -3), 0.5], upperarm: [V(5, 0, 0), 0.52], pauldron: [V(5, 4, 0), 0.58], collar: [V(0, 4, 0), 0.62],
}
/** What stays when only the head is left. */
const NECK = new Set(['collar', 'under'])
interface Plate { node: THREE.Object3D; base: THREE.Vector3; from: THREE.Vector3; late: number; home: boolean }

/** The guard of the shore. Far away the whole armour stands at the water; close up only the helmet is left, in the middle of the
 *  memories. The visor opens; behind it is a light, or a face. */
export class Suit {
  readonly group = new THREE.Group()
  readonly ready: Promise<void>
  /** Keep the visor up even when the functions are folded away. */
  up = false
  /** Called on the very frame in which something in the picture makes a noise. */
  oncue: (k: Cue, tune?: Tune) => void = () => {}
  private begun = false; private shut = false; private lit = false; private raised = false
  /** 0: the whole armour is in the picture, 1: only the face. */
  near = 1
  private whole = new THREE.Group(); private body = new THREE.Group(); private limbs: Plate[] = []
  private cut: Cut = { value: new THREE.Vector2(-99, 99) }; private neck: Cut = { value: new THREE.Vector2(-99, 99) }; private never: Cut = { value: new THREE.Vector2(-99, 99) }
  private size = { value: 1 }; private burn = { value: 0 }; private mats: THREE.MeshStandardMaterial[] = []
  private sun = new THREE.DirectionalLight(0xffe2c0, 0); private dusk = new THREE.DirectionalLight(0xff9a5c, 0); private cold = new THREE.DirectionalLight(0x9cc4ff, 0)
  private head = new THREE.Group(); private visor = new THREE.Group(); private jaw = new THREE.Group(); private inside = new THREE.Group()
  private plates: Plate[] = []
  private built = new Spring(0, 1.7); private lift = new Spring(0, 5.2); private power = new Spring(0, 8); private turn = new Spring(0.15, 3)
  private facing = new Spring(0, 1.6)
  private look = { x: new Spring(0, 4), y: new Spring(0, 4) }
  private eyes = new THREE.MeshBasicMaterial({ color: 0 })
  private rim = new THREE.PointLight(0xffffff, 0, 4, 1.4)
  private halo: THREE.Mesh; private core: THREE.Mesh
  private face: THREE.Mesh | null = null
  private env: THREE.Texture
  private u: Tree['u'] & Record<'uLevel' | 'uSpeed' | 'uLift' | 'uOn', { value: number }>
  private voice: Voice = 'idle'; private level = 0

  constructor(private tree: Tree, gl: THREE.WebGLRenderer) {
    this.u = { ...tree.u, uLevel: { value: 0 }, uSpeed: { value: 0 }, uLift: { value: 0 }, uOn: { value: 0 } }
    this.group.position.y = HEART; 
    this.visor.position.copy(HINGE); this.jaw.position.copy(HINGE)
    this.rim.position.set(0, 0.1, 0.25)
    this.halo = this.ring(); this.core = this.light()
    this.inside.add(this.core, this.rim)
    this.head.add(this.visor, this.jaw, this.inside); this.whole.add(this.head, this.body, this.sun, this.sun.target, this.dusk, this.dusk.target, this.cold, this.cold.target); this.group.add(this.whole, this.halo)
    // One light throws shadows of the plates on each other; the evening sky stands behind, the night above.
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.normalBias = 0.02; this.sun.shadow.bias = -0.0004; this.sun.shadow.radius = 3
    this.env = studio(gl)
    this.ready = this.load(this.env)
  }

  private async load(env: THREE.Texture) {
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder)
    const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'scene/armor.glb'), tile = grunge(), made = new Map<string, THREE.MeshStandardMaterial>()
    const of = (look: string, cut: Cut, key: string) => {
      const k = look + key; let m = made.get(k)
      if (!m) { made.set(k, m = worn(LOOKS[look], env, tile, this.u.uHue, cut, this.size, this.burn)); this.mats.push(m) }
      return m
    }
    scene.updateMatrixWorld(true)
    for (const o of [...scene.children]) {
      const part = o.name.replace(/_[lr]$/, ''), side = o.name.endsWith('_l') ? -1 : 1, limb = BODY[part], low = !!limb || /under$/.test(part)
      o.traverse(c => {
        const mesh = c as THREE.Mesh; if (!mesh.isMesh) return
        plain(mesh.geometry, mesh.matrixWorld)
        const look = (mesh.material as THREE.Material).name
        mesh.material = o.name === 'eyes' ? this.eyes : low ? NECK.has(part) ? of(look, this.neck, 'neck') : of(look, this.cut, '') : of(look, this.never, 'head')
        mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = o.name !== 'eyes'
      })
      o.traverse(c => { c.position.set(0, 0, 0); c.quaternion.identity(); c.scale.set(1, 1, 1) })
      if (low) { this.body.add(o); if (limb) this.limbs.push({ node: o, base: V(), from: limb[0].clone().multiply(V(side, 1, 1)), late: limb[1], home: false }) }
      else if (o.name === 'eyes' || o.name === 'face' || o.name === 'jaw') { o.position.sub(HINGE); (o.name === 'jaw' ? this.jaw : this.visor).add(o) }
      else { this.head.add(o); const f = FROM[o.name]; if (f) this.plates.push({ node: o, base: o.position.clone(), from: f[0], late: f[1], home: false }) }
    }
    this.built.to = 1
  }

  /** Ticks, arcs and a voice meter around the head; it faces the viewer. */
  private ring() {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vP; void main(){ vP=position.xy*1.62; vec4 m=modelViewMatrix*vec4(0.0,0.0,0.0,1.0); m.xy+=vP; m.z-=0.55; gl_Position=projectionMatrix*m; }',
      fragmentShader: `uniform vec3 uHue; uniform float uTime,uSpeed,uLevel,uOn,uFocus,uApart; varying vec2 vP;
float band(float d,float r,float w){ float e=fwidth(d); return smoothstep(w+e,w,abs(d-r)); }
void main(){ float d=length(vP); if(d>1.6) discard; float a=atan(vP.y,vP.x)/6.28318+0.5, t=uSpeed;
  float n=96.0, c=abs(fract(a*n)-0.5), bar=0.030+0.17*uLevel*(0.35+0.65*abs(sin(floor(a*n)*1.7+uTime*7.0)*sin(floor(a*n)*0.37-uTime*3.0)));
  float ticks=smoothstep(0.24,0.12,c)*step(1.13,d)*step(d,1.13+bar)*0.55;
  float arcs=band(d,1.09,0.0035)*step(0.30,fract(a*3.0+t*0.10))+band(d,1.36,0.004)*step(0.62,fract(a*2.0-t*0.16))*0.9+band(d,1.42,0.012)*step(0.90,fract(a*4.0+t*0.22))*0.8+band(d,1.48,0.002)*0.35;
  float back=exp(-d*d*1.5)*0.16;
  gl_FragColor=vec4(uHue*(ticks+arcs*0.6)*uOn*mix(1.0,0.45,max(uFocus,uApart*0.7))+mix(uHue,vec3(1.0),0.25)*back*uOn*smoothstep(1.6,0.9,d),1.0); }` }))
    m.frustumCulled = false; m.renderOrder = 1
    return m
  }
  /** Nobody inside: a calm light where a face would be. */
  private light() {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vP; void main(){ vP=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uHue; uniform float uTime,uLevel,uLift,uSpeed; varying vec2 vP;
void main(){ float d=length(vP), a=atan(vP.y,vP.x)/6.28318; if(d>1.0) discard; float e=fwidth(d);
  float r=smoothstep(0.02+e,0.02,abs(d-0.62))*step(0.18,fract(a*3.0+uSpeed*0.2))+smoothstep(0.01+e,0.01,abs(d-0.44-0.10*uLevel))*step(0.3,fract(a*5.0-uSpeed*0.3));
  gl_FragColor=vec4((uHue*(r*0.8+exp(-d*d*5.0)*0.5)+vec3(1.0)*exp(-d*d*30.0)*(0.7+uLevel))*uLift*smoothstep(1.0,0.7,d),1.0); }` }))
    m.position.set(0, 0, 0.18)
    return m
  }

  /** Put the helmet together again, plate by plate. */
  assemble(yaw: number) { this.built.jump(0); this.built.to = this.plates.length ? 1 : 0; this.lift.jump(0); this.facing.jump(yaw); this.begun = this.shut = this.lit = this.raised = false; for (const p of [...this.plates, ...this.limbs]) p.home = false }
  setVoice(v: Voice) { this.voice = v }
  setLevel(v: number) { this.level = clamp(v) }
  setFace(f: Face | null, look: Look) {
    if (this.face) {
      const m = this.face.material as THREE.Material & { map?: THREE.Texture | null; uniforms?: { uMap: { value: THREE.Texture } } }
      this.inside.remove(this.face); this.face.geometry.dispose(); m.map?.dispose(); m.uniforms?.uMap.value.dispose(); m.dispose(); this.face = null
    }
    this.core.visible = !f
    if (!f) return
    const g = new THREE.BufferGeometry(), map = new THREE.TextureLoader().load(f.img), shade = new Float32Array(f.edge.length * 3)
    f.edge.forEach((e, i) => shade.fill(0.25 + 0.75 * e, i * 3, i * 3 + 3))
    g.setAttribute('position', new THREE.Float32BufferAttribute(f.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(f.uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(shade, 3)); g.setIndex(f.tri)
    g.computeVertexNormals()
    // Whichever way round the net is listed, the nose must point outwards.
    if (g.attributes.normal.getZ(1) < 0) { g.setIndex(f.tri.map((_, i, t) => t[i - i % 3 + 2 - i % 3])); g.computeVertexNormals() }
    let front = 0
    for (let i = 2; i < f.pos.length; i += 3) front = Math.max(front, f.pos[i])
    map.colorSpace = look === 'gold' ? THREE.SRGBColorSpace : THREE.NoColorSpace; map.anisotropy = 4
    const m = look === 'gold'
      ? new THREE.MeshPhysicalMaterial({ color: 0xffb850, map, metalness: 0.92, roughness: 0.36, clearcoat: 0.4, clearcoatRoughness: 0.2, envMap: this.env, envMapIntensity: 1.5, vertexColors: true, side: THREE.DoubleSide })
      : new THREE.ShaderMaterial({ uniforms: { ...this.u, uMap: { value: map } }, vertexColors: true, side: THREE.DoubleSide,
        vertexShader: 'varying vec2 vUv; varying vec3 vN,vE; varying float vEdge,vY; void main(){ vUv=uv; vEdge=color.r; vec4 m=modelViewMatrix*vec4(position,1.0); vN=normalMatrix*normal; vE=-m.xyz; vY=position.y; gl_Position=projectionMatrix*m; }',
        fragmentShader: `uniform sampler2D uMap; uniform vec3 uHue; uniform float uTime,uLevel,uLift; varying vec2 vUv; varying vec3 vN,vE; varying float vEdge,vY;
void main(){ float l=texture2D(uMap,vUv).r, rim=pow(1.0-abs(dot(normalize(vN),normalize(vE))),2.2), body=smoothstep(0.25,0.95,vEdge);
  float line=0.86+0.14*sin(vY*190.0), scan=exp(-pow((fract(vY*0.5-uTime*0.09)-0.5)*22.0,2.0));
  vec3 lit=mix(uHue,vec3(1.0),0.25+0.45*l), c=lit*(0.04+0.82*l*l*(1.0+0.35*uLevel))*line+uHue*(rim*0.5+scan*0.22);
  gl_FragColor=vec4(c*body*smoothstep(0.1,0.8,uLift),1.0); }` })
    this.face = new THREE.Mesh(g, m); this.face.frustumCulled = false
    this.face.position.set(0, 0.06, 0.53 - front); this.inside.add(this.face)
  }

  /** `aim`: -1..1, where the pointer is; the head follows it a little. `yaw`: where the viewer stands; the head turns there in its own time. */
  update(dt: number, calm: boolean, aim: { x: number; y: number }, yaw: number, cam: THREE.Camera) {
    const u = this.u, apart = this.tree.apart, open = this.up || apart.to > 0.5, step = (s: Spring, w = s.w) => calm ? (s.jump(s.to), s.x) : s.step(dt, w)
    const time = u.uTime.value, level = this.level, talk = this.voice === 'speak' || this.voice === 'listen'
    const whole = step(this.built), b = smooth((whole - (this.near < 0.9 ? 0.5 : 0)) / (this.near < 0.9 ? 0.49 : 1)), on = smooth((b - 0.8) / 0.2)
    this.lift.to = open && b > 0.98 ? 1 : 0
    const k = step(this.lift), a = apart.x
    this.stand(whole, calm)
    if (!this.begun && whole > 0.02) { this.begun = true; if (!calm) this.oncue('assemble') }
    this.plates.forEach((p, i) => {
      const away = 1 - smooth((b - p.late * 0.8) / (1 - p.late * 0.8 - 0.1))
      p.node.position.copy(p.base).addScaledVector(p.from, away + 0.055 * a)
      p.node.visible = away < 0.999
      if (!p.home && away < 0.2) { p.home = true; if (!calm) this.oncue('plate', { pan: p.from.x * 0.35, n: i }) }
    })
    // The visor first comes forward, then swings over the crown and rests behind it, or its point would stand up like a gable; the chin drops the other way, down to the collar.
    const shut = 1 - smooth((b - 0.45) / 0.45), s = smooth(k * 1.15 - 0.08), out = smooth(k / 0.3)
    this.visor.visible = this.jaw.visible = shut < 0.999
    if (!this.shut && shut < 0.06) { this.shut = true; this.oncue('lock') }
    if (!this.lit && on > 0.4) { this.lit = true; this.oncue('power') }
    const raise = this.lift.to > 0.5
    if (raise !== this.raised) { this.raised = raise; this.oncue(raise ? 'visor-up' : 'visor-down') }
    this.visor.rotation.x = -2.9 * s; this.jaw.rotation.x = 0.42 * s
    this.jaw.position.copy(HINGE); this.jaw.position.y -= 0.10 * s; this.jaw.position.z += 0.06 * out + shut * 1.8
    this.visor.position.copy(HINGE); this.visor.position.y += 0.24 * Math.sin(Math.PI * s); this.visor.position.z += 0.09 * out * (1 - s) + shut * 1.8 - 0.12 * s
    this.power.to = ({ idle: 1.15 + 0.12 * Math.sin(time * 1.3), listen: 1.5 + level, think: 1.4 + 0.5 * Math.sin(time * 4), speak: 1.2 + 1.6 * level }[this.voice]) * on * (1 - 0.8 * s)
    const e = step(this.power, talk ? 18 : 8)
    this.eyes.color.copy(u.uHue.value).lerp(WHITE, 0.72).multiplyScalar(e * 1.25)
    this.turn.to = calm ? 0 : this.voice === 'think' ? 6 : 1; u.uSpeed.value += step(this.turn) * dt
    u.uLevel.value += (level - u.uLevel.value) * Math.min(1, dt * 16); u.uLift.value = k; u.uOn.value = on * u.uFade.value * smooth((this.near - 0.7) / 0.3)
    this.rim.color.copy(u.uHue.value).lerp(WHITE, 0.4); this.rim.intensity = k * (1.6 + 1.2 * level)
    this.inside.visible = k > 0.01
    // Standing, the body keeps its place and only the head looks round; close up all of it faces the viewer.
    const still = 0.16 + (yaw - 0.16) * smooth((this.near - 0.25) / 0.6), away = Math.atan2(Math.sin(yaw - still), Math.cos(yaw - still))
    this.body.rotation.y = still; this.facing.to = still + Math.min(0.95, Math.max(-0.95, away)) * (Math.abs(away) > 2.2 ? 0 : 1); this.look.x.to = calm ? 0 : aim.x * 0.22; this.look.y.to = calm ? 0 : aim.y * 0.10
    this.head.rotation.set(step(this.look.y), step(this.facing) + step(this.look.x), 0, 'YXZ')
    this.head.position.y = calm ? 0 : 0.014 * Math.sin(time * 0.9)
    this.halo.quaternion.copy(cam.quaternion)
  }

  /** Between standing at the shore and filling the picture. The soles stay on the ground until the eye has left them. */
  private stand(built: number, calm: boolean) {
    const k = this.near, size = TALL * (SIZE / TALL) ** k, light = 1 - k
    this.whole.scale.setScalar(size); this.whole.position.y = (GROUND + 0.02 - FLOOR * TALL - HEART) * (1 - k); this.halo.position.y = this.whole.position.y
    this.size.value = size; this.burn.value = 0.10 + 0.75 * (1 - smooth((k - 0.8) / 0.2))
    // The dark lining rises first, the plates close around it; on the way to the face the body goes out from the feet up.
    const up = built > 0.995 ? 99 : -14.6 + 15.5 * smooth(built / 0.6), gone = smooth((k - 0.52) / 0.42)
    this.cut.value.set(gone > 0 ? -15 + 14 * gone : -99, 99); this.neck.value.set(gone > 0 ? -15 + 13.1 * gone : -99, up)
    for (const o of this.body.children) if (!NECK.has(o.name)) o.visible = gone < 0.999
    this.limbs.forEach((p, i) => {
      const away = 1 - smooth((built - p.late) / 0.34)
      p.node.position.copy(p.from).multiplyScalar(away); p.node.visible &&= away < 0.999; if (NECK.has(p.node.name)) p.node.visible = away < 0.999
      if (!p.home && away < 0.2) { p.home = true; if (!calm && k < 0.6 && i % 4 === 0) this.oncue('plate', { pan: p.from.x * 0.08, n: i }) }
    })
    for (const m of this.mats) m.envMapIntensity = 0.95 - 0.55 * light
    const mid = -6.6 * light, reach = 8.4 + (2.2 - 8.4) * k, s = this.sun
    for (const l of [s, this.dusk, this.cold]) l.target.position.set(0, mid, 0)
    s.position.set(-9, mid + 11, 13); this.dusk.position.set(-14, mid + 3, -12); this.cold.position.set(12, mid + 8, -7)
    s.intensity = 2.1 - 0.2 * k; this.dusk.intensity = 0.8 + 3.4 * light; this.cold.intensity = 0.9 + 0.5 * light
    const c = s.shadow.camera, r = reach * size
    if (Math.abs(c.right - r) > 0.001) { c.left = c.bottom = -r; c.right = c.top = r; c.near = 1; c.far = 40 * size; c.updateProjectionMatrix() }
  }
}

/** Packed numbers and the matrix that unpacks them become plain coordinates: the wear is painted by place, in the measure of the model. */
function plain(g: THREE.BufferGeometry, m: THREE.Matrix4) {
  const p = g.attributes.position, n = g.attributes.normal, at = new Float32Array(p.count * 3), out = new Float32Array(p.count * 3), v = V(), r = new THREE.Matrix3().getNormalMatrix(m)
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(at, i * 3); v.fromBufferAttribute(n, i).applyMatrix3(r).normalize().toArray(out, i * 3) }
  g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('normal', new THREE.BufferAttribute(out, 3))
}

/** Soft boxes around the metal, the way cars are photographed. Metal only looks like metal when it has something to reflect. */
function studio(gl: THREE.WebGLRenderer) {
  const room = new THREE.Scene(), box = (at: THREE.Vector3, w: number, h: number, color: number, power: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }))
    m.position.copy(at); m.lookAt(0, 0, 0); room.add(m)
  }
  room.add(new THREE.Mesh(new THREE.SphereGeometry(12, 24, 16), new THREE.MeshBasicMaterial({ color: 0x0b0f16, side: THREE.BackSide })))
  box(V(-5, 5, 5), 4, 3, 0xfff1dd, 7); box(V(6, 2, 4), 1.6, 6, 0xdcecff, 5); box(V(0, 8, -1), 6, 3, 0xffffff, 4); box(V(-7, 0, -2), 2, 7, 0xbfe0ff, 4); box(V(5, 1, -6), 2, 6, 0xffd9b0, 4); box(V(0, -3, 7), 7, 1.4, 0xffc890, 1.2)
  const p = new THREE.PMREMGenerator(gl), t = p.fromScene(room, 0.025).texture
  room.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose() } }); p.dispose()
  return t
}
