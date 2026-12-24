/** The figure of 守汐 as plain mathematics: how far a place is from its skin. Nothing is downloaded, the browser grows it in a moment.
 *  Units of the model: the head is about 1.3 wide around the origin, looking at +z; the lowest leaf hangs at `TIP`. */
export type Field = (x: number, y: number, z: number) => number
export interface Skin { pos: Float32Array; normal: Float32Array; /** 1 in the open, less where the light does not get to. */ open: Float32Array; index: Uint32Array }
/** Flat leaves floating above each other. `at` is the middle of the leaf a point belongs to, `leaf` = [turn 0..1 from the body to the end, 0 in the middle..1 on the rim, limb: 0 tail, -1 / 1 arms]. */
export interface Leaves { pos: Float32Array; at: Float32Array; leaf: Float32Array; index: Uint32Array; count: number }

/** Below these heights the body is no longer one piece. */
export const HIP = -6.9, ELBOW = -4.7, TIP = -13.3
const { hypot, max, min, sqrt, abs } = Math
const melt = (a: number, b: number, k: number) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4 }
const carve = (a: number, b: number, k: number) => -melt(-a, b, k)
const egg = (x: number, y: number, z: number, a: number, b: number, c: number) => {
  const k = hypot(x / a, y / b, z / c), g = hypot(x / (a * a), y / (b * b), z / (c * c))
  return g < 1e-9 ? -min(a, b, c) : k * (k - 1) / g
}
type P = [number, number, number, number]
/** A round limb from one place to the next, each with its own thickness. */
const limb = (x: number, y: number, z: number, a: P, b: P) => {
  const X = b[0] - a[0], Y = b[1] - a[1], Z = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2]
  const t = max(0, min(1, (px * X + py * Y + pz * Z) / (X * X + Y * Y + Z * Z)))
  return hypot(px - X * t, py - Y * t, pz - Z * t) - a[3] - (b[3] - a[3]) * t
}
const chain = (x: number, y: number, z: number, c: P[], k: number) => { let d = limb(x, y, z, c[0], c[1]); for (let i = 1; i + 1 < c.length; i++) d = melt(d, limb(x, y, z, c[i], c[i + 1]), k); return d }

const ARM: P[] = [[1.48, -2.50, -0.16, 0.31], [1.88, -3.4, -0.28, 0.29], [2.36, -4.8, -0.26, 0.25], [2.70, -6.2, 0.16, 0.24], [2.86, -7.3, 0.62, 0.19], [2.84, -8.6, 1.02, 0.04]]
export const TAIL: P[] = [[0, -6.1, -0.02, 0.90], [0, -7.8, 0.14, 0.88], [0, -10.0, 0.20, 0.60], [0, -12, -0.06, 0.30], [0, TIP, -0.5, 0.04]]

/** A calm face without a mouth: brow, bridge of the nose and the hollows in which the light of the eyes lies. */
export const head: Field = (x, y, z) => {
  x = abs(x)
  let d = melt(egg(x, y - 0.20, z + 0.12, 0.55, 0.64, 0.70), egg(x, y + 0.27, z - 0.10, 0.455, 0.60, 0.47), 0.4)
  // One long, shallow line from the brow to the chin instead of a nose and a mouth.
  d = melt(d, limb(x, y, z, [0, 0.34, 0.50, 0.03], [0, -0.12, 0.575, 0.03]), 0.22)
  d = melt(d, limb(x, y, z, [0, -0.12, 0.575, 0.03], [0, -0.74, 0.42, 0.03]), 0.22)
  return carve(d, egg(x - 0.225, y - 0.0, z - 0.76, 0.21, 0.12, 0.19), 0.26)
}
const arm: Field = (x, y, z) => chain(abs(x), y, z, ARM, 0.3)
const tail: Field = (x, y, z) => chain(x, y, z * 1.22, TAIL, 0.5) * 0.86
export const body: Field = (x, y, z) => {
  const s = abs(x)
  let d = limb(s, y, z, [0, -1.16, -0.10, 0.23], [0, -2.0, -0.18, 0.30])
  d = melt(d, limb(s, y, z, [0.1, -2.0, -0.24, 0.26], [1.46, -2.42, -0.16, 0.34]), 0.75)
  d = melt(d, egg(s, y + 3.3, z + 0.08, 1.20, 1.55, 0.70), 0.7)
  d = melt(d, egg(s, y + 2.95, z - 0.26, 0.95, 0.62, 0.42), 0.6)
  d = melt(d, egg(s, y + 5.1, z - 0.0, 0.68, 1.4, 0.48), 0.8)
  d = melt(d, tail(x, y, z), 0.9)
  return melt(d, arm(x, y, z), 0.5)
}

/** Surface nets: one point in every cell the skin passes through. Whole blocks far from it are skipped. */
export function skin(f: Field, lo: [number, number, number], hi: [number, number, number], cell: number, shade: Field = f): Skin {
  const n = lo.map((v, i) => Math.ceil((hi[i] - v) / cell / 8) * 8), [X, Y, Z] = n, sx = X + 1, sy = Y + 1, id = (i: number, j: number, k: number) => i + sx * (j + sy * k)
  const val = new Float32Array(sx * sy * (Z + 1)).fill(NaN), point = new Int32Array(val.length).fill(-1), blocks: number[][] = [], reach = 4 * cell * sqrt(3) * 1.6
  for (let k = 0; k < Z; k += 8) for (let j = 0; j < Y; j += 8) for (let i = 0; i < X; i += 8)
    if (abs(f(lo[0] + (i + 4) * cell, lo[1] + (j + 4) * cell, lo[2] + (k + 4) * cell)) < reach) blocks.push([i, j, k])
  const at = (i: number, j: number, k: number) => { const q = id(i, j, k); let v = val[q]; if (v !== v) v = val[q] = f(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell); return v }
  const pos: number[] = [], cells: number[][] = [], index: number[] = []
  for (const [bi, bj, bk] of blocks) for (let k = bk; k < bk + 8; k++) for (let j = bj; j < bj + 8; j++) for (let i = bi; i < bi + 8; i++) {
    let c = 0, x = 0, y = 0, z = 0
    const edge = (a: number, b: number, i0: number, j0: number, k0: number, ax: number) => { if (a < 0 === b < 0) return; const t = a / (a - b); c++; x += i0 + (ax === 0 ? t : 0); y += j0 + (ax === 1 ? t : 0); z += k0 + (ax === 2 ? t : 0) }
    const a = at(i, j, k), b = at(i + 1, j, k), d = at(i, j + 1, k), e = at(i + 1, j + 1, k), g = at(i, j, k + 1), h = at(i + 1, j, k + 1), l = at(i, j + 1, k + 1), m = at(i + 1, j + 1, k + 1)
    const under = +(a < 0) + +(b < 0) + +(d < 0) + +(e < 0) + +(g < 0) + +(h < 0) + +(l < 0) + +(m < 0)
    if (!under || under === 8) continue
    edge(a, b, 0, 0, 0, 0); edge(d, e, 0, 1, 0, 0); edge(g, h, 0, 0, 1, 0); edge(l, m, 0, 1, 1, 0)
    edge(a, d, 0, 0, 0, 1); edge(b, e, 1, 0, 0, 1); edge(g, l, 0, 0, 1, 1); edge(h, m, 1, 0, 1, 1)
    edge(a, g, 0, 0, 0, 2); edge(b, h, 1, 0, 0, 2); edge(d, l, 0, 1, 0, 2); edge(e, m, 1, 1, 0, 2)
    point[id(i, j, k)] = pos.length / 3; cells.push([i, j, k])
    pos.push(lo[0] + (i + x / c) * cell, lo[1] + (j + y / c) * cell, lo[2] + (k + z / c) * cell)
  }
  const quad = (a: number, b: number, c: number, d: number, turn: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (turn) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d) }
  for (const [i, j, k] of cells) {
    const a = at(i, j, k) < 0, p = (x: number, y: number, z: number) => x < 0 || y < 0 || z < 0 ? -1 : point[id(x, y, z)]
    if (a !== at(i + 1, j, k) < 0) quad(p(i, j - 1, k - 1), p(i, j, k - 1), p(i, j, k), p(i, j - 1, k), !a)
    if (a !== at(i, j + 1, k) < 0) quad(p(i - 1, j, k - 1), p(i - 1, j, k), p(i, j, k), p(i, j, k - 1), !a)
    if (a !== at(i, j, k + 1) < 0) quad(p(i - 1, j - 1, k), p(i, j - 1, k), p(i, j, k), p(i - 1, j, k), !a)
  }
  const N = pos.length / 3, out = new Float32Array(pos), normal = new Float32Array(N * 3), open = new Float32Array(N), e = cell * 0.5
  for (let i = 0; i < N * 3; i += 3) {
    let x = out[i], y = out[i + 1], z = out[i + 2], a = 0, b = 0, c = 0
    // Two small steps onto the true skin take away the last trace of the grid.
    for (let s = 0; s < 3; s++) {
      a = f(x + e, y, z) - f(x - e, y, z); b = f(x, y + e, z) - f(x, y - e, z); c = f(x, y, z + e) - f(x, y, z - e)
      const l = hypot(a, b, c) || 1, d = max(-e, min(e, f(x, y, z))); a /= l; b /= l; c /= l
      if (s < 2) { x -= a * d; y -= b * d; z -= c * d }
    }
    out[i] = x; out[i + 1] = y; out[i + 2] = z; normal[i] = a; normal[i + 1] = b; normal[i + 2] = c
    let dark = 0
    for (const [h, w] of [[0.12, 0.35], [0.32, 0.35], [0.8, 0.3]]) dark += w * max(0, 1 - shade(x + a * h, y + b * h, z + c * h) / h)
    open[i / 3] = 1 - min(1, dark)
  }
  return { pos: out, normal, open, index: new Uint32Array(index) }
}

const SIDES = 56
/** The rim of a leaf from the middle of its upper face over the edge to the middle of the lower: [share of the radius, share of the thickness]. */
const RIM = [[0, 0.5], [0.45, 0.5], [0.82, 0.47], [0.94, 0.36], [1, 0.1], [1, -0.1], [0.94, -0.36], [0.82, -0.47], [0.45, -0.5], [0, -0.5]]
/** The lower body and the forearms: cut into leaves which lie close together at first, then further and further apart. */
export function leaves(): Leaves {
  const pos: number[] = [], mid: number[] = [], leaf: number[] = [], index: number[] = []
  let count = 0
  const cut = (path: P[], f: Field, from: number, to: number, first: number, last: number, side: number) => {
    const ys: [number, number][] = []
    for (let y = from; y > to;) { const t = (from - y) / (from - to), step = first + (last - first) * t * t; if (y - step / 2 > path[path.length - 1][1]) ys.push([y - step / 2, step * (0.86 - 0.62 * Math.sqrt(t))]); y -= step }
    ys.forEach(([y, thick], n) => {
      const s = max(0, path.findIndex((p, i) => i + 1 < path.length && y <= p[1] && y >= path[i + 1][1])), a = path[s], b = path[s + 1], t = max(0, min(1, (a[1] - y) / (a[1] - b[1])))
      const cx = a[0] + (b[0] - a[0]) * t, cz = (a[2] + (b[2] - a[2]) * t) / (side ? 1 : 1.22), base = pos.length / 3, turn = n / max(1, ys.length - 1), m = side || 1
      const far = Array.from({ length: SIDES }, (_, i) => {
        const w = i / SIDES * Math.PI * 2, c = Math.cos(w), d = Math.sin(w); let lo = 0, hi = 2.4
        for (let q = 0; q < 18; q++) { const r = (lo + hi) / 2; if (f(cx + c * r, y, cz + d * r) < 0) lo = r; else hi = r }
        return max(lo, 0.03)
      })
      for (const [r, h] of RIM) for (let i = 0; i < SIDES; i++) {
        const w = i / SIDES * Math.PI * 2
        pos.push(m * (cx + Math.cos(w) * far[i] * r), y + h * thick, cz + Math.sin(w) * far[i] * r); mid.push(m * cx, y, cz); leaf.push(turn, r, side)
      }
      for (let q = 0; q + 1 < RIM.length; q++) for (let i = 0; i < SIDES; i++) {
        const a = base + q * SIDES + i, b = base + q * SIDES + (i + 1) % SIDES, c = a + SIDES, d = b + SIDES
        if (m > 0) index.push(a, b, d, a, d, c); else index.push(a, d, b, a, c, d)
      }
      count++
    })
  }
  cut(TAIL, tail, HIP, TIP, 0.2, 0.62, 0)
  for (const s of [-1, 1]) cut(ARM, arm, ELBOW, ARM[ARM.length - 1][1], 0.2, 0.42, s)
  return { pos: new Float32Array(pos), at: new Float32Array(mid), leaf: new Float32Array(leaf), index: new Uint32Array(index), count }
}
