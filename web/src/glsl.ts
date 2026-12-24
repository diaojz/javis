/** Shared GLSL. Everything that moves is computed here on the GPU from a few uniforms; the CPU only repeats star() for picking. */
export const DEPTH = 3.2, FLAT = 0.66, GROUND = -1.55, HEART = 0.16, ROOM = 0.78, LEN = 48
const f = (n: number) => n.toFixed(3)

export const LIB = /* glsl */`
uniform vec3 uW,uHue,uHue2,uCoral,uLamp; uniform vec4 uWave,uBloom; uniform vec2 uView;
uniform float uPulse,uTime,uDist,uFade,uFocus,uArrive,uQuery,uGrow,uApart,uOpen,uGlow,uPx,uScale,uWaveA,uForm;
uniform highp sampler2D uPath;
/** Wind, and the limbs that lift when the tree opens. Wood, twigs and leaves all go through this, so nothing ever comes apart. sway() in tree.ts repeats it. */
vec3 bend(vec3 p){
  if(uForm>0.5) return p;                                             // nothing grows around the helmet
  float h=p.y-${f(HEART)}, r=length(p.xz), far=smoothstep(0.30,2.30,r)*smoothstep(-0.90,0.60,p.y), up=uApart*smoothstep(0.35,1.50,p.y); vec3 o=p;
  p.xz*=1.0+uOpen*0.10*exp(-h*h*16.0)*smoothstep(0.75,0.30,r)+0.13*up; p.y+=0.26*up;
  p.x+=0.016*far*sin(uTime*0.41+o.z*1.1+o.y); p.y+=0.024*far*sin(uTime*0.62+o.x*1.3+o.z*0.9); p.z+=0.014*far*cos(uTime*0.37+o.x*0.9);
  return p;
}
vec3 star(vec4 p, vec3 isle){
  float c=cos(uW.x), s=sin(uW.x); p.xw=vec2(c*p.x-s*p.w, s*p.x+c*p.w);
  c=cos(uW.y); s=sin(uW.y); p.yw=vec2(c*p.y-s*p.w, s*p.y+c*p.w);
  c=cos(uW.z); s=sin(uW.z); p.zw=vec2(c*p.z-s*p.w, s*p.z+c*p.w);
  vec3 q=p.xyz*(${f(DEPTH)}/max(${f(DEPTH)}-p.w, 1.0));
  if(uForm>0.5){ isle.xz*=1.0+uApart*0.30; isle.y+=uApart*0.10; }
  q=bend(isle+vec3(q.x, q.y*${f(FLAT)}, q.z));
  // Around the memory being touched the others open like petals: the closer, the further they step aside.
  vec3 o=q-uBloom.xyz; float l=length(o)/${f(ROOM)};
  return l<1.0?uBloom.xyz+o*(1.0+uBloom.w)/(1.0+uBloom.w*l):q;
}
vec3 path(float row, float s){
  float x=clamp(s,0.0,1.0)*${f(LEN - 1)}; int i=min(int(x),${LEN - 2});
  return mix(texelFetch(uPath,ivec2(i,int(row)),0).xyz, texelFetch(uPath,ivec2(i+1,int(row)),0).xyz, x-float(i));
}
/** Around 守汐: the way from a memory to the collar under the helmet. */
vec3 course(vec3 from, vec3 limb, float seed, float row, float arm, float s){
  if(s<0.3) return mix(from,limb,s/0.3);
  if(s<0.85) return mix(limb,path(row,(s-0.3)/0.55),smoothstep(0.3,0.46,s));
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
