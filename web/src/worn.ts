import * as THREE from 'three'

/** What the plates are made of. `paint` covers metal and chips off; `trim` is the bare band along the edge of a plate. */
export interface Look { color: number; metal: number; rough: number; paint: number; trim: number; wear: number }
export const LOOKS: Record<string, Look> = {
  paint: { color: 0xb9ab8c, metal: 0.05, rough: 0.50, paint: 1, trim: 1, wear: 0.70 },
  deep: { color: 0x123f45, metal: 0.10, rough: 0.46, paint: 1, trim: 1, wear: 0.72 },
  brass: { color: 0x8f6636, metal: 1, rough: 0.40, paint: 0, trim: 0, wear: 0.7 },
  steel: { color: 0x6d7072, metal: 1, rough: 0.44, paint: 0, trim: 0, wear: 0.7 },
  under: { color: 0x17191b, metal: 0.15, rough: 0.82, paint: 0, trim: 0, wear: 0.9 },
}

/** A tile that repeats without a seam: r clouds, g scratches, b chips, a grain. Worked out here, so nothing has to be downloaded. */
export function grunge(n = 512) {
  let seed = 7
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const noise = (cells: number) => {
    const g = Float32Array.from({ length: cells * cells }, rnd), out = new Float32Array(n * n)
    for (let y = 0; y < n; y++) {
      const v = y / n * cells, j = Math.floor(v), t = v - j, ty = t * t * (3 - 2 * t), a = (j % cells) * cells, b = ((j + 1) % cells) * cells
      for (let x = 0; x < n; x++) {
        const u = x / n * cells, i = Math.floor(u), s = u - i, tx = s * s * (3 - 2 * s), k = i % cells, l = (i + 1) % cells
        out[y * n + x] = (g[a + k] * (1 - tx) + g[a + l] * tx) * (1 - ty) + (g[b + k] * (1 - tx) + g[b + l] * tx) * ty
      }
    }
    return out
  }
  const sum = (cells: number[], gain: number) => {
    const out = new Float32Array(n * n); let a = 1, all = 0
    for (const c of cells) { const o = noise(c); for (let i = 0; i < out.length; i++) out[i] += o[i] * a; all += a; a *= gain }
    return out.map(v => v / all)
  }
  const clouds = sum([4, 8, 16, 32, 64], 0.55), chips = sum([14, 29, 58, 116], 0.62), grain = sum([128, 256], 0.8)
  // Scratches: long shallow arcs, most of them hardly there, drawn nine times so that they run over the border.
  const c = document.createElement('canvas'); c.width = c.height = n
  const g = c.getContext('2d', { willReadFrequently: true })!; g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.lineCap = 'round'
  for (let i = 0; i < 230; i++) {
    const x = rnd() * n, y = rnd() * n, a = rnd() < 0.6 ? 0.5 + rnd() * 0.7 : rnd() * Math.PI, l = n * (0.03 + 0.34 * rnd() ** 3), dx = Math.cos(a) * l, dy = Math.sin(a) * l, bow = (rnd() - 0.5) * l * 0.22
    g.strokeStyle = `rgba(255,255,255,${0.15 + 0.85 * rnd() ** 2.5})`; g.lineWidth = 0.5 + 1.1 * rnd() ** 4
    for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) { g.beginPath(); g.moveTo(x + ox, y + oy); g.quadraticCurveTo(x + ox + dx / 2 - dy / l * bow, y + oy + dy / 2 + dx / l * bow, x + ox + dx, y + oy + dy); g.stroke() }
  }
  const s = g.getImageData(0, 0, n, n).data, d = new Uint8Array(n * n * 4), far = (v: number, k: number) => 255 * Math.min(1, Math.max(0, 0.5 + (v - 0.5) * k))
  for (let i = 0; i < n * n; i++) { d[i * 4] = far(clouds[i], 1.9); d[i * 4 + 1] = s[i * 4]; d[i * 4 + 2] = far(chips[i], 2.1); d[i * 4 + 3] = far(grain[i], 1.4) }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true
  return t
}

const DECLARE = /* glsl */`
uniform sampler2D uGrunge; uniform vec3 uHue; uniform vec4 uKind; uniform vec2 uCut; uniform float uTide, uBurn;
varying vec3 vAt, vOut;
vec4 around(vec3 p, vec3 w){ return texture2D(uGrunge,p.zy)*w.x+texture2D(uGrunge,p.xz)*w.y+texture2D(uGrunge,p.xy)*w.z; }
float wMetal, wRough, wSky, wHigh, wBurn;
vec3 worn(vec3 base, vec3 v){
  float sky=v.r, bare=v.g, rim=v.b;
  vec3 n=normalize(vOut), w=pow(abs(n),vec3(5.0)); w/=w.x+w.y+w.z;
  vec4 a=around(vAt*0.21+0.37,w), b=around(vAt*0.83,w), c=around(vAt.yzx*2.6+0.11,w.yzx);
  float run=texture2D(uGrunge,vec2((abs(n.x)>abs(n.z)?vAt.z:vAt.x)*1.15,vAt.y*0.055)).r;          // rain runs straight down
  float paint=uKind.x, trim=uKind.y*smoothstep(0.31,0.29,rim), low=smoothstep(-9.5,-14.0,vAt.y+a.r*1.6);
  // Where hands, weapons and stones touch it: edges first, then wherever the paint happened to be weak.
  float edge=smoothstep(0.55,0.86,bare), weak=edge*0.62+0.16*smoothstep(0.75,0.32,rim)*uKind.y+(b.b-0.5)*0.50+(a.b-0.5)*0.42+(a.r-0.5)*0.72+(c.b-0.5)*0.30+0.12*low+0.42;
  float gone=smoothstep(uKind.z,uKind.z+0.035,weak)*paint*(1.0-trim), halo=smoothstep(uKind.z-0.085,uKind.z-0.02,weak)*paint*(1.0-trim)*(1.0-gone);
  float cut=max(smoothstep(0.30,0.85,b.g)*smoothstep(0.35,0.65,a.r+edge*0.3), smoothstep(0.45,0.95,a.g)*0.9);
  float dent=a.r*0.55+b.r*0.25;
  // Paint: bleached in patches, stained by what has run down it.
  vec3 col=base*mix(0.72,1.16,a.r)*mix(0.90,1.08,b.r); col=mix(col,vec3(dot(col,vec3(0.33)))*1.12,0.30*b.b*paint);
  col*=mix(vec3(1.0),vec3(0.62,0.50,0.36),smoothstep(0.52,0.80,run)*0.62*paint*(0.35+0.65*smoothstep(0.95,0.45,sky)+0.25*low));
  wMetal=uKind.w; wRough=roughness+(b.r-0.5)*0.30+(c.a-0.5)*0.12;
  col=mix(col,vec3(0.150,0.075,0.038)*(0.6+b.r),halo*0.85); wRough=mix(wRough,0.88,halo);          // rust creeping under the paint
  vec3 iron=mix(vec3(0.34,0.335,0.33),vec3(0.20,0.105,0.055),smoothstep(0.50,0.78,b.r+0.35*(1.0-sky)+0.2*low));
  float rust=smoothstep(0.50,0.78,b.r+0.35*(1.0-sky)+0.2*low);
  col=mix(col,iron*(0.7+0.5*c.a),gone); wMetal=mix(wMetal,0.95-0.75*rust,gone); wRough=mix(wRough,0.36+0.45*rust+0.12*c.a,gone);
  // Bronze along the edges, green in its corners.
  vec3 bronze=vec3(0.46,0.30,0.135)*mix(0.55,1.15,b.r); col=mix(col,bronze,trim); wMetal=mix(wMetal,1.0,trim); wRough=mix(wRough,0.38+0.25*b.r,trim);
  float metal=max(trim,(1.0-paint)*step(0.5,uKind.w)), green=metal*smoothstep(0.55,0.95,(1.0-sky)*1.1+(b.b-0.5)*1.1+(a.r-0.5)*0.6+0.30);
  col=mix(col,vec3(0.085,0.190,0.160)*(0.7+0.6*c.a),green*0.70); wMetal=mix(wMetal,0.15,green*0.8); wRough=mix(wRough,0.90,green);
  col*=1.0+metal*edge*0.9*(1.0-green); wRough-=metal*edge*0.12;
  // A line in the paint next to the trim, where the dirt sits.
  col*=1.0-0.55*uKind.y*smoothstep(0.05,0.0,abs(rim-0.32));
  col=mix(col,mix(vec3(0.42,0.41,0.40),col*1.5,0.35),cut*0.75*(1.0-uKind.w*0.4)); wMetal=mix(wMetal,0.9,cut*0.6); wRough=mix(wRough,0.34,cut*0.6);
  // Dirt in the corners, dust on what faces up, salt from the tide around the feet.
  float dirt=clamp(smoothstep(0.18,0.85,(1.0-sky)*1.15+(a.r-0.5)*0.55+(b.b-0.5)*0.30)*0.88+low*0.40*b.r,0.0,1.0);
  col=mix(col,vec3(0.040,0.034,0.027)*(0.7+0.7*c.r),dirt); wMetal*=1.0-dirt*0.9; wRough=mix(wRough,0.93,dirt);
  float dust=smoothstep(0.35,0.95,n.y)*smoothstep(0.25,0.75,a.r*0.6+b.r*0.5)*0.42; col=mix(col,vec3(0.250,0.225,0.185),dust); wMetal*=1.0-dust; wRough=mix(wRough,0.95,dust);
  float tide=vAt.y+12.35+0.55*(a.r-0.5)+0.18*(b.b-0.5), salt=uTide*(smoothstep(0.10,0.0,abs(tide))+0.5*smoothstep(0.07,0.0,abs(tide+0.55))+0.22*smoothstep(0.0,-1.4,tide)*b.b); col=mix(col,vec3(0.46,0.47,0.44),clamp(salt*0.55*b.r*1.6,0.0,0.7)); wRough=mix(wRough,0.95,clamp(salt,0.0,1.0)*0.6);
  wSky=mix(0.10,1.0,sky*sky); wRough=clamp(wRough,0.16,1.0);
  wHigh=dent*0.030-gone*0.0065-cut*0.0045+(c.a-0.5)*0.0022*(1.0+2.0*dirt+2.0*halo)+(c.b-0.5)*0.003*(rust*gone+green+dirt);
  // Put together, or let go, along a ragged glowing line.
  float line=vAt.y+(b.b-0.5)*0.9+(a.r-0.5)*0.6; if(line<uCut.x||line>uCut.y) discard;
  wBurn=smoothstep(0.16,0.0,line-uCut.x)+smoothstep(0.16,0.0,uCut.y-line);
  return col;
}
vec3 bumped(vec3 at, vec3 n, float high, float size, float face){
  vec3 sx=dFdx(at), sy=dFdy(at), r1=cross(sy,n), r2=cross(n,sx); float det=dot(sx,r1)*face;
  vec2 dh=vec2(dFdx(high),dFdy(high))*size; vec3 g=sign(det)*(dh.x*r1+dh.y*r2);
  return normalize(abs(det)*n-g+n*1e-12);
}
`

export type Cut = { value: THREE.Vector2 }
/** Metal that has been outside for a very long time. Everything is worked out per pixel from the three numbers in the model,
 *  so the wear sits on the edges and the dirt in the corners, and stays sharp however close somebody comes. */
export function worn(look: Look, env: THREE.Texture, tile: THREE.Texture, hue: { value: THREE.Color }, cut: Cut, size: { value: number }, burn: { value: number }) {
  const m = new THREE.MeshStandardMaterial({ color: look.color, metalness: look.metal, roughness: look.rough, envMap: env, vertexColors: true, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide })
  const own = { uGrunge: { value: tile }, uHue: hue, uKind: { value: new THREE.Vector4(look.paint, look.trim, look.wear, look.metal) }, uCut: cut, uSize: size, uBurn: burn, uTide: { value: 1 } }
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, own)
    s.vertexShader = 'varying vec3 vAt, vOut;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt=position; vOut=normal;')
    s.fragmentShader = s.fragmentShader.replace('void main() {', 'uniform float uSize;\n' + DECLARE + 'void main() {')
      .replace('#include <color_fragment>', 'diffuseColor.rgb=worn(diffuseColor.rgb,vColor.rgb);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=wRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=wMetal;')
      .replace('#include <normal_fragment_maps>', 'normal=bumped(-vViewPosition,normal,wHigh,uSize,faceDirection);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=mix(uHue,vec3(1.0),0.35)*wBurn*wBurn*uBurn;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=wSky; reflectedLight.indirectSpecular*=wSky; reflectedLight.directSpecular*=mix(0.35,1.0,wSky); reflectedLight.directDiffuse*=mix(0.55,1.0,wSky);')
  }
  return m
}
