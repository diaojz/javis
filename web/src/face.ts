import type { FaceLandmarker } from '@mediapipe/tasks-vision'

/** A face, ready to stand behind the open face of 守汐. Made in this browser from one photo; the photo itself is not kept, only a small grey cut-out. */
export interface Face { /** x, y, z of 468 points: face about 1 wide, looking at +z, eyes at y = 0. */ pos: number[]; /** Where each point is in `img`, y up. */ uv: number[]; tri: number[]; /** 0 on the outline, 1 inside. */ edge: number[]; img: string }
export type Look = 'holo' | 'gold'
interface P { x: number; y: number; z: number }
/** The model finds 478 points; the last ten are irises and belong to no triangle. */
export const POINTS = 468
const LEFT = 234, RIGHT = 454, TOP = 10, CHIN = 152, EYES = [33, 133, 362, 263], CUT = 640

/** The library lists the net as lines, three in a row for each triangle. Open rims except the outline (eyes, mouth) are closed. */
export function triangles(lines: { start: number; end: number }[]): { tri: number[]; rim: number[] } {
  const tri: number[] = [], used = new Map<string, [number, number]>()
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const t = [lines[i].start, lines[i + 1].start, lines[i + 2].start]
    if (new Set(t).size === 3 && Math.max(...t) < POINTS) tri.push(...t)
  }
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = tri[i + k], b = tri[i + (k + 1) % 3], key = a < b ? `${a}-${b}` : `${b}-${a}`
    if (used.has(key)) used.set(key, [-1, -1]); else used.set(key, [a, b])
  }
  const next = new Map<number, number[]>()
  for (const [a, b] of used.values()) if (a >= 0) { next.set(a, [...(next.get(a) ?? []), b]); next.set(b, [...(next.get(b) ?? []), a]) }
  const loops: number[][] = [], seen = new Set<number>()
  for (const s of next.keys()) {
    if (seen.has(s)) continue
    const loop: number[] = []
    for (let at: number | undefined = s; at !== undefined; at = next.get(at)!.find(n => !seen.has(n))) { seen.add(at); loop.push(at) }
    loops.push(loop)
  }
  loops.sort((a, b) => b.length - a.length)
  // Close a hole with a zigzag from side to side: no new points, and no long thin fan.
  for (const l of loops.slice(1)) for (let i = 0, j = l.length - 1, up = true; j - i > 1; up = !up) { if (up) { tri.push(l[i], l[i + 1], l[j]); i++ } else { tri.push(l[i], l[j - 1], l[j]); j-- } }
  return { tri, rim: loops[0] ?? [] }
}

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map(v => v / l) }
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** Turn the head so that it looks straight ahead, whatever way it was held in the photo, and give it a standard size. */
export function settle(pts: P[], w: number, h: number): number[] {
  const at = (i: number) => [pts[i].x * w, -pts[i].y * h, -pts[i].z * w]
  const mid = (...is: number[]) => is.map(at).reduce((a, b) => a.map((v, k) => v + b[k]), [0, 0, 0]).map(v => v / is.length)
  const across = sub(at(RIGHT), at(LEFT)), size = Math.hypot(...across) || 1
  const x = unit(across), up = sub(at(TOP), at(CHIN)), y = unit(sub(up, x.map(v => v * dot(up, x)))), z = cross(x, y)
  const eyes = mid(...EYES), side = mid(LEFT, RIGHT), out: number[] = []
  for (let i = 0; i < POINTS; i++) { const p = at(i), e = sub(p, eyes), s = sub(p, side); out.push(dot(s, x) / size, dot(e, y) / size, dot(s, z) / size) }
  return out.map(v => Math.round(v * 1e4) / 1e4)
}

/** Loop subdivision: the same face with four times the triangles and no corners. Place and picture move together, so the picture stays where it was. */
export function refine(pos: number[], uv: number[], tri: number[]): { pos: number[]; uv: number[]; tri: number[] } {
  const n = pos.length / 3, at = (i: number) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]]
  const edges = new Map<number, { a: number; b: number; far: number[]; id: number }>(), key = (a: number, b: number) => Math.min(a, b) * n + Math.max(a, b)
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = tri[i + k], b = tri[i + (k + 1) % 3], c = tri[i + (k + 2) % 3], e = edges.get(key(a, b))
    if (e) e.far.push(c); else edges.set(key(a, b), { a, b, far: [c], id: n + edges.size })
  }
  const around: number[][] = Array.from({ length: n }, () => []), rim: number[][] = Array.from({ length: n }, () => [])
  for (const { a, b, far } of edges.values()) { around[a].push(b); around[b].push(a); if (far.length === 1) { rim[a].push(b); rim[b].push(a) } }
  const mix = (parts: [number, number][]) => parts.reduce((s, [i, w]) => { const p = at(i); return s.map((v, k) => v + p[k] * w) }, [0, 0, 0, 0, 0]), all: number[][] = []
  for (let i = 0; i < n; i++) {
    const m = around[i].length, w = m === 3 ? 3 / 16 : 3 / (8 * m)
    all.push(!m ? at(i) : rim[i].length ? (rim[i].length === 2 ? mix([[i, 0.75], [rim[i][0], 0.125], [rim[i][1], 0.125]]) : at(i)) : mix([[i, 1 - m * w], ...around[i].map(j => [j, w] as [number, number])]))
  }
  for (const { a, b, far } of edges.values()) all.push(far.length === 2 ? mix([[a, 0.375], [b, 0.375], [far[0], 0.125], [far[1], 0.125]]) : mix([[a, 0.5], [b, 0.5]]))
  const out: number[] = [], id = (a: number, b: number) => edges.get(key(a, b))!.id
  for (let i = 0; i < tri.length; i += 3) { const [a, b, c] = tri.slice(i, i + 3), x = id(a, b), y = id(b, c), z = id(c, a); out.push(a, x, z, x, b, y, z, y, c, x, y, z) }
  return { pos: all.flatMap(p => p.slice(0, 3)), uv: all.flatMap(p => p.slice(3)), tri: out }
}

/** Three passes of a running mean are close to a soft round blur, whatever its size. */
function soften(v: Float32Array, n: number, r: number): Float32Array {
  let a = v
  for (let pass = 0; pass < 6; pass++) {
    const b = new Float32Array(a.length), step = pass % 2 ? n : 1, next = pass % 2 ? 1 : n
    for (let l = 0; l < n; l++) {
      const px = (i: number) => a[l * next + Math.min(n - 1, Math.max(0, i)) * step]
      let sum = 0
      for (let i = -r; i <= r; i++) sum += px(i)
      for (let i = 0; i < n; i++) { b[l * next + i * step] = sum / (2 * r + 1); sum += px(i + r + 1) - px(i - r) }
    }
    a = b
  }
  return a
}

/** Take the light of the room out of a photo and keep the features. `on`: 1 on the face, 0 outside; both n x n.
 *  `mark`: 0.5 is plain skin, darker for brows, lashes, lips and beard. `deep`: 0 at the outline, 1 well inside. */
export function features(grey: Float32Array, on: Float32Array, n: number): { mark: Float32Array; deep: Float32Array } {
  // Only skin counts for the mean: hair and background beside the cheek would draw a dark border.
  const mean = (v: Float32Array, r: number) => { const a = soften(v.map((x, i) => x * on[i]), n, r), b = soften(on, n, r); return a.map((x, i) => x / Math.max(b[i], 1e-3)) }
  const fine = mean(grey, Math.max(1, Math.round(n / 512))), wide = mean(grey, Math.round(n / 9)), rim = soften(on, n, Math.round(n / 14))
  return {
    mark: fine.map((x, i) => { const d = Math.log((x + 0.12) / (wide[i] + 0.12)); return on[i] > 0 ? 0.5 + 0.5 * Math.tanh(d * (d < 0 ? 1.15 : 0.8)) : 0.5 }),
    deep: rim.map((x, i) => on[i] > 0 ? Math.min(1, Math.max(0, (x - 0.5) * 2)) : 0),
  }
}

/** The saved picture, made ready for the light of the scene: red is `mark`, green is `deep`, blue is where the eyes are. */
export async function plate(f: Face): Promise<HTMLCanvasElement> {
  const img = new Image(); img.src = f.img; await img.decode()
  const n = 512, c = document.createElement('canvas'); c.width = c.height = n
  const g = c.getContext('2d', { willReadFrequently: true })!, read = () => { const d = g.getImageData(0, 0, n, n).data, v = new Float32Array(n * n); for (let i = 0; i < v.length; i++) v[i] = d[i * 4] / 255; return v }
  g.drawImage(img, 0, 0, n, n); const grey = read()
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.fillStyle = g.strokeStyle = '#fff'; g.beginPath()
  for (let i = 0; i < f.tri.length; i += 3) { for (let k = 0; k < 3; k++) { const t = f.tri[i + k]; g[k ? 'lineTo' : 'moveTo'](f.uv[t * 2] * n, (1 - f.uv[t * 2 + 1]) * n) } g.closePath() }
  g.fill('nonzero'); g.stroke()
  const { mark, deep } = features(grey, read().map(v => v > 0.5 ? 1 : 0), n), d = g.createImageData(n, n)
  const eyes = [[33, 133], [362, 263]].map(([a, b]) => { const x = f.uv[a * 2], y = 1 - f.uv[a * 2 + 1], u = f.uv[b * 2], v = 1 - f.uv[b * 2 + 1]; return { x: (x + u) / 2 * n, y: (y + v) / 2 * n, r: Math.max(1, Math.hypot(u - x, v - y) * n / 2) } })
  for (let i = 0; i < mark.length; i++) {
    const near = Math.min(...eyes.map(e => Math.hypot((i % n - e.x) / (e.r * 1.25), (Math.floor(i / n) - e.y) / (e.r * 0.8))))
    d.data[i * 4 + 2] = 255 * Math.min(1, Math.max(0, (1 - near) * 2.2)); d.data[i * 4] = mark[i] * 255; d.data[i * 4 + 1] = deep[i] * 255; d.data[i * 4 + 3] = 255
  }
  g.putImageData(d, 0, 0)
  return c
}

let model: Promise<{ find: FaceLandmarker; lines: { start: number; end: number }[] }> | null = null
async function load() {
  const base = new URL(import.meta.env.BASE_URL + 'mp', location.href).href
  const file = await fetch(base + '/face_landmarker.task')
  if (!file.ok || file.headers.get('content-type')?.includes('html')) throw new Error('人脸模型还没下载，先在项目目录运行 .venv/bin/python -m server.setup_models')
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision')
  const find = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(base), { baseOptions: { modelAssetBuffer: new Uint8Array(await file.arrayBuffer()), delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 4 })
  return { find, lines: FaceLandmarker.FACE_LANDMARKS_TESSELATION }
}

/** Find the largest face in a photo. Nothing leaves this page. */
export async function faceFrom(photo: Blob): Promise<Face> {
  const bmp = await createImageBitmap(photo).catch(() => { throw new Error('打不开这张图片，换成 JPG、PNG 或 WebP 再试') })
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k))
  const all = document.createElement('canvas'); all.width = w; all.height = h
  all.getContext('2d')!.drawImage(bmp, 0, 0, w, h); bmp.close()
  const { find, lines } = await (model ??= load().catch(e => { model = null; throw e }))
  const wide = (f: P[]) => Math.hypot(f[RIGHT].x - f[LEFT].x, (f[RIGHT].y - f[LEFT].y) * h / w)
  const pts = find.detect(all).faceLandmarks.sort((a, b) => wide(b) - wide(a))[0]
  if (!pts) throw new Error('照片里没找到脸，换一张正面、光线均匀的')
  if (wide(pts) * w < 60) throw new Error('照片里的脸太小，换一张近一点的')

  const xs = pts.map(p => p.x * w), ys = pts.map(p => p.y * h), x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys)
  const side = Math.max(x1 - x0, y1 - y0) * 1.06, cx = (x0 + x1 - side) / 2, cy = (y0 + y1 - side) / 2
  const cut = document.createElement('canvas'); cut.width = cut.height = CUT
  const g = cut.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#777'; g.fillRect(0, 0, CUT, CUT); g.drawImage(all, cx, cy, side, side, 0, 0, CUT, CUT)
  const uv = pts.slice(0, POINTS).flatMap(p => [(p.x * w - cx) / side, 1 - (p.y * h - cy) / side]).map(v => Math.round(v * 1e4) / 1e4)
  even(g, uv)
  const { tri, rim } = triangles(lines), near = new Set(rim)
  return { pos: settle(pts, w, h), uv, tri, edge: Array.from({ length: POINTS }, (_, i) => near.has(i) ? 0 : 1), img: cut.toDataURL('image/jpeg', 0.86) }
}

/** Grey, with the same range of light and dark for every photo and every skin. Measured on the face only. */
function even(g: CanvasRenderingContext2D, uv: number[]) {
  const d = g.getImageData(0, 0, CUT, CUT), p = d.data, some: number[] = []
  const grey = (i: number) => 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2], cell = (v: number) => Math.min(CUT - 1, Math.max(0, Math.floor(v * CUT)))
  for (let i = 0; i < uv.length; i += 2) some.push(grey((cell(1 - uv[i + 1]) * CUT + cell(uv[i])) * 4))
  some.sort((a, b) => a - b)
  const lo = some[Math.floor(some.length * 0.03)], mid = some[some.length >> 1], hi = Math.max(lo + 24, some[Math.floor(some.length * 0.98)])
  const bend = Math.log(0.56) / Math.log(Math.min(0.9, Math.max(0.1, (mid - lo) / (hi - lo))))
  for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 * Math.min(1, Math.max(0, (grey(i) - lo) / (hi - lo))) ** bend
  g.putImageData(d, 0, 0)
}

// ---------------------------------------------------------------- kept in this browser only, one per person
const key = (pid: string) => `face:${pid}`
export function saved(pid: string): Face | null { try { const f = JSON.parse(localStorage.getItem(key(pid)) ?? 'null') as Face | null; return f?.pos?.length === POINTS * 3 ? f : null } catch { return null } }
export function keep(pid: string, f: Face) { try { localStorage.setItem(key(pid), JSON.stringify(f)) } catch { throw new Error('浏览器空间不够，这张脸只在这次打开时有效') } }
export function forget(pid: string) { localStorage.removeItem(key(pid)) }
