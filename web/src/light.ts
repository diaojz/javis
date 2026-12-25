import * as THREE from 'three'

/** The one strong light: a high moon at the viewer's left. */
export const KEY = new THREE.Vector3(-0.60, 0.70, 0.42).normalize()
const HALF = 3.3, FAR = 9, TOP = 512, v = (a: THREE.Vector3) => `vec3(${a.toArray().map(n => n.toFixed(4)).join(',')})`

/** What stands between a point and the open sky, seen from straight above. Cheap enough for every corner of a leaf. */
export const SKY = /* glsl */`
uniform highp sampler2D uTop; uniform mat4 uTopM;
float sky(vec3 p){ vec3 q=(uTopM*vec4(p,1.0)).xyz*0.5+0.5; float s=0.0;
  for(int i=0;i<12;i++){ float a=float(i)*2.39996, r=sqrt((float(i)+0.5)/12.0)*${(0.42 / HALF / 2).toFixed(4)}; float over=(q.z-textureLod(uTop,q.xy+vec2(cos(a),sin(a))*r,0.0).r)*${FAR.toFixed(1)}-0.05; s+=over>0.0?exp(-over*0.55)*smoothstep(0.0,0.10,over):0.0; }
  return 1.0-0.90*s/12.0; }`
/** How much of the moon arrives, with a soft edge. */
export const SHADE = /* glsl */`
uniform highp sampler2DShadow uKey; uniform mat4 uKeyM; const vec3 KEY=${v(KEY)};
float moonlit(vec3 p, float soft, float bias){ vec3 q=(uKeyM*vec4(p,1.0)).xyz*0.5+0.5; q.z-=bias/${FAR.toFixed(1)}; float s=0.0;
  for(int i=0;i<8;i++){ float a=float(i)*2.39996, r=sqrt((float(i)+0.5)/8.0)*soft/${(HALF * 2).toFixed(2)}; s+=texture(uKey,vec3(q.xy+vec2(cos(a),sin(a))*r,q.z)); }
  return s/8.0; }`

/** Draws what stands in the light twice, from the moon and from above. */
export class Shadows {
  private key: THREE.WebGLRenderTarget; private top: THREE.WebGLRenderTarget
  private moon = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0, FAR); private zenith = new THREE.OrthographicCamera(-HALF, HALF, HALF, -HALF, 0, FAR)
  private n = 0; private every = 1; private made = false
  constructor(private u: Record<string, THREE.IUniform>) {
    const target = (size: number) => { const t = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true }); t.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); return t }
    this.key = target(2048); this.top = target(TOP)
    const d = this.key.depthTexture!; d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter
    this.moon.position.copy(KEY).multiplyScalar(FAR / 2); this.moon.lookAt(0, 0, 0)
    this.zenith.position.set(0, FAR / 2, 0); this.zenith.up.set(0, 0, 1); this.zenith.lookAt(0, 0, 0)
    for (const [c, k] of [[this.moon, 'uKeyM'], [this.zenith, 'uTopM']] as const) { c.updateMatrixWorld(); u[k].value = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse) }
    u.uKey.value = d; u.uTop.value = this.top.depthTexture
  }
  set(size: number, every: number) { this.every = every; this.n = 0; if (this.key.width !== size) { this.key.setSize(size, size); this.made = false } }
  /** Before the tree stands nothing casts a shadow, but the ground already asks for one: without a depth texture behind `uKey` the GPU refuses to draw the ground at all. */
  ready(gl: THREE.WebGLRenderer) {
    if (this.made) return
    const old = gl.getRenderTarget(); for (const t of [this.key, this.top]) { gl.setRenderTarget(t); gl.clear() } gl.setRenderTarget(old); this.made = true
  }
  draw(gl: THREE.WebGLRenderer, casts: THREE.Scene, eye: THREE.Vector3) {
    const old = gl.getRenderTarget(), n = this.n++
    this.u.uSeer.value.copy(eye)
    if (n % this.every === 0) { gl.setRenderTarget(this.key); gl.clear(); gl.render(casts, this.moon) }
    if (n % (this.every * 5) === 0) { gl.setRenderTarget(this.top); gl.clear(); gl.render(casts, this.zenith) }
    gl.setRenderTarget(old)
  }
}
