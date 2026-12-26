import * as THREE from 'three'
import { SHADE } from './light'
import { f, GROUND } from './glsl'

/** 澜栖: the world the tree stands on. Everything here is made up: a sea world with wine-dark forests and a thin ring.
 *  One surface, one height function, from orbit down to the shore. Nothing is swapped on the way. */
export const NAME = '澜栖'
export const RADIUS = 2000, SEA = GROUND - 0.15
const H = 15, CLOUD = 30, AROUND = 1024
export const SUN = new THREE.Vector3(-0.40, -0.150, -0.90).normalize()
const AXIS = new THREE.Vector3(0.20, 0.660, 0.724).normalize()
const vec = (v: THREE.Vector3) => `vec3(${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)})`

/** Noise and terrain. q is measured from the place where the tree stands, so numbers stay small where the eye is close. */
const LAND = /* glsl */`
const float R=${f(RADIUS)}, SEA=${f(SEA)}, H=${f(H)}, HC=${f(CLOUD)};
const vec3 SUN=${vec(SUN)}, AXIS=${vec(AXIS)};
uniform highp sampler3D uNoise;
float h3(ivec3 p){ uvec3 q=uvec3(p)*uvec3(1597334673u,3812015801u,2798796415u); uint n=(q.x^q.y^q.z)*1597334673u; n^=n>>15; n*=2246822519u; n^=n>>13; return float(n>>8)*(1.0/16777215.0); }
/** Value in x, slope in yzw. */
vec4 nd(vec3 p){ vec3 i=floor(p), w=p-i; ivec3 k=ivec3(i); vec3 u=w*w*w*(w*(w*6.0-15.0)+10.0), du=30.0*w*w*(w*(w-2.0)+1.0);
  k&=63; vec4 A=texelFetch(uNoise,k,0), B=texelFetch(uNoise,ivec3(k.xy,(k.z+1)&63),0); float a=A.x, b=A.y, c=A.z, d=A.w, e=B.x, g=B.y, h=B.z, l=B.w;
  float k1=b-a, k2=c-a, k3=e-a, k4=a-b-c+d, k5=a-c-e+h, k6=a-b-e+g, k7=-a+b+c-d+e-g-h+l;
  return vec4(a+k1*u.x+k2*u.y+k3*u.z+k4*u.x*u.y+k5*u.y*u.z+k6*u.z*u.x+k7*u.x*u.y*u.z, du*vec3(k1+k4*u.y+k6*u.z+k7*u.y*u.z, k2+k5*u.z+k4*u.x+k7*u.z*u.x, k3+k6*u.x+k5*u.y+k7*u.x*u.y)); }
float ns(vec3 p){ return nd(p).x; }
const mat3 TURN=mat3(0.00,0.80,0.60,-0.80,0.36,-0.48,-0.60,-0.48,0.64);
/** Height over the sea in x, slope in yzw. Details finer than the eye can see from here are left out: \`foot\` is the size of a pixel on the ground. */
vec4 land(vec3 q, float foot){
  float r=length(q);
  vec3 w=q+vec3(ns(q/610.0+3.1),ns(q/610.0+17.7),ns(q/610.0+41.3))*260.0-130.0;
  vec4 a=nd(w/980.0+vec3(5.3,1.7,9.2)), b=nd(TURN*w/430.0+7.7), c=nd(w/185.0+2.9);
  float e=0.56*a.x+0.29*b.x+0.15*c.x-0.525, here=exp(-r*r/(430.0*430.0));
  e=mix(e,0.018+0.06*(b.x-0.5),here*0.92);
  float h=e*58.0, m=mix(smoothstep(-0.05,0.13,e),0.62,here*0.9);
  vec3 g=(0.56*a.yzw/980.0+0.29*(b.yzw*TURN)/430.0+0.15*c.yzw/185.0)*58.0*(1.0-here*0.8), sl=vec3(0.0);
  float lam=150.0, amp=17.0*m, off=0.40*amp; vec3 p=w; h-=off*1.25; mat3 back=mat3(1.0);
  for(int i=0;i<10;i++){ float seen=smoothstep(1.4,3.6,lam/foot); if(seen<=0.0) break;
    vec4 n=nd(p/lam+float(i)*3.7); float s=n.x*2.0-1.0, rg=1.0-abs(s); vec3 d=-2.0*sign(s)*n.yzw*2.0*rg/lam*back; sl+=d*lam*0.055;
    float k=amp*seen/(1.0+dot(sl,sl)*0.9); h+=k*rg*rg; g+=k*d; p=TURN*p; back=TURN*back; lam*=0.49; amp*=0.47; }
  // The lagoon, and the low island in the middle of it.
  float open=smoothstep(26.0,64.0,r+14.0*(ns(q/19.0+8.0)-0.5)); h=mix(-1.9,h,open); g*=open;
  if(r<14.0){ float edge=r+2.2*(ns(q*0.42+3.0)-0.5)+0.9*(ns(q*1.3+5.0)-0.5), t=smoothstep(3.7,7.2,edge); vec4 n=nd(q*1.9);
    h=mix(0.085+0.05*(n.x-0.5)*smoothstep(1.2,3.0,r),h,t); g+=vec3(q.x,0.0,q.z)/max(r,0.1)*-0.9*t*(1.0-t)+n.yzw*0.05*(1.0-t); }
  return vec4(h,g);
}`

/** Air, clouds, ring, stars. Used by the sky, by the ground seen through the air, and by the water that mirrors both. */
const AIR = /* glsl */`
uniform float uTime,uSky,uAlt,uStars,uGlimmer; uniform vec3 uHue,uHue2;
const vec3 MID=vec3(0.0,SEA-R,0.0), BR=vec3(0.052,0.124,0.236)/H, BO=vec3(0.020,0.036,0.003)/H; const float BM=0.022/H, TOP=6.5*H;
const vec3 LIGHT=vec3(1.0,0.93,0.84)*15.0;
vec2 ball(vec3 o, vec3 d, float r){ float b=dot(o,d); vec3 q=o-b*d; float k=(r-length(q))*(r+length(q)); if(k<0.0) return vec2(1.0,-1.0); k=sqrt(k); return vec2(-b-k,-b+k); }
/** Air between here and the edge of space, for a ray at this angle (Schüler's approximation of the Chapman function). */
float chap(float h, float mu){ float x=(R+h)/H, c=sqrt(x*1.5708), here=exp(-h/H); if(mu>=0.0) return c/((c-1.0)*mu+1.0)*here;
  float y=sqrt(max(0.0,1.0-mu*mu))*x; return 2.0*sqrt(y*1.5708)*exp(min(30.0,R/H-y))-c/((1.0-c)*mu+1.0)*here; }
vec3 sunlight(vec3 p){ vec3 o=p-MID; float r=length(o); float c=chap(max(0.0,r-R),dot(o,SUN)/r); return exp(-min(vec3(60.0),(BR+BO+BM*1.1)*H*c)); }
/** Light gathered along a ray, and in \`through\` what is left of whatever lies behind. */
vec3 air(vec3 from, vec3 d, float far, int steps, out vec3 through){
  through=vec3(1.0); vec3 o=from-MID; vec2 s=ball(o,d,R+TOP); s.x=max(s.x,0.0); s.y=min(s.y,far); if(s.y<=s.x) return vec3(0.0);
  float mu=dot(d,SUN), pr=0.0597*(1.0+mu*mu), g=0.78, pm=0.1194*(1.0-g*g)*(1.0+mu*mu)/((2.0+g*g)*pow(1.0+g*g-2.0*g*mu,1.5)); pm=min(pm,2.2);
  vec3 sum=vec3(0.0), tau=vec3(0.0); float n=float(steps), inside=step(uAlt,TOP), t0=s.x;
  for(int i=0;i<steps;i++){ float k=(float(i)+1.0)/n, t1=mix(s.x,s.y,mix(k,k*k,inside)), dt=t1-t0, t=t0+dt*0.5; t0=t1; vec3 p=o+d*t; float r=length(p), h=max(0.0,r-R), den=exp(-h/H);
    vec3 step_=(BR+BO+BM*1.1)*den*dt; float c=chap(h,dot(p,SUN)/r);
    vec3 lit=exp(-min(vec3(60.0),(BR+BO+BM*1.1)*H*c+tau+step_*0.5));
    // A little light that has bounced more than once keeps the shadow side of the air from going black.
    vec3 glow=vec3(0.10,0.17,0.30)*exp(-min(30.0,c*0.045))*0.055;
    sum+=((BR*pr+BM*pm)*lit+BR*glow*exp(-tau))*den*dt; tau+=step_; }
  through=exp(-tau); return sum*LIGHT; }
/** The thin shell of glowing air over the night side. */
vec3 airglow(vec3 from, vec3 d, float far){ if(uAlt<TOP*0.7) return vec3(0.0); vec3 o=from-MID; float b=dot(o,d), low=length(o-b*d); if(-b>far||b>0.0) return vec3(0.0); float x=(low-R-62.0)/9.0; return mix(uHue,vec3(0.35,0.75,0.45),0.55)*exp(-x*x)*0.030*smoothstep(TOP*0.7,TOP*3.0,uAlt); }
/** The living night. How much of it shows: all from outside and at the shore, nothing once the tree has grown, for then the valley around it has its own light. */
uniform float uGrow; uniform sampler2D uRiver;
#define WILD (1.0-smoothstep(0.35,0.95,uGrow))
// The red of the low sun stays away until the sky of the valley has closed.
#define CHILL (1.0-smoothstep(0.93,1.0,uGrow))
#define SHY mix(vec3(1.0),vec3(0.020,0.034,0.070),CHILL)
const vec3 LUNA=normalize(vec3(0.62,0.60,0.50)), PALE=vec3(0.30,0.56,1.0);
float few(vec3 p){ return ns(p)*0.56+ns(p.yzx*2.03+7.1)*0.29+ns(p.zxy*4.1+3.3)*0.15; }
/** The colour of what shines at this place: the colours of the tree, sea green over blue to violet. */
vec3 hueOf(vec3 q){ float k=ns(q/640.0+2.0)+0.30*(ns(q/170.0)-0.5); return mix(vec3(0.02,0.66,0.78),mix(vec3(0.05,0.26,1.0),vec3(0.52,0.14,1.0),smoothstep(0.52,0.66,k)),smoothstep(0.36,0.50,k)); }
/** Forests that shine: where they stand, and their crowns as far as they can be told apart. */
float woods(vec3 q, float foot){ float s=smoothstep(0.45,0.66,ns(q/330.0+11.0)*0.55+ns(q/88.0+5.0)*0.45); if(s<=0.0) return 0.0; float t=1.0, lam=52.0; vec3 p=q+(vec3(ns(q/11.0),ns(q/11.0+5.0),ns(q/11.0+9.0))-0.5)*9.0+(vec3(ns(q/2.3),ns(q/2.3+5.0),ns(q/2.3+9.0))-0.5)*2.2;
  for(int i=0;i<6;i++){ float seen=smoothstep(1.5,4.0,lam/foot); if(seen<=0.0) break; float n=ns(p/lam+float(i)*3.7); t*=mix(1.0,0.10+2.7*smoothstep(0.36,0.86,n),seen*0.85); lam*=0.36; p=TURN*p; } return s*min(t,5.0); }
/** Small golden lights, the same as on the wood of the tree. */
float lamps(vec3 q, float foot){ float where=smoothstep(0.50,0.66,ns(q/120.0+31.0)); if(where<=0.0) return 0.0; float s=0.0, e=log2(max(foot,0.02)*13.0), base=floor(e);
  for(int i=0;i<2;i++){ float lam=exp2(base+float(i)), k=i==0?1.0-fract(e):fract(e); vec3 g=q/lam, c=floor(g), h=fract(sin(vec3(dot(c,vec3(127.1,311.7,74.7)),dot(c,vec3(269.5,183.3,246.1)),dot(c,vec3(113.5,271.9,124.6))))*43758.5453);
    float x=length(g-c-0.25-0.5*h)*lam/max(foot,min(lam*0.075,0.10)); s+=k*step(0.45,h.x)*(exp(-x*x*0.55)*1.6+0.10*exp(-x*0.9)); } return s*where; }
/** The edge of the air, seen from outside: it carries the light of the forests around the planet. */
vec3 brim(vec3 from, vec3 d, float far){ if(uAlt<TOP*0.7) return vec3(0.0); vec3 o=from-MID; float b=dot(o,d); if(b>0.0) return vec3(0.0); vec3 m=o-b*d; float low=length(m); vec3 e=m/low; float x=(low-R)/R; if(x<0.0&&-b<far*0.7) return vec3(0.0);
  float side=0.30+0.70*smoothstep(-0.7,0.9,dot(e,LUNA)), g=x>0.0?exp(-x*30.0)*0.56+exp(-x*8.0)*0.13:exp(x*17.0)*0.56+0.13*exp(x*5.0); return mix(vec3(0.05,0.30,1.0),vec3(0.36,0.16,1.0),smoothstep(0.2,-0.8,dot(e,LUNA)))*g*side*WILD*smoothstep(TOP*0.7,TOP*8.0,uAlt); }
/** Curtains of light around the pole. */
vec3 aurora(vec3 from, vec3 d, float far){ if(uAlt<TOP*0.7) return vec3(0.0); vec3 o=from-MID, sum=vec3(0.0);
  for(int i=0;i<7;i++){ float k=float(i)/6.0, H1=R*(1.022+0.060*k); vec2 s=ball(o,d,H1); if(s.y<0.0||s.x<0.0) continue; vec3 q=(o+d*s.x)/H1; float c=dot(q,AXIS); if(c<0.60) continue; vec3 l=normalize(q-AXIS*c); float a=acos(min(c,1.0));
    float w=ns(l*2.1+vec3(uTime*0.02))+0.45*ns(l*5.7-vec3(uTime*0.03)), at_=0.34+0.20*(w-0.72), x=(a-at_)/0.013, y=(a-at_-0.085-0.05*ns(l*3.1+9.0))/0.010, fold=pow(ns(l*34.0+vec3(0.0,uTime*0.05,0.0)),2.0)*1.6+0.25;
    sum+=mix(vec3(0.03,0.80,0.62),vec3(0.38,0.12,1.0),k)*(exp(-x*x)+0.55*exp(-y*y)*smoothstep(0.45,0.65,ns(l*1.7+4.0)))*fold*exp(-k*2.1)/max(0.30,abs(dot(q,d))); }
  return sum*0.105*WILD*smoothstep(TOP*0.7,TOP*8.0,uAlt); }
/** Two small moons. */
void moon1(vec3 from, vec3 d, float far, vec3 at_, float size, float seed, inout vec3 c){ vec3 o=from-at_; vec2 s=ball(o,d,size); float b=dot(o,d); if(b>0.0) return; vec3 m=o-b*d; float l=length(m)/size;
  if(l>1.0){ if(l<4.0) c+=vec3(0.08,0.30,1.0)*(exp(-(l-1.0)*14.0)*0.30+exp(-(l-1.0)*3.0)*0.035)*(0.25+0.75*smoothstep(-0.6,0.8,dot(m/(l*size),LUNA))); return; } if(s.x<0.0||s.x>far) return;
  vec3 n=(o+d*s.x)/size; float t=few(n*2.2+seed), u=few(n*7.0+seed+t*2.0), dents=few(n*15.0+seed), day=max(0.0,dot(n,LUNA)), glow=smoothstep(0.018,0.0,abs(ns(n*3.4+seed+t)-0.5));
  vec3 k=mix(vec3(0.05,0.11,0.26),vec3(0.42,0.56,0.80),smoothstep(0.35,0.65,t*0.5+u*0.5))*(0.55+0.9*dents)*(day*1.05+0.05)+vec3(0.10,0.36,1.0)*pow(l,6.0)*(0.15+0.7*smoothstep(-0.5,0.8,dot(n,LUNA)))+hueOf(n*900.0)*glow*0.42*(1.0-0.7*day); float e=fwidth(l)*1.5; c=mix(c,k,smoothstep(1.0,1.0-e,l)); }
void moons(vec3 from, vec3 d, float far, inout vec3 c){ if(WILD<=0.0) return; vec3 k=c; moon1(from,d,far,MID+R*vec3(2.05,1.35,-0.35),R*0.20,3.0,k); moon1(from,d,far,MID+R*vec3(-2.35,-0.55,0.55),R*0.085,17.0,k); c=mix(c,k,WILD); }
/** Dusk on this world is blue. */
vec3 cool(vec3 c){ if(CHILL<=0.0) return c; float l=dot(c,vec3(0.30,0.55,0.15)); return mix(c,mix(vec3(0.42,0.52,1.35),vec3(0.42,0.95,1.55),smoothstep(0.0,0.9,l))*l*mix(0.55,0.12,smoothstep(TOP,TOP*12.0,uAlt)),0.96*CHILL); }
/** What the air lets through, without the red of a low sun. */
vec3 even(vec3 t){ return mix(t,vec3(dot(t,vec3(0.3,0.4,0.3))),0.85*CHILL); }
/** Weather: long bands along the turning of the planet, torn into cells. */
float weather(vec3 q, float foot, int fine){ float along=dot(q,AXIS); vec3 p=q+AXIS*along*0.9; float t=uTime*0.35; p+=vec3(t,0.0,-t*0.6);
  p+=(vec3(ns(p/420.0),ns(p/420.0+9.0),ns(p/420.0+23.0))-0.5)*330.0; float s=0.0, a=0.5, lam=520.0, all=0.0;
  for(int i=0;i<fine;i++){ float seen=smoothstep(1.2,3.2,lam/foot); if(seen<=0.0){ s+=a*0.5; all+=a; a*=0.56; lam*=0.46; continue; } s+=a*mix(0.5,ns(p/lam+float(i)*5.1),seen); all+=a; p=TURN*p; a*=0.56; lam*=0.46; }
  return s/all-0.17*exp(-dot(q,q)/(210.0*210.0))-0.035*WILD; }
vec4 clouds(vec3 from, vec3 d, float far){
  vec3 o=from-MID; vec2 s=ball(o,d,R+HC); if(s.y<0.0) return vec4(0.0); bool over=uAlt>HC; float t=over?s.x:s.y; if(t<0.0||t>far) return vec4(0.0);
  vec3 p=o+d*t, n=p/(R+HC), q=n*R-vec3(0.0,R,0.0); float slant=max(abs(dot(n,d)),0.04), foot=t*uGlimmer/sqrt(slant);
  float w=weather(q,foot,8), c=smoothstep(0.485,0.66,w); if(c<=0.0) return vec4(0.0);
  float mu=dot(n,SUN); vec3 side=normalize(SUN-n*mu); float ahead=weather(q+side*9.0,foot*1.5,7)-w, more=weather(q+side*34.0,foot*4.0,5)-w;
  float relief=clamp(1.0-ahead*13.0-more*4.0,0.12,1.9); vec3 sun=sunlight(MID+n*(R+HC+5.0))*LIGHT*SHY*mix(1.0,0.2,WILD);
  float day=smoothstep(-0.10,0.30,mu); vec3 col=sun*(0.085*relief*mix(0.45,1.0,day)+0.02)*(over?1.0:0.55)+vec3(0.11,0.17,0.30)*(0.006+0.55*smoothstep(-0.12,0.35,mu)*0.35*(1.0-0.93*WILD));
  col+=(PALE*(0.040+0.26*max(0.0,dot(n,LUNA)))*relief+hueOf(q)*0.035*smoothstep(0.7,0.2,c))*WILD;
  float near=smoothstep(2.0,26.0,abs(uAlt-HC)); return vec4(col,c*mix(0.93,0.70,smoothstep(0.5,0.05,slant))*near*(over?1.0:0.62)*smoothstep(0.0,0.05,slant)); }
float band(float r){ float x=(r-1.46)/0.80; if(x<0.0||x>1.0) return 0.0; vec3 q=vec3(x*9.0,0.5,0.5); float s=0.35+0.65*ns(q*1.3); s*=0.45+0.9*ns(q*5.0+3.0); s*=0.55+0.7*ns(q*21.0+8.0);
  s*=1.0-0.92*smoothstep(0.018,0.008,abs(x-0.63))-0.6*smoothstep(0.012,0.004,abs(x-0.27)); return s*smoothstep(0.0,0.06,x)*smoothstep(1.0,0.86,x); }
/** The ring: colour, and how much it hides. */
vec4 ring(vec3 from, vec3 d, float far){ vec3 o=from-MID; float k=dot(d,AXIS), t=-dot(o,AXIS)/k; if(t<0.0||t>far) return vec4(0.0); vec3 p=o+d*t; float r=length(p)/R, s=band(r); if(s<=0.0) return vec4(0.0);
  float a=dot(p,SUN), off=length(p-a*SUN)/R, lit=a>0.0?1.0:smoothstep(0.985,1.03,off); float through=pow(0.5+0.5*dot(d,SUN),5.0);
  float x=(r-1.46)/0.80; vec3 ice=mix(mix(vec3(0.62,0.34,1.0),vec3(0.16,0.42,1.0),smoothstep(0.02,0.34,x)),vec3(0.14,0.72,0.95),smoothstep(0.48,0.92,x)); float foot=t*uGlimmer, dust=0.0;
  // Grains that catch the light, some of them golden.
  { float lam=max(14.0,foot*5.0); lam=exp2(ceil(log2(lam))); vec3 g=p/lam; vec4 z=nd(g); dust=smoothstep(0.86,0.97,z.x)*(0.5+0.5*sin(uTime*1.3+ns(p/90.0)*50.0)); }
  vec3 gold=mix(vec3(0.55,0.80,1.0),vec3(1.0,0.60,0.22),step(0.55,ns(p/160.0)));
  return vec4(ice*vec3(15.0)*s*(0.034+0.085*through)*mix(0.30,1.0,lit)+gold*dust*s*0.85*mix(1.0,0.35,through)+ice*0.10*pow(s,3.0), clamp(s*0.72/(0.35+abs(k)),0.0,0.86)); }
float shade(vec3 p){ float k=dot(SUN,AXIS), t=-dot(p-MID,AXIS)/k; return t<0.0?1.0:1.0-0.6*band(length(p-MID+SUN*t)/R); }
vec3 stars(vec3 d, float px){ vec3 c=vec3(0.0); float milk=exp(-pow(dot(d,normalize(vec3(0.62,0.45,-0.64)))*3.6,2.0));
  for(int l=0;l<2;l++){ float n=l==0?70.0:150.0; vec3 a=abs(d); vec2 uv=a.x>a.y&&a.x>a.z?d.yz/a.x:a.y>a.z?d.xz/a.y:d.xy/a.z; int side=a.x>a.y&&a.x>a.z?(d.x>0.0?0:1):a.y>a.z?(d.y>0.0?2:3):(d.z>0.0?4:5);
    vec2 g=uv*n, id=floor(g); ivec3 k=ivec3(ivec2(id),side+l*9+50); float r=h3(k); if(r<(l==0?0.86:0.80-0.22*milk)) continue; vec2 at=id+0.2+0.6*vec2(h3(k+ivec3(0,0,100)),h3(k+ivec3(0,0,200))); float size=max(px*n*0.75,0.012), q=length(g-at)/size, m=h3(k+ivec3(0,0,300));
    float mag=pow(m,l==0?7.0:4.0)*(l==0?1.5:0.35)+0.035; c+=mix(vec3(1.0,0.78,0.58),vec3(0.70,0.84,1.0),h3(k+ivec3(0,0,400)))*mag*exp(-q*q)*(1.0+0.25*sin(uTime*(1.5+3.0*m)+m*60.0)*step(uAlt,TOP)); }
  float dust=ns(d*5.0+2.0)*0.6+ns(d*13.0)*0.4; return c+vec3(0.55,0.60,0.80)*milk*0.010*smoothstep(0.30,0.75,dust); }
vec3 heaven(vec3 from, vec3 d, int steps, float px, bool rich){
  vec3 t, a=air(from,d,1e9,steps,t), c=rich?stars(d,px)*uStars:vec3(0.0); vec4 r=ring(from,d,1e9); bool front=uAlt>TOP;
  vec4 w=rich||uAlt<HC?clouds(from,d,1e9):vec4(0.0);
  if(uAlt<TOP*2.0) r.rgb*=mix(0.55,1.0,smoothstep(0.0,0.25,d.y));
  if(rich){ vec3 u=vec3(d); c+=texture2D(uRiver,vec2(atan(u.x,u.z)/6.2831853+0.5,asin(clamp(u.y,-1.0,1.0))/3.1415927+0.5)).rgb*0.62*uStars; }
  if(rich) moons(from,d,1e9,c); c=mix(c,r.rgb,r.a); a=cool(a); vec3 veil=mix(vec3(1.0),t,0.6); c=c*even(t); c=mix(c,w.rgb*veil,w.a)+a*(1.0-0.45*w.a); return c+airglow(from,d,1e9)+(rich?brim(from,d,1e9)+aurora(from,d,1e9):vec3(0.0)); }
`

const TONE = /* glsl */`float grain(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))))-0.5; }`

/** The same numbers as h3, looked up instead of worked out: a texel holds the four corners of a cell in x and y. Repeats every 64 cells. */
function lattice() {
  const n = 64, at = (x: number, y: number, z: number) => {
    const s = (v: number) => (v & 63) < 32 ? v & 63 : (v & 63) - 64
    const a = Math.imul(s(x), 1597334673), b = Math.imul(s(y), 3812015801), c = Math.imul(s(z), 2798796415)
    let h = Math.imul(a ^ b ^ c, 1597334673); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13
    return h >>> 24
  }
  const d = new Uint8Array(n ** 3 * 4)
  for (let z = 0, i = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { d[i++] = at(x, y, z); d[i++] = at(x + 1, y, z); d[i++] = at(x, y + 1, z); d[i++] = at(x + 1, y + 1, z) }
  const t = new THREE.Data3DTexture(d, n, n, n); t.needsUpdate = true
  return t
}

/** Arc lengths of the rings of vertices around the tree: finer where we land, never coarser than the curve of the planet needs. */
function rings() {
  const s = [0, 0.8], end = Math.PI * RADIUS
  while (s[s.length - 1] < end) { const l = s[s.length - 1]; s.push(Math.min(end, l + Math.max(0.35, Math.min(50, l * 0.024)))) }
  return s
}

export class Planet {
  readonly group = new THREE.Group()
  readonly u: Record<string, THREE.IUniform>
  private back: THREE.Mesh
  private seed: THREE.Mesh
  private beam: THREE.Mesh
  /** Whether the seed waits at the shore, or somebody else stands there. */
  set seeded(v: boolean) { this.seed.visible = v }
  /** Where the ground is in every pixel (place and pixel size), then what it looks like. The relief is drawn over itself many times, but lit only once. */
  private spots = new THREE.WebGLRenderTarget(2, 2, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(2, 2, THREE.FloatType) })
  private view = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false })
  /** The same picture out of focus, a quarter as wide: what lies behind the grown tree. */
  private far = [0, 1].map(() => new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false }))
  private lens: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[]
  private lensed = [new THREE.Scene(), new THREE.Scene()]
  private relief = new THREE.Scene()
  private light = new THREE.Scene()
  private mirror = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
  private eye = new THREE.PerspectiveCamera()
  private cutter = new THREE.Vector4(); private corner = new THREE.Vector4(); private turned = new THREE.Matrix4()
  private flip = new THREE.Matrix4().set(1, 0, 0, 0, 0, -1, 0, 2 * SEA, 0, 0, 1, 0, 0, 0, 0, 1)

  constructor(gl: THREE.WebGLRenderer, tree: { uHue: THREE.IUniform; uHue2: THREE.IUniform; uGrow: THREE.IUniform; uGlow: THREE.IUniform; uPulse: THREE.IUniform; uFocus: THREE.IUniform }) {
    const S = rings(), B = S.length
    this.spots.texture.type = gl.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType
    this.u = { ...tree, uTime: { value: 0 }, uSky: { value: 1 }, uAlt: { value: 0 }, uStars: { value: 1 }, uGlimmer: { value: 0.001 }, uRise: { value: 0 }, uWay: { value: 0 }, uMirror: { value: this.mirror.texture }, uMirrorA: { value: 0 }, uWet: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uHigh: { value: null }, uNoise: { value: lattice() }, uSpots: { value: this.spots.texture }, uView: { value: this.view.texture }, uDeep: { value: this.spots.depthTexture }, uSoft: { value: 0 }, uLens: { value: this.far[1].texture }, uZ: { value: new THREE.Vector3(0.1, 1, 7) } }

    const at = new Float32Array(AROUND * B * 3), ix = new Uint32Array(AROUND * (B - 1) * 6)
    for (let b = 0; b < B; b++) for (let a = 0; a < AROUND; a++) {
      const w = a / AROUND * 2 * Math.PI, k = S[b] / RADIUS, r = Math.sin(k) * RADIUS
      at.set([Math.sin(w) * r, -2 * RADIUS * Math.sin(k / 2) ** 2, Math.cos(w) * r], (b * AROUND + a) * 3)
    }
    let n = 0
    for (let b = 0; b < B - 1; b++) for (let a = 0; a < AROUND; a++) {
      const p = b * AROUND + a, q = b * AROUND + (a + 1) % AROUND
      ix[n++] = p; ix[n++] = p + AROUND; ix[n++] = q; ix[n++] = q; ix[n++] = p + AROUND; ix[n++] = q + AROUND
    }
    this.u.uHigh.value = this.bake(gl, at, S)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setIndex(new THREE.BufferAttribute(ix, 1))
    const ground = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: `uniform highp sampler2D uHigh; varying vec3 vQ; const float R=${f(RADIUS)};
void main(){ float h=texelFetch(uHigh,ivec2(gl_VertexID%${AROUND},gl_VertexID/${AROUND}),0).x; vec3 n=normalize(position+vec3(0.0,R,0.0)); vQ=position; gl_Position=projectionMatrix*viewMatrix*vec4(position+vec3(0.0,${f(SEA)},0.0)+n*max(h,0.0),1.0); }`,
      fragmentShader: 'varying vec3 vQ; void main(){ gl_FragColor=vec4(vQ,max(length(dFdx(vQ)),length(dFdy(vQ)))*0.75+1e-4); }' }))
    const all = new THREE.PlaneGeometry(2, 2), full = (fragmentShader: string) => new THREE.Mesh(all, new THREE.ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false, vertexShader: RAY, fragmentShader }))
    const sky = full(`${LAND}${AIR}${SHADE} uniform float uFocus; ${MIST} uniform highp sampler2D uSpots; varying vec3 vD; void main(){ if(texelFetch(uSpots,ivec2(gl_FragCoord.xy),0).w>0.0) discard; vec3 d=normalize(vD); gl_FragColor=vec4((heaven(cameraPosition,d,18,uGlimmer,true)+mist(d,1e4))*uSky,1.0); }`)
    const lit = full(GROUND_)
    // A round aperture: points on a spiral, evenly spread over the disc, so that lights become discs and not smears. A second small pass closes the gaps.
    const lens = (from: THREE.Texture, body: string) => new THREE.Mesh(all, new THREE.ShaderMaterial({ uniforms: { uFrom: { value: from }, uSoft: this.u.uSoft }, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }', fragmentShader: `uniform sampler2D uFrom; uniform float uSoft; varying vec2 vUv; void main(){ vec2 e=1.0/vec2(textureSize(uFrom,0)); vec3 c=vec3(0.0); ${body} gl_FragColor=vec4(c,1.0); }` }))
    this.lens = [lens(this.view.texture, `float all=0.0, R=0.020*uSoft; for(int i=0;i<56;i++){ float k=(float(i)+0.5)/56.0, a=float(i)*2.39996, r=sqrt(k)*R; vec3 s=min(texture2D(uFrom,vUv+vec2(cos(a)*e.x/e.y,sin(a))*r).rgb,vec3(12.0)); float g=1.0+dot(s,vec3(0.33))*0.6; c+=s*g; all+=g; } c/=all;`),
      lens(this.far[0].texture, 'for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) c+=texture2D(uFrom,vUv+vec2(x,y)*e*1.4).rgb/9.0;')]
    this.lens.forEach((m, i) => { m.frustumCulled = false; this.lensed[i].add(m) })
    this.back = new THREE.Mesh(all, new THREE.ShaderMaterial({ uniforms: this.u, depthFunc: THREE.AlwaysDepth, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
      fragmentShader: `uniform sampler2D uView,uLens; uniform highp sampler2D uDeep; uniform float uSoft; uniform vec3 uZ; varying vec2 vUv; ${TONE} 
vec3 at(vec2 p){ return texture2D(uView,p).rgb; } float lum(vec3 c){ float l=dot(c,vec3(0.3,0.59,0.11)); return sqrt(l/(1.0+l)); }
/** Smooths ridges against the sky along their direction (after Lottes' FXAA). */
vec3 soft(vec2 p){ vec2 e=1.0/vec2(textureSize(uView,0)); vec3 c=at(p); float m=lum(c), a=lum(at(p+vec2(-e.x,e.y))), b=lum(at(p+e)), g=lum(at(p-e)), h=lum(at(p+vec2(e.x,-e.y)));
  float lo=min(m,min(min(a,b),min(g,h))), hi=max(m,max(max(a,b),max(g,h))); if(hi-lo<max(0.03,hi*0.12)) return c;
  vec2 d=vec2((g+h)-(a+b),(a+g)-(b+h)); d=clamp(d/(min(abs(d.x),abs(d.y))+max((a+b+g+h)*0.03,0.004)),-8.0,8.0)*e;
  vec3 x=0.5*(at(p-d/6.0)+at(p+d/6.0)), y=x*0.5+0.25*(at(p-d*0.5)+at(p+d*0.5)); float l=lum(y); return l<lo||l>hi?x:y; }
void main(){ float deep=texture2D(uDeep,vUv).x; vec3 c=soft(vUv);
  // Under the tree the eye rests on the tree: what is far goes out of focus, darker and into the blue of the night.
  if(uSoft>0.001){ float z=uZ.x*uZ.y/(uZ.y-deep*(uZ.y-uZ.x)), off=smoothstep(uZ.z*1.1,uZ.z*1.1+16.0,z)*uSoft; c=mix(c,texture2D(uLens,vUv).rgb,smoothstep(0.0,0.45,off));
    float l=dot(c,vec3(0.25,0.55,0.20)); c=mix(c,vec3(0.26,0.66,1.30)*l/(1.0+l*1.6),0.88*uSoft*mix(0.62,1.0,smoothstep(0.0,0.35,off)))*mix(1.0,0.34,uSoft*mix(0.42,1.0,smoothstep(0.0,0.30,off))); }
  gl_FragColor=vec4(c+grain(gl_FragCoord.xy)/600.0,1.0); gl_FragDepth=deep; }` }))
    this.seed = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uGlimmer; varying vec2 vP; varying float vFar; void main(){ vP=position.xy; vec4 m=viewMatrix*vec4(0.0,${f(GROUND + 0.17)},0.0,1.0); float z=-m.z, s=max(0.95,z*uGlimmer*26.0); vFar=smoothstep(0.95,3.0,s); m.xy+=position.xy*s; gl_Position=projectionMatrix*m; }`,
      fragmentShader: `uniform vec3 uHue,uHue2; uniform float uTime,uGrow,uRise; varying vec2 vP; varying float vFar; void main(){ vec2 p=vP; float d=length(p); if(d>1.0) discard; float beat=0.82+0.18*sin(uTime*1.5), gone=smoothstep(0.42,0.08,uGrow);
  // Folded leaves of light around a kernel: what the tree is before it is a tree.
  vec2 q=p*vec2(1.0,0.86)+vec2(0.0,0.02); float bud=0.0; for(int i=0;i<4;i++){ float k=float(i)-1.5, x=q.x-k*0.018*(1.0+0.5*sin(uTime*0.6+k)), w=0.030+0.030*abs(k); float y=(q.y+0.17)/0.40; float e=w*sqrt(max(0.0,sin(3.1416*clamp(y,0.0,1.0))))*(1.0-0.55*y); bud+=smoothstep(0.012,0.0,abs(abs(x)-e))*step(0.0,y)*step(y,1.0)*(0.5-0.2*y); }
  float core=exp(-d*d*mix(420.0,60.0,vFar)), halo=exp(-d*mix(9.0,6.0,vFar))*0.20*smoothstep(1.0,0.4,d);
  gl_FragColor=vec4((mix(uHue,uHue2,0.25)*(halo+bud*(1.0-vFar)*0.55)+mix(uHue,vec3(1.0),0.75)*core*1.5)*beat*gone*uRise,1.0); }` }))
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uGlimmer,uAlt; varying vec2 vP; void main(){ vP=vec2(position.x,position.y*0.5+0.5); vec3 a=vec3(0.0,${f(GROUND)},0.0), p=a+vec3(0.0,vP.y*uAlt*0.115,0.0); vec4 m=viewMatrix*vec4(p,1.0), b=viewMatrix*vec4(a,1.0); vec2 u=(viewMatrix*vec4(0.0,1.0,0.0,0.0)).xy; u=length(u)>1e-3?normalize(u):vec2(0.0,1.0); m.xy+=vec2(u.y,-u.x)*position.x*-m.z*uGlimmer*mix(16.0,30.0,vP.y); gl_Position=projectionMatrix*m; }`,
      fragmentShader: 'uniform vec3 uHue; uniform float uTime,uGrow,uRise,uAlt; varying vec2 vP; void main(){ float x=abs(vP.x), y=vP.y, run=pow(0.5+0.5*sin(y*16.0-uTime*2.2),6.0); vec3 c=vec3(0.10,0.42,1.0)*exp(-x*x*9.0)*0.22+mix(vec3(0.25,0.75,1.0),vec3(0.55,0.35,1.0),y)*exp(-x*x*160.0)*(0.75+0.5*run); gl_FragColor=vec4(c*pow(max(0.0,1.0-y),1.6)*smoothstep(1.0,0.7,x)*uRise*smoothstep(60.0,500.0,uAlt)*(1.0-smoothstep(0.0,0.3,uGrow)),1.0); }' }))
    this.beam.frustumCulled = false; this.beam.renderOrder = 5; this.group.add(this.beam)
    ground.frustumCulled = sky.frustumCulled = lit.frustumCulled = this.back.frustumCulled = this.seed.frustumCulled = false
    this.back.renderOrder = -3; this.seed.renderOrder = 6
    this.relief.add(ground); this.light.add(sky, lit); this.group.add(this.back, this.seed)
    this.eye.matrixAutoUpdate = this.eye.matrixWorldAutoUpdate = false
  }

  /** The relief never changes, so it is worked out once, on the GPU, into a texture that the vertices read. */
  private bake(gl: THREE.WebGLRenderer, at: Float32Array, S: number[]) {
    const B = S.length, four = new Float32Array(AROUND * B * 4)
    for (let b = 0; b < B; b++) for (let a = 0; a < AROUND; a++) { const i = b * AROUND + a, r = Math.sin(S[b] / RADIUS) * RADIUS; four.set([at[i * 3], at[i * 3 + 1], at[i * 3 + 2], Math.max(0.3, ((S[b + 1] ?? S[b]) - S[b]) * 0.5, r / AROUND * 3)], i * 4) }
    const src = new THREE.DataTexture(four, AROUND, B, THREE.RGBAFormat, THREE.FloatType); src.needsUpdate = true
    const out = new THREE.WebGLRenderTarget(AROUND, B, { type: gl.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { uAt: { value: src }, uNoise: this.u.uNoise }, depthTest: false, depthWrite: false, vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.0,1.0); }',
      fragmentShader: `uniform highp sampler2D uAt; ${LAND} void main(){ vec4 p=texelFetch(uAt,ivec2(gl_FragCoord.xy),0); gl_FragColor=vec4(land(p.xyz,p.w).x,0.0,0.0,1.0); }` }))
    quad.frustumCulled = false
    const old = gl.getRenderTarget(), s = new THREE.Scene(); s.add(quad)
    gl.setRenderTarget(out); gl.render(s, new THREE.Camera()); gl.setRenderTarget(old)
    src.dispose(); quad.geometry.dispose(); quad.material.dispose()
    return out.texture
  }

  private full = { w: 2, h: 2, most: 1 }
  private saving = false
  /** `most`: how many pixels of the planet may be worked out per frame. The tree in front of it always gets all of them. */
  resize(w: number, h: number, most: number) {
    this.full = { w, h, most }; if (this.saving) most = Math.min(most, 1.8e6)
    for (const t of this.far) t.setSize(Math.max(2, Math.round(w / 4)), Math.max(2, Math.round(h / 4)))
    this.mirror.setSize(Math.max(2, Math.round(w / 2)), Math.max(2, Math.round(h / 2)))
    const k = Math.min(1, Math.sqrt(most / (w * h))), x = Math.max(2, Math.round(w * k)), y = Math.max(2, Math.round(h * k))
    this.spots.setSize(x, y); this.view.setSize(x, y); this.u.uRes.value.set(x, y)
  }

  /** How far this point is above the sea. */
  static above(p: THREE.Vector3) { return Math.hypot(p.x, p.y - SEA + RADIUS, p.z) - RADIUS }

  /** `soft`: how far the distance is out of focus, 0..1; `dist`: how far away the tree is. */
  update(time: number, cam: THREE.PerspectiveCamera, way: number, soft: number, dist: number) {
    const u = this.u
    // Nobody can see single pixels in what is out of focus. The change happens while the picture is already soft.
    const saving = this.saving ? soft > 0.6 : soft > 0.75
    if (saving !== this.saving) { this.saving = saving; this.resize(this.full.w, this.full.h, this.full.most) }
    u.uSoft.value = soft; u.uZ.value.set(cam.near, cam.far, dist)
    u.uTime.value = time; u.uAlt.value = Planet.above(cam.position); u.uGlimmer.value = 2 * Math.tan(cam.fov * Math.PI / 360) / u.uRes.value.y; u.uWay.value = way
  }
  /** Has the GPU prepare what is only needed once the tree grows. */
  warm(gl: THREE.WebGLRenderer, cam: THREE.Camera) { const old = gl.getRenderTarget(); for (const i of [0, 1]) { gl.setRenderTarget(this.far[i]); gl.render(this.lensed[i], cam) } gl.setRenderTarget(old) }
  /** Draws the planet by itself. The scene then only has to lay it behind the tree. */
  draw(gl: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera) {
    const old = gl.getRenderTarget(), c = gl.getClearColor(new THREE.Color()), a = gl.getClearAlpha()
    gl.setClearColor(0, 0); gl.setRenderTarget(this.spots); gl.clear(); gl.render(this.relief, cam)
    gl.setRenderTarget(this.view); gl.render(this.light, cam)
    if (this.u.uSoft.value > 0.001) for (const i of [0, 1]) { gl.setRenderTarget(this.far[i]); gl.render(this.lensed[i], cam) }
    gl.setRenderTarget(old); gl.setClearColor(c, a)
  }
  /** The tree upside down, as the water sees it. `film`: how high over the sea that water stands, for the film of it on the island. Only drawn while there is water to see it in. */
  reflect(gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, strength: number, film = 0) {
    this.u.uMirrorA.value = strength; this.flip.elements[13] = 2 * (SEA + film)
    if (strength <= 0) return
    const e = this.eye
    e.matrixWorld.multiplyMatrices(this.flip, cam.matrixWorld); e.matrixWorldInverse.multiplyMatrices(cam.matrixWorldInverse, this.flip)
    // Left and right are swapped as well, or every front would count as a back. The water swaps them once more.
    e.projectionMatrix.copy(cam.projectionMatrix); for (const i of [0, 4, 8, 12]) e.projectionMatrix.elements[i] *= -1
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert()
    // What is under water has no reflection. Left in, it would stand on the far water as a ghost. So the near plane is laid into the sea (after Lengyel).
    const c = this.cutter.set(0, 1, 0, -SEA - film).applyMatrix4(this.turned.copy(e.matrixWorld).transpose()), m = e.projectionMatrix.elements
    const q = this.corner.copy(c).applyMatrix4(this.turned.copy(e.projectionMatrixInverse).transpose())
    q.set(Math.sign(q.x), Math.sign(q.y), 1, 1).applyMatrix4(e.projectionMatrixInverse)
    c.multiplyScalar(2 / c.dot(q)); m[2] = c.x - m[3]; m[6] = c.y - m[7]; m[10] = c.z - m[11]; m[14] = c.w - m[15]
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert()
    this.back.visible = false
    const old = gl.getRenderTarget()
    gl.setRenderTarget(this.mirror); gl.clear(); gl.render(scene, e); gl.setRenderTarget(old)
    this.back.visible = true
  }
}

/** A picture-filling quad that knows the direction of every pixel. */
const RAY = 'varying vec3 vD; void main(){ vD=transpose(mat3(viewMatrix))*vec3((position.x+projectionMatrix[2][0])/projectionMatrix[0][0],(position.y+projectionMatrix[2][1])/projectionMatrix[1][1],-1.0); gl_Position=vec4(position.xy,0.0,1.0); }'

/** A clear night by the water: thin mist over the far shore, brighter under the moon. The same for land and sky, so that no line is left between them. */
const MIST = /* glsl */`
vec3 mist(vec3 d, float far){ vec2 k=normalize(KEY.xz), e=normalize(d.xz+1e-5); float side=0.5+0.5*dot(-k,e); return vec3(0.030,0.046,0.070)*(0.55+1.1*side*side)*(1.0-exp(-far/55.0))*exp(-max(d.y,0.0)*5.5)*smoothstep(0.5,1.0,uGrow)*smoothstep(60.0,15.0,uAlt)*(1.0-0.55*uFocus); }`
const GROUND_ = /* glsl */`${LAND}${AIR}${SHADE}
uniform float uGlow,uPulse,uRise,uMirrorA,uWet,uWay,uFocus,uForm; uniform vec3 uLamp; uniform sampler2D uMirror,uSoil,uSoilN; uniform highp sampler2D uSpots; uniform vec2 uRes; varying vec3 vD;
${MIST}
/** Threads of light in the ground. All of them lead to one place. */
float threads(vec3 q, float foot, float r){ float s=0.0, lam=170.0, a=1.0; vec3 p=q+(vec3(ns(q/60.0),ns(q/60.0+7.0),ns(q/60.0+13.0))-0.5)*46.0;
  for(int i=0;i<5;i++){ float seen=smoothstep(2.0,7.0,lam/foot); if(seen<=0.0) break; vec4 v=nd(p/lam+float(i)*4.3); /* where the noise is flat a thread would swell to a blot */ seen*=mix(1.0,smoothstep(0.25,0.95,length(v.yzw)),WILD); float n=abs(v.x-0.5), wide=max(mix(0.012,0.0035,WILD),foot/lam*1.1); s+=a*seen*exp(-n*n/(wide*wide))*min(1.0,0.012/wide*1.6)*(0.5+0.5*pow(0.5+0.5*sin(r/lam*5.0+uTime*0.5+float(i)),3.0)); a*=0.72; lam*=0.36; p=TURN*p; }
  return s; }
void main(){
  vec4 spot=texelFetch(uSpots,ivec2(gl_FragCoord.xy),0); if(spot.w<=0.0) discard;
  vec3 vQ=spot.xyz, eye=cameraPosition, d=normalize(vD), n=normalize(vQ+vec3(0.0,R,0.0)); float foot=spot.w, r=length(vQ), mu=dot(n,SUN);
  vec4 l=land(vQ,foot); float h=l.x; vec3 vW=vQ+vec3(0.0,SEA,0.0)+n*max(h,0.0); float far=length(vW-eye); vec3 N=normalize(n-(l.yzw-n*dot(l.yzw,n))*1.15);
  vec3 sun=sunlight(vW+n*0.5)*LIGHT*shade(vW)*SHY; float dusk=smoothstep(-0.30,0.25,mu);
  vec3 sky=mix(vec3(0.0035,0.0060,0.0125),vec3(0.10,0.17,0.27)*2.4,dusk*dusk*dusk);
  float cover=uAlt>HC*0.5?smoothstep(0.47,0.68,weather(vQ+(SUN-n*mu)*22.0,foot*2.0,6))*smoothstep(HC*0.5,HC*2.0,uAlt):0.0; sun*=1.0-0.75*cover;
  vec3 lamp=vec3(0.0,0.35,0.0)-vW; float ld=length(lamp); float shine=uGlow*smoothstep(0.2,0.9,uGrow)*0.55+uRise*0.10*smoothstep(0.4,0.0,uGrow);
  float wet=smoothstep(foot*0.02+0.012,-foot*0.02-0.012,h); vec3 col=vec3(0.0);
  float lit=r<4.6&&uForm<0.5?moonlit(vW,0.07,0.02):1.0; vec3 moon=vec3(0.62,0.80,1.0)*0.85*smoothstep(0.3,1.0,uGrow)*smoothstep(400.0,60.0,r)*(1.0-0.5*uFocus);
  float web=threads(vQ,foot,r), night=smoothstep(0.10,-0.16,mu), wild=WILD, far_=smoothstep(4.0,40.0,r), pull=exp(-r/420.0); vec3 own=hueOf(vQ), luna=PALE*0.62*wild*(1.0-0.75*cover)*mix(0.80,1.35,smoothstep(10.0,400.0,uAlt)); web=mix(web,min(web,0.60),wild);
  if(wet<1.0){
    float high=clamp(h/17.0,0.0,1.0), steep=1.0-dot(N,n), mix1=ns(vQ/37.0), mix2=foot<8.0?ns(vQ/3.1):0.5;
    vec3 wood=mix(vec3(0.085,0.030,0.062),vec3(0.135,0.066,0.050),mix1), dry=mix(vec3(0.27,0.17,0.115),vec3(0.20,0.125,0.12),mix2), stone=mix(vec3(0.21,0.195,0.21),vec3(0.36,0.34,0.36),mix2);
    vec3 c=mix(wood,dry,smoothstep(0.42,0.74,ns(vQ/240.0+4.0)+0.25*(mix1-0.5))); c*=0.75+0.5*mix2; c=mix(c,stone,smoothstep(0.35,0.72,high+steep*0.9)); c=mix(vec3(0.42,0.34,0.27),c,smoothstep(0.10,0.55,h+0.15*(mix2-0.5))); c=mix(c,vec3(0.72,0.70,0.76),smoothstep(0.62,0.80,high-steep*0.6));
    float near=smoothstep(15.0,6.5,r); if(near>0.0){ // The shore under the tree: photographed moss and fallen leaves, turned and mixed at two sizes so that no pattern repeats.
      vec2 q=vQ.xz, q2=mat2(0.80,0.60,-0.60,0.80)*q*0.61+0.37; float k=smoothstep(0.38,0.62,ns(vQ/1.3+8.0)); vec3 s1=mix(texture2D(uSoil,q*0.55).rgb,texture2D(uSoil,q2*0.55).rgb,k), sn=mix(texture2D(uSoilN,q*0.55).xyz,texture2D(uSoilN,q2*0.55).xyz,k)*2.0-1.0;
      float damp=smoothstep(0.35,0.70,ns(vQ/1.7+3.0)); c=mix(c,s1*mix(vec3(0.62,0.60,0.52),vec3(0.26,0.27,0.25),damp),near); N=normalize(N+vec3(sn.x,0.0,-sn.y)*1.1*near); }
    float s=max(0.0,dot(N,SUN)); col=c*(sun*s*0.32+sky*(0.55+0.45*dot(N,n)));
    col+=c*moon*mix(1.0,4.2,near)*(0.09+0.91*max(0.0,dot(N,KEY))*lit); col+=c*mix(uLamp,uHue,uForm)*shine*7.0*max(0.0,dot(N,lamp/ld)*0.6+0.4)/(0.6+ld*ld);
    float grows=smoothstep(0.0,0.6,h)*smoothstep(0.75,0.35,high); col+=mix(uHue,uHue2,mix1)*web*grows*night*(0.055+0.30*exp(-r/330.0))*smoothstep(5.0,40.0,r)*(1.0-0.6*uFocus);
    if(wild>0.0){ // The forests of the outside: moonlight on the relief, crowns that shine, threads that all lead to the tree, and lamps among them.
      float live=grows*far_, tree=woods(vQ,foot); vec3 cold=vec3(dot(c,vec3(0.4)))*vec3(0.62,0.80,1.10);
      col+=cold*luna*mix(0.55,2.6,smoothstep(16.0,6.0,r))*(0.10+1.25*max(0.0,dot(N,LUNA)))+wild*(own*tree*live*(0.15+0.10*pull)*mix(1.0,3.0,smoothstep(0.8,4.0,foot))+own*web*grows*max(far_,0.30)*(0.16+0.50*pull)+vec3(0.45,0.80,1.0)*web*web*grows*far_*(0.05+0.26*pull)+vec3(1.0,0.52,0.15)*lamps(vQ,foot)*live*mix(1.6,4.0,smoothstep(1.5,6.0,foot))); }
    // Where 守汐 hangs over the shore the tide has just left: a film of water on the sand, whole underneath, in patches further out.
    if(uWet*uMirrorA>0.0&&r<8.0){ vec4 a=nd(vQ*1.1+5.0), b=nd(vQ*4.3+vec3(uTime*0.10,0.0,uTime*0.07)); float film=uWet*uMirrorA*smoothstep(7.5,2.5,r+(a.x-0.5)*3.0);
      vec3 g=vec3(a.y,0.0,a.w)*0.010+vec3(b.y,0.0,b.w)*0.007, W=normalize(n-g), v=reflect(d,W); v=normalize(v+n*max(0.0,0.02-dot(v,n))); float F=0.02+0.98*pow(1.0-max(dot(W,-d),0.0),5.0);
      vec3 t, back=air(vW+n*0.4,v,1e9,8,t); vec2 uv=gl_FragCoord.xy/uRes; uv.x=1.0-uv.x; uv+=vec2(-g.x*0.55,-abs(g.z)*0.9)*min(1.0,9.0/far);
      vec3 m=textureLod(uMirror,uv,0.6).rgb*0.6+textureLod(uMirror,uv,2.2).rgb*0.4; col=mix(col*(1.0-0.45*film),back,F*film*0.8)+m*film*clamp(F*1.5+mix(0.55,0.10,uForm),0.0,0.85); }
  }
  if(wet>0.0){
    // Waves: a long swell and two finer ones. What is too fine to see from here turns into a softer mirror.
    vec3 g=vec3(0.0); float rough=0.0, lam=7.0, a=0.020, calm=mix(0.35,1.0,smoothstep(5.0,70.0,r)); vec3 p=vQ;
    for(int i=0;i<6;i++){ float seen=smoothstep(1.6,5.0,lam/foot), sp=uTime*0.34*sqrt(lam); vec4 w=nd(p/lam+vec3(sp/lam,0.0,sp*0.6/lam)); vec4 w2=nd(p/lam*1.27+vec3(-sp*0.7/lam,3.0,sp*0.4/lam)); vec3 s=(w.yzw+w2.yzw)*a*calm; g+=vec3(s.x,0.0,s.z)*seen; rough+=a*a*calm*(1.0-seen); lam*=0.52; a*=0.92; }
    vec3 W=normalize(n-(g-n*dot(g,n))); float c=max(dot(W,-d),0.0), F=0.02+0.98*pow(1.0-c,5.0); float blur=sqrt(rough)*2.2; F=mix(F,F*0.62,smoothstep(0.02,0.12,blur));
    vec3 v=reflect(d,W); float up=dot(v,n); v=normalize(v+n*(max(0.0,0.02-up)+blur*0.35)); vec3 back=vec3(0.0);
    if(uAlt<HC*3.0){ vec3 t; back=cool(air(vW+n*0.4,v,1e9,8,t)); vec4 q=ring(vW,v,1e9); back+=q.rgb*q.a*even(t)*0.6; } else back=sky*0.8;
    float deep=1.0-exp(min(h,0.0)*0.42); vec3 body=mix(vec3(0.075,0.21,0.185),vec3(0.006,0.034,0.050),deep);
    vec3 sea=body*(sun*max(0.0,mu)*0.28+sky*0.8);
    // Sunlight on a rough sea.
    float ro=mix(0.10,0.26,smoothstep(0.0,60.0,foot)); vec3 hv=normalize(SUN-d); float nh=max(0.0,dot(n,hv)), a2=ro*ro*ro*ro, dd=nh*nh*(a2-1.0)+1.0; sea+=sun*mix(1.0,0.01,wild)*(0.02+0.98*pow(1.0-max(0.0,dot(hv,-d)),5.0))*a2/(3.1416*dd*dd)*0.25*smoothstep(-0.03,0.05,mu)/max(0.12,dot(n,-d));
    sea=mix(sea,back,F); sea+=body*moon*0.55*(0.25+0.75*lit)+moon*lit*F*pow(max(0.0,dot(W,normalize(KEY-d))),420.0)*9.0;
    if(uMirrorA>0.0){ vec2 uv=gl_FragCoord.xy/uRes, off=(W-n).xz; uv.x=1.0-uv.x; vec2 sh=vec2(off.x*0.55,-abs(off.y)*0.9-off.y*0.4)*min(1.0,9.0/far); float lod=clamp(blur*18.0,0.0,4.0); vec3 m=textureLod(uMirror,uv+sh,lod).rgb*0.5+textureLod(uMirror,uv+sh*1.9,lod+1.0).rgb*0.5; sea+=m*clamp(F*1.5+mix(0.50,0.10,uForm),0.0,0.85)*smoothstep(90.0,30.0,r)*uMirrorA; }
    sea+=mix(uLamp,uHue,uForm)*shine*0.10*exp(-r*0.16)*exp(min(h,0.0)*0.5);
    // Life in the shallows, brighter where the water moves.
    float shore=exp(min(h,0.0)*1.1); sea+=mix(uHue2,uHue,0.6)*night*(web*0.028*shore+shore*0.006*smoothstep(4.0,40.0,r))*(1.0-0.6*uFocus);
    if(wild>0.0){ // Currents that shine, turned around each other, and the moon on the water.
      vec3 p=vQ/250.0; p+=(vec3(few(p*1.3),few(p*1.3+7.0),few(p*1.3+15.0))-0.5)*1.9+vec3(uTime*0.0016,0.0,0.0); float s=few(p*1.7), e=abs(s-0.5), swirl=exp(-e*e*900.0)*0.55+exp(-e*e*90.0)*0.16, seen=smoothstep(0.42,0.66,ns(vQ/420.0+17.0)), coast=exp(min(h,0.0)*0.55);
      vec3 hv=normalize(LUNA-d); float nh=max(0.0,dot(W,hv)); sea+=wild*(body*luna*(0.5+1.4*max(0.0,dot(n,LUNA)))+vec3(0.004,0.018,0.060)*(0.4+max(0.0,dot(n,LUNA)))+PALE*(pow(nh,20.0)*0.075+pow(nh,110.0)*0.10)*mix(0.12,1.0,smoothstep(20.0,500.0,uAlt))*(1.0-0.8*cover));
      sea+=wild*far_*own*(swirl*seen*0.24*(0.5+ns(vQ/34.0))*mix(1.0,2.0,smoothstep(0.8,4.0,foot))+coast*0.13+web*0.05); sea+=wild*mix(uHue,uHue2,ns(vQ/3.0))*exp(min(h,0.0)*16.0)*smoothstep(0.30,0.70,ns(vQ/0.9+vec3(uTime*0.10,0.0,uTime*0.07)))*0.34*smoothstep(60.0,6.0,r); }
    col=mix(col,sea,wet);
  }
  // From above, the place itself: slow rings of light that run out over sea and land.
  float reach=max(16.0,uAlt*0.10), w=r/reach, beat=fract(uTime*0.16); col+=mix(uHue,vec3(1.0),0.25)*uRise*smoothstep(18.0,70.0,uAlt)*(1.0-uGrow)*exp(-pow((w-beat*1.6)*14.0,2.0))*(1.0-beat)*(1.0-beat)*0.16;
  if(uAlt>HC*0.6){ vec4 c=clouds(eye,d,far+HC); if(uAlt<HC) c.a=0.0; col=mix(col,c.rgb,c.a); }
  vec3 t, a=cool(air(eye,d,far,14,t)); col=col*even(t)+a+airglow(eye,d,far)+brim(eye,d,far)+aurora(eye,d,far); vec3 mi=mist(d,far); col=col*(1.0-0.75*(1.0-exp(-far/55.0))*smoothstep(0.5,1.0,uGrow)*smoothstep(60.0,15.0,uAlt))+mi;
  vec4 q=ring(eye,d,far); col=mix(col,q.rgb,q.a);
  gl_FragColor=vec4(max(vec3(0.0),col)*uSky,1.0);
}`
