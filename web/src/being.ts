import * as THREE from 'three'
import { plate, refine } from './face'
import type { Face, Look } from './face'
import { f, GROUND, HEART } from './glsl'
import { ELBOW, head, body, HIP, leaves, skin, TAIL } from './shape'
import type { Skin } from './shape'
import { clamp, smooth, Spring } from './spring'
import type { Cue, Tune } from './sfx'
import type { Tree, Voice } from './tree'

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
/** Size close up and size at the shore; `FLOOR` is the height of the ground in units of the model, the lowest leaf hangs above it. */
const SIZE = 0.88, FLOOR = -14.2, TALL = 0.49
const STEP = 0.2, THIN = 0.066
type Num = { value: number }
type Own = Record<'uLevel' | 'uSpeed' | 'uOpen' | 'uOn' | 'uLoose' | 'uGone' | 'uUp' | 'uNear' | 'uEye' | 'uBlink' | 'uWide' | 'uTalk', Num> & { uGaze: { value: THREE.Vector2 } }

/** A mind which gathers itself into a body. Where its attention is, it is smooth and solid; where it is not needed, it comes apart into
 *  floating leaves with light between them. No joints, no screws, and it does not touch the ground.
 *  Far away the whole figure hangs above the water; close up only the head is left, in the middle of the memories. The face opens;
 *  behind it is a light, or the face of somebody. */
export class Being {
  readonly group = new THREE.Group()
  readonly ready: Promise<void>
  /** Keep the face open even when the functions are folded away. */
  up = false
  /** Called on the very frame in which something in the picture makes a noise. */
  oncue: (k: Cue, tune?: Tune) => void = () => {}
  /** 0: the whole figure is in the picture, 1: only the face. */
  near = 1
  private begun = false; private lit = false; private raised = false
  private whole = new THREE.Group(); private trunk = new THREE.Group(); private head = new THREE.Group(); private inside = new THREE.Group()
  private key = new THREE.DirectionalLight(0xfff0e0, 0); private dusk = new THREE.DirectionalLight(0xffa878, 0); private cold = new THREE.DirectionalLight(0x9cc4ff, 0)
  private built = new Spring(0, 1.5); private open = new Spring(0, 4.2); private power = new Spring(0, 8); private turn = new Spring(0.15, 3); private loose = new Spring(0, 2.4); private wide = new Spring(0, 6)
  private facing = new Spring(0, 1.6); private tilt = new Spring(0, 2.2)
  private look = { x: new Spring(0, 4), y: new Spring(0, 4) }
  private halo: THREE.Mesh; private core: THREE.Mesh
  private face: THREE.Mesh | null = null
  private env: THREE.Texture; private mats: THREE.MeshPhysicalMaterial[] = []
  private u: Tree['u'] & Own
  private voice: Voice = 'idle'; private level = 0
  private blink = { at: 2, twice: false }

  constructor(private tree: Tree, gl: THREE.WebGLRenderer) {
    const n = (value = 0) => ({ value })
    this.u = { ...tree.u, uLevel: n(), uSpeed: n(), uOpen: n(), uOn: n(), uLoose: n(), uGone: n(), uUp: n(), uNear: n(1), uEye: n(), uBlink: n(1), uWide: n(), uTalk: n(), uGaze: { value: new THREE.Vector2() } }
    this.group.position.y = HEART
    this.halo = this.ring(); this.core = this.light(); this.inside.add(this.core)
    this.head.add(this.inside); this.whole.add(this.head, this.trunk); this.group.add(this.whole, this.halo)
    for (const l of [this.key, this.dusk, this.cold]) this.whole.add(l, l.target)
    this.env = studio(gl)
    this.ready = this.grow()
  }

  private async grow() {
    // Between the pieces the page may draw a frame.
    const rest = () => new Promise(r => setTimeout(r))
    await rest(); const h = skin(head, [-0.9, -1.2, -1.1], [0.9, 1.2, 1.1], 0.034)
    await rest(); const b = skin(body, [-3, HIP - 0.5, -1.6], [3, -0.7, 1.6], 0.08, (x, y, z) => Math.min(body(x, y, z), head(x, y, z)))
    await rest(); const l = leaves(), g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(l.pos, 3)); g.setAttribute('aAt', new THREE.BufferAttribute(l.at, 3)); g.setAttribute('aLeaf', new THREE.BufferAttribute(l.leaf, 3)); g.setIndex(new THREE.BufferAttribute(l.index, 1)); g.computeVertexNormals()
    this.head.add(this.mesh(whole(h), this.pearl('head')))
    this.trunk.add(this.mesh(whole(b), this.pearl('trunk')), this.mesh(g, this.pearl('leaf')), this.thread())
    this.built.to = 1
  }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material) { const o = new THREE.Mesh(g, m); o.frustumCulled = false; return o }

  /** Glazed like the inside of a shell. The same skin for all three parts; what differs is how it comes apart. */
  private pearl(part: 'head' | 'trunk' | 'leaf') {
    const m = new THREE.MeshPhysicalMaterial({ color: 0xdfe5ec, roughness: 0.34, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.16, iridescence: 0.55, iridescenceIOR: 1.45, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 420, envMap: this.env, side: part === 'leaf' ? THREE.FrontSide : THREE.DoubleSide, alphaToCoverage: part !== 'leaf' })
    this.mats.push(m)
    m.defines = { ...m.defines, [part.toUpperCase()]: '' }
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, this.u)
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
uniform float uTime,uLoose,uLevel,uSpeed,uOpen,uGone,uUp,uNear; varying vec3 vO; varying float vOpen,vR,vTurn;
#ifdef LEAF
attribute vec3 aAt,aLeaf;
mat3 lean(float a,float b){ float c=cos(a),s=sin(a),d=cos(b),e=sin(b); return mat3(1.0,0.0,0.0,0.0,c,s,0.0,-s,c)*mat3(d,e,0.0,-e,d,0.0,0.0,0.0,1.0); }
#else
attribute float aOpen;
#endif`).replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
#ifdef LEAF
  float turn=aLeaf.x, side=aLeaf.z, ph=turn*7.0+side*2.1, free=turn*(0.35+0.65*uLoose)+uLoose*0.25;
  // Each leaf arrives in its own time, the lowest first, and leaves in the same order.
  float come=smoothstep(0.0,0.34,uUp*1.34-(side==0.0?1.0-turn:1.35-turn*0.6)*0.72), leave=smoothstep(0.0,0.3,uGone*1.3-(1.0-turn)), here=come*(1.0-leave);
  mat3 R=lean(0.13*free*sin(uTime*0.7-ph)+(1.0-here)*0.9, 0.11*free*cos(uTime*0.55-ph*1.3)-(1.0-here)*0.7*sin(ph*5.0));
  objectNormal=R*objectNormal;
#endif`).replace('#include <begin_vertex>', `#include <begin_vertex>
  vO=position; vR=1.0; vTurn=0.0; vOpen=1.0;
#ifdef LEAF
  float beat=uLevel*sin(uTime*9.0+aAt.y*1.6)*0.10+0.03*sin(uTime*1.3+aAt.y*0.8);
  transformed=aAt+R*((position-aAt)*here*(1.0+beat*(0.4+turn)))+vec3(0.10*free*sin(uTime*0.6-ph),0.22*uLoose*sin(uTime*1.1-ph*2.0)*turn,0.10*free*cos(uTime*0.5-ph));
  transformed+=(1.0-here)*vec3(sin(ph*9.0)*1.6,1.4-2.8*come,cos(ph*9.0)*1.6);
  vR=aLeaf.y; vTurn=turn; vOpen=mix(0.55,1.0,smoothstep(0.3,1.0,vR))*here;
#else
  vOpen=aOpen;
#endif
#ifdef HEAD
  // Opening, the skin of the face lifts off a little before it is gone.
  transformed+=normal*0.07*sin(3.14159*clamp(uOpen,0.0,1.0))*smoothstep(0.0,0.5,position.z);
#endif`)
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform vec3 uHue; uniform vec2 uGaze; uniform float uTime,uLoose,uLevel,uOpen,uGone,uUp,uNear,uOn,uEye,uBlink,uWide,uTalk; varying vec3 vO; varying float vOpen,vR,vTurn;
float gCut=0.0;
/** How much of itself the body has gathered here: 1 smooth and whole, 0 nothing. */
float gathered(vec3 p){
#ifdef HEAD
  float up=mix(-1.3,1.5,uUp), s=1.0-smoothstep(up-0.5,up,p.y);
  // Deep in thought, the crown comes loose.
  s=min(s,1.0-0.62*smoothstep(0.4,1.0,uLoose)*smoothstep(0.30,0.80,p.y+0.05*sin(uTime*1.3+p.x*4.0)));
  // The face opens from the middle outwards, like a curtain of thin blinds.
  float d=length((p.xy-vec2(0.0,-0.05))/vec2(0.45,0.66)), front=gl_FrontFacing?smoothstep(-0.10,0.22,p.z):smoothstep(0.12,0.34,p.z), o=uOpen*1.42;
  return min(s,1.0-front*smoothstep(d-0.10,d+0.50,o));
#else
  float up=mix(-8.4,0.4,uUp), s=1.0-smoothstep(up-1.6,up,p.y), arm=step(1.5,abs(p.x)), end=mix(${f(HIP)},${f(ELBOW)},arm);
  s=min(s,mix(0.62,1.0,smoothstep(end,end+1.5-0.4*arm,p.y))-uLoose*0.30*smoothstep(-2.6,-4.6,p.y));
  float low=mix(-8.8,-1.6,uGone); s=min(s,smoothstep(low,low+1.8,p.y));
  s=min(s,mix(1.0,1.0-smoothstep(0.42,1.35,length(p.xz)),smoothstep(0.55,1.0,uGone)));
  return p.y<end?0.0:s;
#endif
}`).replace('#include <map_fragment>', `#include <map_fragment>
#ifndef LEAF
  float s=gathered(vO); if(s<=0.02) discard;
#ifdef HEAD
  float y=vO.y/${f(THIN)}+0.15*sin(vO.x*3.0);
#else
  float y=(vO.y-(${f(HIP)}))/${f(STEP)};
#endif
  float e=fwidth(y), q=abs(fract(y)-0.5), gap=s*0.5;
  // Too fine to be seen one by one: the same amount of skin, evenly.
  float a=s>0.985?1.0:mix(smoothstep(gap+e*0.5,gap-e*0.5,q),s,smoothstep(0.35,0.7,e));
  if(a<0.12) discard; diffuseColor.a=a;
  gCut=(1.0-smoothstep(0.75,0.985,s))*smoothstep(gap-0.16-e,gap,q);
#endif
  diffuseColor.rgb*=mix(vec3(0.34,0.40,0.50),vec3(1.0),vOpen);`).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  vec3 lit=mix(uHue,vec3(1.0),0.35);
#ifdef LEAF
  // Light runs down the axis and falls on the leaves from between them.
  totalEmissiveRadiance+=lit*(exp(-vR*vR*7.0)*1.3+0.16*(1.0-vR))*(0.55+0.45*vTurn+1.2*uLevel)*(0.8+0.2*sin(uTime*1.4+vTurn*9.0))*vOpen;
#else
  totalEmissiveRadiance+=lit*gCut*(0.45+0.8*uLevel);
  if(!gl_FrontFacing){ diffuseColor.rgb*=0.05; float in_=abs(fract(y*0.5)-0.5), w_=fwidth(y)*0.5; totalEmissiveRadiance+=uHue*(0.035+0.05*uLevel+0.30*smoothstep(0.05+w_,0.05,in_)*(0.4+0.6*sin(vO.y*5.0-uTime*1.2)*sin(vO.y*5.0-uTime*1.2))); }
#endif
#ifdef HEAD
  if(gl_FrontFacing&&vO.z>0.0){
    // Two lights under the skin. They are the whole face: they look, blink, grow round when it listens.
    vec2 g=vec2(abs(vO.x-uGaze.x)-0.212,vO.y-0.01-uGaze.y); g.y+=g.x*0.05;
    vec2 r=vec2(0.082-0.014*uWide,(0.026+0.030*uWide)*uBlink+0.003); float d=length(g/r), w=fwidth(d);
    float eye=smoothstep(1.0+w,0.55-w,d), glow=exp(-dot(g/vec2(0.17,0.11),g/vec2(0.17,0.11)))*0.22;
    totalEmissiveRadiance+=(mix(uHue,vec3(1.0),0.72)*eye*1.25+uHue*glow)*uEye;
    // No mouth; when it speaks, light moves where the words come from.
    vec2 k=(vO.xy-vec2(0.0,-0.40))/vec2(0.10+0.10*uLevel,0.022+0.040*uLevel);
    totalEmissiveRadiance+=lit*exp(-dot(k,k))*uLevel*0.75*uTalk*uOn*(1.0-uOpen);
  }
#endif`)
      // The inside does not shine, or it would look like the outside of something else.
      s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
  if(!gl_FrontFacing){ material.clearcoat=0.0; material.iridescence=0.0; material.roughness=1.0; }`)
    }
    m.customProgramCacheKey = () => 'being-' + part
    return m
  }

  /** The light on which the leaves are strung. */
  private thread() {
    const t = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(TAIL.map(p => V(p[0], p[1], p[2] / 1.22))), 40, 0.05, 8)
    return this.mesh(t, new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying float vT; void main(){ vT=uv.x; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uHue; uniform float uTime,uGone,uUp,uLevel; varying float vT;
void main(){ float run=pow(0.5+0.5*sin(vT*16.0+uTime*1.7),6.0); gl_FragColor=vec4(mix(uHue,vec3(1.0),0.3)*(0.7+0.9*run+uLevel)*smoothstep(1.0,0.8,vT)*smoothstep(0.16,0.42,vT)*smoothstep(0.0,0.4,uUp)*smoothstep(0.3,0.0,uGone),1.0); }` }))
  }
  /** One thin circle around the head: its voice. It lies behind the back of the head, or it would cut through. */
  private ring() {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vP; void main(){ vP=position.xy*1.62; vec4 m=modelViewMatrix*vec4(0.0,0.0,0.0,1.0); m.xy+=vP; m.z-=0.92; gl_Position=projectionMatrix*m; }',
      fragmentShader: `uniform vec3 uHue; uniform float uTime,uSpeed,uLevel,uOn,uFocus,uApart; varying vec2 vP;
float line(float d,float w){ float e=fwidth(d); return smoothstep(w+e,w,abs(d)); }
void main(){ float d=length(vP); if(d>1.6) discard; float a=atan(vP.y,vP.x), t=uSpeed;
  float wave=sin(a*5.0+uTime*3.1)*0.5+sin(a*8.0-uTime*4.3)*0.3+sin(a*13.0+uTime*6.1)*0.2;
  float one=line(d-1.24-wave*0.10*uLevel,0.0035)*(0.35+0.65*smoothstep(-0.6,1.0,sin(a+t*0.7)));
  float two=line(d-1.30+wave*0.07*uLevel,0.002)*smoothstep(0.0,1.0,sin(a*1.0-t*0.5+2.0))*0.7;
  gl_FragColor=vec4(uHue*(one+two)*0.8*uOn*mix(1.0,0.45,max(uFocus,uApart*0.7))+mix(uHue,vec3(1.0),0.25)*exp(-d*d*1.5)*0.16*uOn*smoothstep(1.6,0.9,d),1.0); }` }))
    m.frustumCulled = false; m.renderOrder = 1
    return m
  }
  /** Behind the face: a calm light. */
  private light() {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vP; void main(){ vP=uv*2.0-1.0; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uHue; uniform float uTime,uLevel,uOpen; varying vec2 vP;
void main(){ float d=length(vP), a=atan(vP.y,vP.x); if(d>1.0) discard;
  float w=0.5+0.5*sin(d*(16.0+4.0*sin(a*2.0+uTime*0.3))-uTime*1.6-uLevel*4.0);
  gl_FragColor=vec4((uHue*(exp(-d*d*4.5)*0.7+w*w*w*0.22*exp(-d*2.0))+vec3(1.0)*exp(-d*d*38.0)*(0.7+uLevel))*uOpen*smoothstep(1.0,0.6,d),1.0); }` }))
    m.position.set(0, 0, 0.1)
    return m
  }

  /** Gather again, from the lowest leaf up to the eyes. */
  assemble(yaw: number) { this.built.jump(0); this.built.to = 1; this.open.jump(0); this.power.jump(0); this.facing.jump(yaw); this.begun = this.lit = this.raised = false }
  setVoice(v: Voice) { this.voice = v }
  setLevel(v: number) { this.level = clamp(v) }
  /** Cast metal: one even gold; the features are cut into it, not painted on. */
  private gilded(map: THREE.Texture, blinds: string) {
    const m = new THREE.MeshPhysicalMaterial({ color: 0xe9a94a, metalness: 1, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.3, envMap: this.env, envMapIntensity: 0.85, map, bumpMap: map, bumpScale: 2.5, side: THREE.DoubleSide, alphaToCoverage: true })
    m.onBeforeCompile = s => {
      s.uniforms.uOpen = this.u.uOpen
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vY=position.y;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uOpen; varying float vY;${blinds}`)
        .replace('#include <map_fragment>', `vec4 cut=texture2D(map,vMapUv); float a=blinds(vY,cut.g), skin=smoothstep(0.08,0.52,cut.r); if(a<0.12) discard;
  diffuseColor.a=a; diffuseColor.rgb*=mix(vec3(0.13,0.075,0.05),vec3(1.0),skin);`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal=normalize(mix(normal,normalize(normalize(vViewPosition)+vec3(-0.2,0.3,0.0)),cut.b*0.8));')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor=mix(0.62,roughnessFactor,skin);')
    }
    return m
  }
  setFace(f: Face | null, look: Look) {
    if (this.face) {
      const m = this.face.material as THREE.Material & { map?: THREE.Texture | null; uniforms?: { uMap: { value: THREE.Texture } } }
      this.inside.remove(this.face); this.face.geometry.dispose(); m.map?.dispose(); m.uniforms?.uMap.value.dispose(); m.dispose(); this.face = null
    }
    this.core.visible = !f
    if (!f) return
    const half = refine(f.pos, f.uv, f.tri), fine = refine(half.pos, half.uv, half.tri), g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(fine.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(fine.uv, 2)); g.setIndex(fine.tri)
    g.computeVertexNormals()
    // Whichever way round the net is listed, the nose must point outwards.
    if (g.attributes.normal.getZ(1) < 0) { g.setIndex(fine.tri.map((_, i, t) => t[i - i % 3 + 2 - i % 3])); g.computeVertexNormals() }
    let front = 0
    for (let i = 2; i < fine.pos.length; i += 3) front = Math.max(front, fine.pos[i])
    // Nothing to see until the picture is ready, a moment later.
    const c = document.createElement('canvas'); c.width = c.height = 1
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.NoColorSpace; map.anisotropy = 4
    // Towards its outline the face comes apart into the same thin blinds as the shell around it.
    const blinds = `
float blinds(float y,float deep){ float s=smoothstep(0.02,0.85,deep)*smoothstep(0.1,0.8,uOpen), q=abs(fract(y/${THIN.toFixed(3)})-0.5), e=fwidth(y/${THIN.toFixed(3)}); return s>0.985?1.0:mix(smoothstep(s*0.5+e*0.5,s*0.5-e*0.5,q),s,smoothstep(0.35,0.7,e)); }`
    const m = look === 'gold' ? this.gilded(map, blinds) : new THREE.ShaderMaterial({ uniforms: { ...this.u, uMap: { value: map } }, side: THREE.DoubleSide, alphaToCoverage: true,
      vertexShader: 'varying vec2 vUv; varying vec3 vN,vE; varying float vY; void main(){ vUv=uv; vec4 m=modelViewMatrix*vec4(position,1.0); vN=normalMatrix*normal; vE=-m.xyz; vY=position.y; gl_Position=projectionMatrix*m; }',
      fragmentShader: `uniform sampler2D uMap; uniform vec3 uHue; uniform float uTime,uLevel,uOpen; varying vec2 vUv; varying vec3 vN,vE; varying float vY;${blinds}
void main(){ vec4 t=texture2D(uMap,vUv); float a=blinds(vY,t.g); if(a<0.12) discard;
  vec3 n=normalize(vN)*(gl_FrontFacing?1.0:-1.0), e=normalize(vE);
  // The lids are a fold in the net: there the picture tells more than the shape.
  n=normalize(mix(n,normalize(e+vec3(-0.25,0.35,0.0)),t.b*0.85));
  // The light is ours, not the photo's: a soft key from above, a cool one from the side, a bright outline.
  float key=max(0.0,dot(n,normalize(vec3(-0.45,0.62,0.64)))), side=max(0.0,dot(n,normalize(vec3(0.95,0.1,0.25)))), rim=pow(1.0-max(0.0,dot(n,e)),2.6), shine=pow(max(0.0,dot(reflect(-e,n),normalize(vec3(-0.35,0.55,0.76)))),22.0);
  float skin=smoothstep(0.02,0.56,t.r), glint=smoothstep(0.58,0.85,t.r)*(1.0+t.b), wave=exp(-pow((fract(vY*0.5-uTime*0.09)-0.5)*22.0,2.0));
  vec3 deep=uHue*uHue*0.03, mid=uHue*0.26, high=mix(uHue,vec3(1.0),0.60)*0.72;
  float l=(0.03+0.95*key*key*key+0.16*side)*mix(0.10,1.0,skin)*(1.0-0.35*t.b);
  vec3 c=mix(mix(deep,mid,smoothstep(0.0,0.40,l)),high,smoothstep(0.30,0.95,l));
  c+=high*(shine*0.28*skin+glint*0.18)+uHue*(rim*0.55+wave*0.12);
  c*=(0.93+0.07*sin(vY*260.0))*(1.0+0.30*uLevel);
  gl_FragColor=vec4(c,a); }` })
    this.face = new THREE.Mesh(g, m); this.face.frustumCulled = false
    this.face.position.set(0, 0.05, 0.50 - front); this.inside.add(this.face)
    const mine = this.face
    void plate(f).then(img => { if (this.face === mine) { map.image = img; map.dispose(); map.needsUpdate = true } }).catch(() => {})
  }

  /** `aim`: -1..1, where the pointer is; the eyes go there first, the head follows a little. `yaw`: where the viewer stands; the head turns there in its own time. */
  update(dt: number, calm: boolean, aim: { x: number; y: number }, yaw: number, cam: THREE.Camera) {
    const u = this.u, step = (s: Spring, w = s.w) => calm ? (s.jump(s.to), s.x) : s.step(dt, w), time = u.uTime.value, level = this.level, v = this.voice
    const b = step(this.built), up = smooth(b / 0.92), on = smooth((b - 0.86) / 0.13), raise = (this.up || this.tree.apart.to > 0.5) && b > 0.98
    this.open.to = raise ? 1 : 0
    const k = step(this.open)
    if (!this.begun && b > 0.02) { this.begun = true; if (!calm) this.oncue('assemble') }
    if (!this.lit && on > 0.4) { this.lit = true; this.oncue('power') }
    if (raise !== this.raised) { this.raised = raise; this.oncue(raise ? 'visor-up' : 'visor-down') }
    // Listening it pulls itself together, thinking it lets go.
    this.loose.to = { idle: 0.22, listen: 0, think: 1, speak: 0.35 }[v]; this.wide.to = { idle: 0.25, listen: 1, think: -0.35, speak: 0.45 }[v]
    this.power.to = { idle: 1 + 0.08 * Math.sin(time * 1.3), listen: 1.15 + 0.4 * level, think: 0.95 + 0.25 * Math.sin(time * 3), speak: 1 + 0.6 * level }[v] * on
    this.turn.to = calm ? 0 : v === 'think' ? 4 : 1
    u.uLoose.value = step(this.loose); u.uWide.value = step(this.wide); u.uTalk.value += ((v === 'speak' ? 1 : 0) - u.uTalk.value) * Math.min(1, dt * 6); u.uEye.value = step(this.power, 12) * (1 - smooth(k * 2.5)); u.uSpeed.value += step(this.turn) * dt
    u.uLevel.value += (level - u.uLevel.value) * Math.min(1, dt * 16); u.uOpen.value = k; u.uUp.value = b > 0.995 ? 1 : up
    u.uOn.value = on * u.uFade.value * smooth((this.near - 0.7) / 0.3); u.uBlink.value = calm ? 1 : this.lids(dt)
    this.inside.visible = k > 0.01
    // Standing, the body keeps its place and only the head looks round; close up all of it faces the viewer.
    const still = 0.16 + (yaw - 0.16) * smooth((this.near - 0.25) / 0.6), away = Math.atan2(Math.sin(yaw - still), Math.cos(yaw - still)), think = v === 'think' && !calm
    this.facing.to = still + Math.min(0.95, Math.max(-0.95, away)) * (Math.abs(away) > 2.2 ? 0 : 1)
    this.look.x.to = calm ? 0 : think ? 0.16 * Math.sin(time * 0.5) : aim.x * 0.24; this.look.y.to = calm ? 0 : think ? -0.13 : aim.y * 0.12; this.tilt.to = v === 'listen' && !calm ? 0.09 : 0
    const x = step(this.look.x), y = step(this.look.y), hang = calm ? 0 : Math.sin(time * 0.8)
    u.uGaze.value.set(clamp(this.look.x.to * 1.5 - x * 1.1, -0.055, 0.055), clamp(-(this.look.y.to * 1.5 - y * 1.1), -0.035, 0.035))
    this.trunk.rotation.y = still; this.trunk.position.y = 0.05 * hang * (1 - this.near)
    this.head.rotation.set(y, step(this.facing) + x, step(this.tilt), 'YXZ'); this.head.position.y = calm ? 0 : 0.016 * Math.sin(time * 0.8 - 0.6) + 0.05 * hang * (1 - this.near)
    this.halo.quaternion.copy(cam.quaternion)
    this.stand()
  }

  /** Blinks come at uneven times, now and then two together. */
  private lids(dt: number) {
    const b = this.blink; b.at -= dt
    if (b.at < -0.2) { b.twice = !b.twice && Math.random() < 0.2; b.at = b.twice ? 0.08 : 2.2 + Math.random() * 4 }
    return b.at < 0 ? Math.abs(1 + b.at * 10) : 1
  }

  /** Between hanging above the shore and filling the picture. */
  private stand() {
    const k = this.near, size = TALL * (SIZE / TALL) ** k, far = 1 - k, mid = -6.6 * far
    this.whole.scale.setScalar(size); this.whole.position.y = (GROUND + 0.02 - FLOOR * TALL - HEART) * far; this.halo.position.y = this.whole.position.y
    this.u.uNear.value = k; this.u.uGone.value = smooth((k - 0.45) / 0.5)
    for (const m of this.mats) m.envMapIntensity = 0.52 - 0.16 * far
    for (const l of [this.key, this.dusk, this.cold]) l.target.position.set(0, mid, 0)
    this.key.position.set(-9, mid + 11, 13); this.dusk.position.set(-14, mid + 3, -12); this.cold.position.set(12, mid + 8, -7)
    this.key.intensity = 1.25 - 0.4 * far; this.dusk.intensity = 0.7 + 1.6 * far; this.cold.intensity = 1.0
  }
}

function whole(s: Skin) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(s.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(s.normal, 3)); g.setAttribute('aOpen', new THREE.BufferAttribute(s.open, 1)); g.setIndex(new THREE.BufferAttribute(s.index, 1))
  return g
}

/** Soft boxes around it, the way porcelain is photographed: a glaze is only seen by what it reflects. */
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
