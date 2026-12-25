/** Mist around the tree itself, on a thin canvas over the sky. It is dense where nothing is clear yet and draws back with every answer. */
const VERT = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.0-1.0,0.0,1.0); }`
const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime,uMist,uWarm,uBreath,uAt; out vec4 o;
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
const mat2 M=mat2(0.80,0.60,-0.60,0.80);
float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=M*p*2.03+7.1; a*=0.5; } return s; }
void main(){
  vec2 uv=(gl_FragCoord.xy-0.5*uRes)/uRes.y; uv.x-=uAt; float t=uTime;
  float a=fbm(uv*vec2(1.3,2.6)+vec2(t*0.018,t*0.004)), b=fbm(uv*vec2(2.1,4.2)+vec2(-t*0.030,5.0)+a*0.9);
  // It lies on the water and hangs around the crown; the trunk, where the voice comes from, stays the clearest.
  float low=smoothstep(0.02,-0.42,uv.y), ring=smoothstep(0.16,0.80,length(uv*vec2(0.80,1.0)));
  float d=(0.20+0.85*ring+0.80*low)*smoothstep(0.20,0.66,0.45*a+0.65*b)*uMist*(1.0+0.12*uBreath);
  vec3 c=mix(vec3(0.40,0.53,0.60),vec3(0.62,0.42,0.25),uWarm)*(0.55+0.75*a);
  d=clamp(d,0.0,0.82)+(hash(gl_FragCoord.xy)-0.5)/255.0*step(0.004,d); o=vec4(c*d,d); }`
type Knob = 'mist' | 'warm' | 'breath'

export class Veil {
  readonly canvas = document.createElement('canvas')
  /** Where the tree stands, from the middle, in heights: beside the conversation, not behind it. */
  at = 0
  private gl: WebGL2RenderingContext | null; private u: Record<string, WebGLUniformLocation | null> = {}
  private now = { mist: 0, warm: 0, breath: 0 }; private to = { ...this.now }
  private raf = 0; private last = 0; private t = 40
  constructor(private calm: () => boolean) {
    this.canvas.className = 'veil'; this.canvas.setAttribute('aria-hidden', 'true')
    const gl = this.gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'high-performance' })
    if (!gl) return                                     // without it the conversation is the same, only the air is clear
    const p = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s) }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(p)); this.gl = null; return }
    gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray())
    for (const n of ['uRes', 'uTime', 'uMist', 'uWarm', 'uBreath', 'uAt']) this.u[n] = gl.getUniformLocation(p, n)
  }
  set(k: Knob, v: number) { this.to[k] = v; if (this.gl && !this.raf) { this.last = 0; this.raf = requestAnimationFrame(this.frame) } }
  private frame = (now: number) => {
    const ms = this.last ? now - this.last : 33
    if (ms < 30) { this.raf = requestAnimationFrame(this.frame); return }      // it drifts slowly: thirty pictures are plenty
    this.last = now
    const calm = this.calm(), dt = Math.min(0.1, ms / 1000), { gl, u, canvas: c } = this
    if (!calm) this.t += dt
    for (const k of ['mist', 'warm', 'breath'] as Knob[]) this.now[k] += (this.to[k] - this.now[k]) * (calm ? 1 : 1 - Math.exp(-dt * (k === 'mist' ? 0.9 : 1.4)))
    const w = Math.round(innerWidth * 0.5), h = Math.round(innerHeight * 0.5), gone = this.to.mist === 0 && this.now.mist < 0.004
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; gl!.viewport(0, 0, w, h) }
    gl!.uniform2f(u.uRes, w, h); gl!.uniform1f(u.uTime, this.t); gl!.uniform1f(u.uMist, gone ? 0 : this.now.mist); gl!.uniform1f(u.uWarm, this.now.warm); gl!.uniform1f(u.uAt, this.at)
    gl!.uniform1f(u.uBreath, this.now.breath * Math.sin(this.t * 1.6)); gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    const still = calm && Object.keys(this.to).every(k => this.now[k as Knob] === this.to[k as Knob])
    this.raf = gone || still ? 0 : requestAnimationFrame(this.frame)
  }
}
