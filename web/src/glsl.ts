/** Shared GLSL. Everything that moves is computed here on the GPU from a few uniforms; the CPU only repeats star() for picking. */
export const DEPTH = 3.2, FLAT = 0.66, GROUND = -1.55, HEART = 0.16, ROOM = 0.78, LEN = 48, PTS = 56
const f = (n: number) => n.toFixed(3)

export const LIB = /* glsl */`
uniform vec3 uW,uHue,uHue2,uCoral; uniform vec4 uWave,uBloom; uniform vec2 uView;
uniform float uPulse,uTime,uDist,uFade,uFocus,uArrive,uQuery,uGrow,uApart,uOpen,uGlow,uPx,uScale,uWaveA,uForm;
uniform highp sampler2D uPath;
/** The whole tree breathes: the hollow around the heart opens, the crown lifts apart, wind moves the top. */
vec3 bend(vec3 p){
  if(uForm>0.5) return p;                                             // nothing grows around the helmet
  float h=p.y-${f(HEART)}, r=length(p.xz), g=exp(-h*h*11.0)*smoothstep(0.75,0.25,r);
  vec2 eye=normalize(cameraPosition.xz+vec2(1e-4)); float front=dot(p.xz,eye), side=p.x*eye.y-p.z*eye.x;
  p.xz*=1.0+uOpen*0.45*g;                                             // the hollow, and the curtain that parts towards the viewer
  p.xz+=vec2(eye.y,-eye.x)*(side<0.0?-1.0:1.0)*g*smoothstep(-0.02,0.12,front)*smoothstep(0.20,0.0,abs(side))*(0.13+0.09*uOpen);
  float up=smoothstep(0.55,1.7,p.y);
  p.xz*=1.0+uApart*0.24*up; p.y+=uApart*0.20*up;
  p.x+=sin(uTime*0.45+p.z*0.9+p.y)*0.022*up; p.z+=cos(uTime*0.38+p.x*0.8)*0.018*up;
  return p;
}
vec3 star(vec4 p, vec3 isle){
  float c=cos(uW.x), s=sin(uW.x); p.xw=vec2(c*p.x-s*p.w, s*p.x+c*p.w);
  c=cos(uW.y); s=sin(uW.y); p.yw=vec2(c*p.y-s*p.w, s*p.y+c*p.w);
  c=cos(uW.z); s=sin(uW.z); p.zw=vec2(c*p.z-s*p.w, s*p.z+c*p.w);
  vec3 q=p.xyz*(${f(DEPTH)}/max(${f(DEPTH)}-p.w, 1.0));
  isle.xz*=1.0+uApart*0.30; isle.y+=uApart*0.10;
  q=isle+vec3(q.x, q.y*${f(FLAT)}, q.z);
  // Around the memory being touched the others open like petals: the closer, the further they step aside.
  vec3 o=q-uBloom.xyz; float l=length(o)/${f(ROOM)};
  return l<1.0?uBloom.xyz+o*(1.0+uBloom.w)/(1.0+uBloom.w*l):q;
}
/** A hanging strand: leaves the branch sideways, then gives in to gravity. */
vec3 hang(vec3 a, vec3 b, float t, float seed){
  if(uForm>0.5) return mix(a,b,t);
  vec3 c1=vec3(mix(a.xz,b.xz,0.7),mix(a.y,b.y,0.02)+0.06).xzy, c2=vec3(b.x,mix(b.y,a.y,0.52),b.z); float u=1.0-t;
  vec3 p=u*u*u*a+3.0*u*u*t*c1+3.0*u*t*t*c2+t*t*t*b;
  float w=sin(3.1416*t)*0.032; p.x+=w*sin(uTime*0.62+seed*6.3+t*2.6); p.z+=w*cos(uTime*0.51+seed*9.1+t*2.1);
  return p;
}
vec3 path(float row, float s){
  float x=clamp(s,0.0,1.0)*${f(LEN - 1)}; int i=min(int(x),${LEN - 2});
  return bend(mix(texelFetch(uPath,ivec2(i,int(row)),0).xyz, texelFetch(uPath,ivec2(i+1,int(row)),0).xyz, x-float(i)));
}
/** The way from a memory home. 0 = the spirit, .3 = its branch, .85 = the foot of the trunk, 1 = the root of its kind. */
vec3 course(vec3 from, vec3 limb, float seed, float row, float arm, float s){
  if(s<0.3) return hang(bend(limb),from,1.0-s/0.3,seed);
  if(s<0.85) return mix(bend(limb),path(row,(s-0.3)/0.55),smoothstep(0.3,0.46,s));
  return path(arm,(s-0.85)/0.15);
}
float haze(float z){ return clamp(1.14-(z-uDist)*0.17, 0.16, 1.2); }
/** A ring of light travelling through everything, started by a touch. */
float wave(vec3 p){ float d=(distance(p,uWave.xyz)-uWave.w)*3.2; return uWaveA*exp(-d*d); }
/** Offset a point sideways by a width in pixels, given the next point along the strand. */
vec4 ribbon(vec3 a, vec3 b, float side, float px){
  vec4 p=projectionMatrix*modelViewMatrix*vec4(a,1.0), q=projectionMatrix*modelViewMatrix*vec4(b,1.0);
  vec2 d=(q.xy/q.w-p.xy/p.w)*uView; d=length(d)>1e-5?normalize(d):vec2(1.0,0.0);
  p.xy+=vec2(-d.y,d.x)*side*px*uPx/uView*p.w; return p;
}`
export { f }
