import { CatmullRomCurve3, Vector3 } from 'three'
import { GROUND, HEART } from './glsl.ts'
import { clamp, hash, smooth } from './spring.ts'
import { curve } from './voyage.ts'

/** The body of the memory tree, worked out from the data alone: no canvas, no GPU.
 *  An old, leaning trunk braided from cords. Every topic owns a cord that becomes its limb and carries one flat cloud of leaves;
 *  every kind of memory is a root; inside a cloud the limb forks again and again until each memory has a twig of its own.
 *
 *  `w` is the way along the wood, the same everywhere: 0 the tip of a root, .2 the foot of the trunk, .45 where a limb leaves, .7 its end, 1 a leaf. */
export const FOOT = 0.2, FORK = 0.45, TIP = 0.7
export interface Cord { p: Vector3[]; r: number[]; w: number[]; topic: number; arm: number; main: boolean }
export interface Twig { p: [Vector3, Vector3, Vector3, Vector3]; r0: number; r1: number; w0: number; w1: number; topic: number; up: number }
export interface Pad { x: number; y: number; z: number; size: number }

const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
const TAU = Math.PI * 2, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
/** The middle of the trunk leans and comes back; it passes through the heart. */
const midX = curve([[-1.6, 0.20], [-1.0, 0.13], [-0.3, 0.01], [HEART, 0], [0.62, -0.10], [1.1, -0.04], [1.7, 0.16]])
const midZ = curve([[-1.6, 0.05], [-1.0, 0.07], [-0.3, 0.01], [HEART, 0], [0.62, 0.02], [1.1, -0.06], [1.7, -0.12]])
/** How far the cords stand from it: a wide foot, a waist, the hollow of the heart, a neck. */
const girth = curve([[-1.6, 0.66], [-1.32, 0.43], [-0.85, 0.265], [-0.34, 0.215], [HEART, 0.285], [0.55, 0.215], [0.9, 0.17], [1.5, 0.06]])
/** How far the cords wind around each other, in radians for every unit of height. */
const TWIST = 1.55

/** Where the clouds of leaves hang: low in front, higher behind, one on top, and never quite symmetrical. In the order they stand around the trunk. */
export function pads(shares: number[]): Pad[] {
  const N = shares.length, top = N > 2 ? Math.floor(N / 2) : -1, many = clamp((N - 6) / 8)
  let n = 0
  return shares.map((share, k) => {
    const size = Math.min(0.92, 0.36 + 1.00 * Math.sqrt(share))
    if (k === top) return { x: 0.14, y: 1.60, z: -0.16, size: Math.min(0.80, size) }
    const M = N - (top < 0 ? 0 : 1), t = M === 1 ? 0.3 : n / (M - 1), odd = n++ % 2, a = -(50 + 260 * t) * Math.PI / 180, front = Math.cos(a), side = Math.sin(a)
    const r = 1.50 + 0.22 * Math.abs(side) + (odd ? 0.16 : -0.05) + many * (odd ? 0.32 : -0.22)
    return { x: side * r * (side > 0 ? 1.06 : 0.97), y: 0.80 - (front > 0 ? 0.10 : 0.50) * front + (side > 0 ? 0.13 : -0.07) + (odd ? 0.10 : -0.06) + 0.10 * (hash(k + 2) - 0.5), z: front * r * 0.94, size }
  })
}
export const rootAngle = (i: number, arms: number) => (i / arms) * TAU + 0.55 + 0.35 * hash(i + 60)

/** A root that runs straight at the viewer, or straight away, is seen end on and looks like a stump. This turns it to the nearer side. */
export const aside = (a: number) => { const b = wrap(a + 0.12), c = Math.abs(b) < TAU / 4 ? b : wrap(b + TAU / 2); return a + (c < 0 ? -1 : 1) * 0.62 * Math.max(0, 1 - Math.abs(c) / 1.1) }

/** All the thick wood, as cords that run without a break from the tip of a root to the end of a limb. */
export function cords(at: Pad[], shares: number[], arms: number): Cord[] {
  const K = at.length, plan = at.map((_, k) => ({ topic: k, main: true, q: 0 }))
  // Large topics get more cords, and there are always enough to close the trunk.
  const M = Math.max(15, arms, Math.min(22, K + 6))
  for (let j = 0; plan.length < M; j++) { let k = 0, best = -1; for (let i = 0; i < K; i++) { const s = shares[i] / plan.filter(c => c.topic === i).length ** 1.5; if (s > best) { best = s; k = i } } plan.push({ topic: k, main: false, q: j + 1 }) }
  const azimuth = (k: number) => Math.atan2(at[k].x, at[k].z)
  plan.sort((a, b) => azimuth(a.topic) - azimuth(b.topic) || a.q - b.q)
  return plan.map(({ topic, main }, j) => {
    const h = at[topic], az = azimuth(topic), id = j * 13.7 + 1, q = (i: number) => hash(id + i) - 0.5
    const reach = Math.hypot(h.x, h.z), apex = reach < 0.6, y0 = apex ? 1.12 : clamp(h.y - 0.36, 0.44, 0.98), slot = -Math.PI + (j + 0.5) / M * TAU
    // Which way round the trunk a cord goes to get from its place at the foot to its limb.
    const turn = wrap(az - slot), fat = 0.064 * (15 / M) ** 0.6 * (1 + 0.45 * q(1)) + 0.014
    const pts: Vector3[] = [], r: number[] = [], w: number[] = [], add = (v: Vector3, rad: number, way: number) => { pts.push(v); r.push(rad); w.push(way) }
    const ring = (y: number) => {
      let a = slot + turn * smooth((y - 0.28) / Math.max(0.1, y0 - 0.2)) + TWIST * (y - 0.28) + 0.10 * Math.sin(y * 5 + j)
      const open = Math.exp(-(((y - HEART) / 0.27) ** 2)); a -= 0.30 * open * Math.sin(3 * (a - Math.PI / 3))      // the cords gather into three pillars: three windows on the heart
      const g = girth(y) * (1 + 0.16 * q(2) + 0.12 * Math.sin(y * 3.1 + j * 2.4)); return V(midX(y) + Math.sin(a) * g, y, midZ(y) + Math.cos(a) * g)
    }
    // The root, from its tip inwards. Cords next to each other share a root; every kind of memory has at least one.
    const arm = Math.floor(j / M * arms), base = slot + TWIST * (-1.5 - 0.28), ra = aside(base + wrap(rootAngle(arm, arms) - base) * 0.55 + 0.5 * q(3)), far = 1.15 + 1.25 * hash(id + 4) ** 1.3 + (main ? 0.25 : 0)
    const lie = (l: number, a: number, y: number) => V(midX(-1.6) + Math.sin(a) * l, GROUND + y, midZ(-1.6) + Math.cos(a) * l)
    add(lie(far, ra + 0.24 * q(5), -0.075), 0.007, 0)
    add(lie(far * 0.76, ra + 0.20 * q(6), -0.040 + 0.02 * q(7)), fat * 0.34, 0.05)
    add(lie(far * 0.52, ra - 0.16 * q(8), -0.012 + 0.03 * hash(id + 9)), fat * 0.62, 0.10)
    add(lie(0.36 + far * 0.20, ra + 0.20 * q(10), 0.035 + 0.05 * hash(id + 11)), fat * 0.92, 0.15)
    for (const y of [-1.30, -1.02, -0.72, -0.42, -0.14, 0.10, 0.34]) add(ring(y), fat * (y < -1.2 ? 1.12 : 1 - 0.10 * Math.exp(-(((y - HEART) / 0.25) ** 2))), FOOT + (FORK - FOOT) * (y + 1.30) / (y0 + 1.30))
    if (y0 > 0.56) add(ring(0.56), fat * 0.96, FOOT + (FORK - FOOT) * 1.86 / (y0 + 1.30))
    if (y0 > 0.82) add(ring(0.80), fat * 0.90, FOOT + (FORK - FOOT) * 2.10 / (y0 + 1.30))
    // The limb: one easy sweep from the trunk to under its cloud. It never climbs above both of its ends by much, or it looks like a bent pipe.
    const from = V(midX(y0), y0, midZ(y0)), out = V(h.x - from.x, 0, h.z - from.z), len = out.length(), d = out.clone().normalize(), s = V(d.z, 0, -d.x), end = 0.012 + 0.030 * Math.sqrt(shares[topic] * 3), thick = main ? 0.052 + 0.062 * Math.sqrt(shares[topic]) : fat * 0.62
    const way = (k: number) => FORK + (TIP - FORK) * k, jog = (hash(topic + 5) - 0.5) * 0.20, wind = (k: number) => main ? V() : s.clone().multiplyScalar(Math.cos(k * 9 + j) * thick * 1.25).add(V(0, Math.sin(k * 9 + j) * thick * 1.25, 0))
    const limb = (k: number, side: number, y: number) => from.clone().addScaledVector(d, len * k).addScaledVector(s, side).setY(y).add(wind(k))
    if (apex) { add(limb(0.35, 0.08, y0 + 0.02), thick, way(0.1)); add(limb(0.8, -0.05, y0 + 0.22), thick * 0.8, way(0.5)); add(V(h.x, h.y - 0.25, h.z).add(wind(1).multiplyScalar(0.3)), end, TIP) }
    else {
      const rise = (k: number) => y0 + (h.y - 0.24 - y0) * k + (0.07 + 0.03 * hash(topic + 8)) * Math.sin(Math.PI * k)
      add(limb(0.20, jog * 0.4, rise(0.20)), thick * 1.05, way(0.14))
      add(limb(0.42, jog, rise(0.42)), thick * 0.88, way(0.38))
      add(limb(0.66, jog * 0.5, rise(0.66)), thick * (main ? 0.66 : 0.45), way(0.66))
      add(limb(main ? 0.93 : 0.82, -jog * 0.18, rise(main ? 0.93 : 0.82)), main ? end : 0.006, main ? TIP : way(0.85))
    }
    const c = new CatmullRomCurve3(pts, false, 'centripetal'), n = 84, last = pts.length - 1, line: Vector3[] = [], rr: number[] = [], ww: number[] = []
    for (let i = 0; i <= n; i++) { const t = i / n, x = t * last, a = Math.min(last - 1, Math.floor(x)), f = x - a; line.push(c.getPoint(t)); rr.push(r[a] + (r[a + 1] - r[a]) * f); ww.push(w[a] + (w[a + 1] - w[a]) * f) }
    return { p: line, r: rr, w: ww, topic, arm, main }
  })
}

export interface Body { position: Float32Array; normal: Float32Array; /** nearest point on the cord's own line */ core: Float32Array; /** way, depth of the seam 0..1, length along the cord, number of the cord */ info: Float32Array; /** the way the grain runs, and how far along it, in scene units */ grain: Float32Array; /** a direction across the grain that turns as little as it can */ across: Float32Array; index: Uint32Array }

/** Melt the cords into one piece of wood. Where two of them touch they flow into each other, and how much they do is kept as the seam:
 *  that is where light comes through. A distance field on a grid, then one vertex per cell that the surface passes ("surface nets"). */
export function melt(cs: Cord[], cell = 0.029, soft = 0.020): Body {
  const pad = 0.095, lo = V(1e9, 1e9, 1e9), hi = V(-1e9, -1e9, -1e9)
  for (const c of cs) for (const p of c.p) { lo.min(p); hi.max(p) }
  lo.subScalar(0.22); hi.addScalar(0.22)
  const X = Math.ceil((hi.x - lo.x) / cell) + 1, Y = Math.ceil((hi.y - lo.y) / cell) + 1, Z = Math.ceil((hi.z - lo.z) / cell) + 1, all = X * Y * Z, sy = X, sz = X * Y
  const sum = new Float32Array(all), near = new Float32Array(all).fill(9), own = new Uint8Array(all), at = new Float32Array(all), now = new Float32Array(all).fill(9), nowAt = new Float32Array(all)
  let touched: number[] = []
  cs.forEach((c, id) => {
    for (let i = 0; i < c.p.length - 1; i++) {
      const a = c.p[i], b = c.p[i + 1], dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l2 = dx * dx + dy * dy + dz * dz || 1e-9, R = Math.max(c.r[i], c.r[i + 1]) + pad
      const x0 = Math.floor((Math.min(a.x, b.x) - R - lo.x) / cell) + 1, x1 = Math.floor((Math.max(a.x, b.x) + R - lo.x) / cell), y0 = Math.floor((Math.min(a.y, b.y) - R - lo.y) / cell) + 1, y1 = Math.floor((Math.max(a.y, b.y) + R - lo.y) / cell), z0 = Math.floor((Math.min(a.z, b.z) - R - lo.z) / cell) + 1, z1 = Math.floor((Math.max(a.z, b.z) + R - lo.z) / cell)
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = lo.x + x * cell - a.x, py = lo.y + y * cell - a.y, pz = lo.z + z * cell - a.z, t = clamp((px * dx + py * dy + pz * dz) / l2), d = Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (c.r[i] + (c.r[i + 1] - c.r[i]) * t)
        if (d > pad) continue
        const k = x + y * sy + z * sz
        if (now[k] === 9) touched.push(k)
        if (d < now[k]) { now[k] = d; nowAt[k] = i + t }
      }
    }
    for (const k of touched) { const d = now[k]; sum[k] += Math.exp(-d / soft); if (d < near[k]) { near[k] = d; own[k] = id; at[k] = nowAt[k] } now[k] = 9 }
    touched = []
  })
  const F = new Float32Array(all)
  for (let k = 0; k < all; k++) F[k] = sum[k] > 0 ? -Math.log(sum[k]) * soft : pad
  const frames = cs.map(c => {
    const e = V(0.31, 0, 0.95), out: { t: Vector3; e: Vector3; l: number }[] = []; let l = 0
    c.p.forEach((p, i) => { const a = c.p[Math.max(0, i - 1)], b = c.p[Math.min(c.p.length - 1, i + 1)], t = b.clone().sub(a).normalize(); if (i) l += p.distanceTo(c.p[i - 1]); e.addScaledVector(t, -e.dot(t)); if (e.lengthSq() < 1e-4) e.set(t.y, t.z, t.x).addScaledVector(t, -(t.y * t.x + t.z * t.y + t.x * t.z)); e.normalize(); out.push({ t, e: e.clone(), l }) })
    return out
  }), grain: number[] = [], across: number[] = []
  const pos: number[] = [], nor: number[] = [], core: number[] = [], info: number[] = [], ix: number[] = [], cellOf = new Int32Array(all).fill(-1), step = [1, sy, sz]
  const corner = [0, 1, sy, sy + 1, sz, sz + 1, sz + sy, sz + sy + 1], edges: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
  const mix8 = (f: (k: number) => number, k: number, u: number, v: number, w: number) => { let s = 0; for (let i = 0; i < 8; i++) s += f(k + corner[i]) * (i & 1 ? u : 1 - u) * (i & 2 ? v : 1 - v) * (i & 4 ? w : 1 - w); return s }
  for (let z = 1; z < Z - 2; z++) for (let y = 1; y < Y - 2; y++) for (let x = 1; x < X - 2; x++) {
    const k = x + y * sy + z * sz
    let m = 0
    for (let i = 0; i < 8; i++) if (F[k + corner[i]] < 0) m |= 1 << i
    if (m === 0 || m === 255) continue
    let n = 0, u = 0, v = 0, w = 0
    for (const [a, b] of edges) {
      const fa = F[k + corner[a]], fb = F[k + corner[b]]
      if (fa < 0 === fb < 0) continue
      const t = fa / (fa - fb); n++
      u += (a & 1) + ((b & 1) - (a & 1)) * t; v += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; w += (a >> 2) + ((b >> 2) - (a >> 2)) * t
    }
    u /= n; v /= n; w /= n
    const g = step.map(s => mix8(i => F[i + s] - F[i - s], k, u, v, w)), l = Math.hypot(...g) || 1
    let best = k; for (const c of corner) if (near[k + c] < near[best]) best = k + c
    const c = cs[own[best]], s = at[best], i = Math.min(c.p.length - 2, Math.floor(s)), f = s - i, q = c.p[i].clone().lerp(c.p[i + 1], f)
    cellOf[k] = pos.length / 3
    pos.push(lo.x + (x + u) * cell, lo.y + (y + v) * cell, lo.z + (z + w) * cell); nor.push(g[0] / l, g[1] / l, g[2] / l); core.push(q.x, q.y, q.z)
    info.push(c.w[i] + (c.w[i + 1] - c.w[i]) * f, clamp(mix8(i => Math.min(near[i], pad), k, u, v, w) / (soft * 0.75)), s / c.p.length, own[best])
    const fr = frames[own[best]], fa0 = fr[i], fb0 = fr[i + 1]; grain.push(fa0.t.x + (fb0.t.x - fa0.t.x) * f, fa0.t.y + (fb0.t.y - fa0.t.y) * f, fa0.t.z + (fb0.t.z - fa0.t.z) * f, fa0.l + (fb0.l - fa0.l) * f); across.push(fa0.e.x + (fb0.e.x - fa0.e.x) * f, fa0.e.y + (fb0.e.y - fa0.e.y) * f, fa0.e.z + (fb0.e.z - fa0.e.z) * f)
  }
  for (let z = 1; z < Z - 2; z++) for (let y = 1; y < Y - 2; y++) for (let x = 1; x < X - 2; x++) {
    const k = x + y * sy + z * sz, inside = F[k] < 0
    for (let e = 0; e < 3; e++) {
      if (F[k + step[e]] < 0 === inside) continue
      const s = step[(e + 1) % 3], t = step[(e + 2) % 3], a = cellOf[k], b = cellOf[k - s], c = cellOf[k - s - t], d = cellOf[k - t]
      if (a < 0 || b < 0 || c < 0 || d < 0) continue
      if (inside) ix.push(a, b, c, a, c, d); else ix.push(a, c, b, a, d, c)
    }
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), core: new Float32Array(core), info: new Float32Array(info), grain: new Float32Array(grain), across: new Float32Array(across), index: new Uint32Array(ix) }
}

/** Inside one cloud: from the end of the limb the wood forks until no twig has more than `few` leaves. Fills `owner` with the twig each leaf grows from.
 *  Branches get thinner so that a branch and the ones it splits into carry about the same wood, as real trees do. */
export function fork(ids: number[], leaf: (i: number) => Vector3, from: Vector3, dir: Vector3, topic: number, few: number, out: Twig[], owner: Int32Array) {
  const thin = Math.min(1, 0.036 / (0.0042 * Math.max(1, ids.length) ** 0.44)), width = (n: number) => Math.max(0.0016, 0.0042 * thin * n ** 0.44)
  const go = (set: number[], a: Vector3, da: Vector3, n0: number, up: number, depth: number, w0: number) => {
    const c = V(); for (const i of set) c.add(leaf(i)); c.divideScalar(set.length)
    const last = set.length <= few || depth > 9, b = a.clone().lerp(c, last ? 0.70 : 0.52); b.y += last ? -0.012 : -0.030 + 0.012 * depth
    const id = out.length, l = a.distanceTo(b), db = b.clone().sub(a).normalize().multiplyScalar(0.72).addScaledVector(da, 0.28).normalize(), w1 = w0 + (1 - w0) * (last ? 0.72 : 0.36)
    const knot = (i: number) => (hash(id * 5.3 + topic * 17 + i) - 0.5) * 0.30 * l
    out.push({ p: [a.clone(), a.clone().addScaledVector(da, l * 0.36).add(V(knot(1), knot(2) * 0.4, knot(3))), b.clone().addScaledVector(db, -l * 0.34).add(V(knot(4), knot(5) * 0.4, knot(6))), b.clone()], r0: n0, r1: width(set.length), w0, w1, topic, up })
    if (last) { for (const i of set) owner[i] = id; return }
    split(set, b, db, id, depth + 1, w1, 2)
  }
  const split = (set: number[], b: Vector3, db: Vector3, up: number, depth: number, w: number, ways: number) => {
    // Around the point where it forks, cut the leaves into sectors of equal number: branches then never cross.
    const turned = set.map(i => { const p = leaf(i); return { i, a: Math.atan2(p.x - b.x, p.z - b.z) } }).sort((x, y) => x.a - y.a)
    let cut = 0, gap = 0; turned.forEach((t, k) => { const g = k ? t.a - turned[k - 1].a : t.a + TAU - turned[turned.length - 1].a; if (g > gap) { gap = g; cut = k } })
    const row = [...turned.slice(cut), ...turned.slice(0, cut)].map(t => t.i), n = Math.min(ways, row.length)
    for (let k = 0, s = 0; k < n; k++) { const left = n - k, m = k === n - 1 ? row.length - s : Math.max(1, Math.round((row.length - s) / left * (1 + 0.5 * (hash(row[s] + depth) - 0.5)))); if (m > 0 && s < row.length) go(row.slice(s, s + m), b, db, width(row.length) * (0.62 + 0.3 * m / row.length), up, depth, w); s += m }
  }
  if (ids.length) split(ids, from, dir, -1, 0, TIP, ids.length > 12 ? 5 : 3)
}

/** How high the leaves of a cloud stand over its middle plane, this far out: round on top, and the rim hangs a little. */
export const dome = (l: number, size: number) => size * (0.50 * Math.sqrt(Math.max(0, 1 - (l / size / 1.16) ** 2)) - 0.20)
/** The outline of a cloud is not a circle. */
export const rim = (a: number, seed: number) => 1 + 0.11 * Math.sin(2 * a + seed * 2.1) + 0.07 * Math.sin(3 * a + seed * 4.7) + 0.04 * Math.sin(5 * a + seed)

/** Lay the memories of one topic out as a flat cloud, x y z w for each. What differs most in the data becomes the two level directions, the third the height,
 *  the fourth stays the fourth; then everybody gets room. Neighbours in the data stay neighbours here. */
export function cloud(ps: number[][], size: number, seed: number, flat: number): Float32Array {
  const n = ps.length, out = new Float32Array(n * 4)
  if (!n) return out
  const mid = [0, 1, 2, 3].map(i => ps.reduce((s, p) => s + p[i], 0) / n), c = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => ps.reduce((s, p) => s + (p[i] - mid[i]) * (p[j] - mid[j]), 0) / n)), axes: number[][] = [], wide: number[] = []
  for (let k = 0; k < 4; k++) {
    let v = [0.9, 0.5, 0.3, 0.2].map((x, i) => x + 0.1 * hash(k * 4 + i))
    for (let t = 0; t < 40; t++) {
      let u = c.map(r => r.reduce((s, x, j) => s + x * v[j], 0))
      for (const a of axes) { const d = a.reduce((s, x, i) => s + x * u[i], 0); u = u.map((x, i) => x - d * a[i]) }
      const l = Math.hypot(...u)
      if (l < 1e-12) { u = v; for (const a of axes) { const d = a.reduce((s, x, i) => s + x * u[i], 0); u = u.map((x, i) => x - d * a[i]) } const m = Math.hypot(...u) || 1; v = u.map(x => x / m); break }
      v = u.map(x => x / l)
    }
    axes.push(v); wide.push(Math.sqrt(Math.max(1e-9, c.reduce((s, r, i) => s + v[i] * r.reduce((q, x, j) => q + x * v[j], 0), 0))))
  }
  const q = ps.map(p => axes.map((a, k) => a.reduce((s, x, i) => s + x * (p[i] - mid[i]), 0) / wide[k]))
  const by = q.map((v, i) => ({ i, l: Math.hypot(v[0], v[1]) })).sort((a, b) => a.l - b.l), X = new Float32Array(n), Z = new Float32Array(n)
  by.forEach(({ i }, r) => { const a = Math.atan2(q[i][0], q[i][1]) + (hash(i + seed) - 0.5) * 0.02, l = n === 1 ? 0 : size * Math.sqrt((r + 0.5) / n) * rim(a, seed); X[i] = Math.sin(a) * l; Z[i] = Math.cos(a) * l })
  const gap = n === 1 ? 1 : 1.72 * size / Math.sqrt(n), rounds = n > 1500 ? 10 : 30
  for (let t = 0; t < rounds; t++) {
    const cells = new Map<number, number[]>(), at = (x: number, z: number) => Math.floor(x / gap + 500) * 1009 + Math.floor(z / gap + 500)
    for (let i = 0; i < n; i++) { const k = at(X[i], Z[i]), l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]) }
    for (let i = 0; i < n; i++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of cells.get(at(X[i] + a * gap, Z[i] + b * gap)) ?? []) {
      if (j <= i) continue
      let x = X[j] - X[i], z = Z[j] - Z[i], d = Math.hypot(x, z)
      if (d >= gap) continue
      if (d < 1e-5) { x = hash(i + j) - 0.5; z = hash(i - j) - 0.5; d = Math.hypot(x, z) || 1 }
      const m = (gap - Math.min(gap, d)) * 0.32 / d; X[i] -= x * m; Z[i] -= z * m; X[j] += x * m; Z[j] += z * m
    }
    for (let i = 0; i < n; i++) { const l = Math.hypot(X[i], Z[i]), most = size * rim(Math.atan2(X[i], Z[i]), seed); if (l > most) { X[i] *= most / l; Z[i] *= most / l } }
  }
  for (let i = 0; i < n; i++) out.set([X[i], (dome(Math.hypot(X[i], Z[i]), size) + (0.09 * clamp(q[i][2], -1.6, 1.6) + 0.055 * Math.sin(X[i] / size * 5.1 + seed) * Math.cos(Z[i] / size * 4.3 + seed * 2)) * size) / flat, Z[i], 0.22 * size * clamp(q[i][3], -1.6, 1.6)], i * 4)
  return out
}

/** The one of these that a newcomer is most like. */
export function kin(p: number[], ps: number[][]): number {
  let best = 0, least = Infinity
  ps.forEach((q, i) => { const d = q.reduce((s, x, k) => s + (x - p[k]) ** 2, 0); if (d < least) { least = d; best = i } })
  return best
}
/** The same cloud with newcomers, the last `late` of `ps`: each hangs in the widest gap beside its kin, and nobody who was there moves. */
export function joined(ps: number[][], late: number, size: number, seed: number, flat: number): Float32Array {
  const n = ps.length, old = ps.slice(0, n - late), out = new Float32Array(n * 4), gap = 1.72 * size / Math.sqrt(Math.max(4, old.length))
  out.set(cloud(old, size, seed, flat))
  for (let i = old.length; i < n; i++) {
    const j = old.length ? kin(ps[i], old) * 4 : 0, x = out[j], z = out[j + 2], up = out[j + 1] - dome(Math.hypot(x, z), size) / flat
    let best = [x, z], most = -Infinity
    for (let k = 0; k < 36; k++) {
      const a = k * 2.39996 + i, r = gap * (0.45 + 0.25 * (k % 3)), X = x + Math.sin(a) * r, Z = z + Math.cos(a) * r
      if (Math.hypot(X, Z) > size * rim(Math.atan2(X, Z), seed)) continue
      let room = gap
      for (let o = 0; o < i; o++) room = Math.min(room, Math.hypot(out[o * 4] - X, out[o * 4 + 2] - Z))
      if (room - 0.1 * r > most) { most = room - 0.1 * r; best = [X, Z] }
    }
    out.set([best[0], dome(Math.hypot(...best), size) / flat + up, best[1], out[j + 3]], i * 4)
  }
  return out
}

/** The way light takes to one leaf: its root, the trunk, the limb of its topic, every fork, the leaf. `n` points, evenly spaced along `w`. */
export function route(cs: Cord[], twigs: Twig[], topic: number, arm: number, twig: number, leaf: Vector3, n: number): Vector3[] {
  const limb = cs.find(c => c.topic === topic && c.main) ?? cs[0], root = cs.find(c => c.arm === arm) ?? limb, chain: Twig[] = []
  for (let t = twig; t >= 0; t = twigs[t].up) chain.unshift(twigs[t])
  const on = (c: Cord, w: number) => { let i = 0; while (i < c.w.length - 2 && c.w[i + 1] < w) i++; return c.p[i].clone().lerp(c.p[i + 1], clamp((w - c.w[i]) / ((c.w[i + 1] - c.w[i]) || 1))) }
  const end = chain[chain.length - 1]
  return Array.from({ length: n }, (_, k) => {
    const w = k / (n - 1)
    if (w < TIP || !end) return on(root, w).lerp(on(limb, w), smooth((w - 0.2) / 0.08))
    const t = chain.find(t => w <= t.w1)
    if (!t) return end.p[3].clone().lerp(leaf, clamp((w - end.w1) / (1 - end.w1)))
    return bezier(t.p, clamp((w - t.w0) / (t.w1 - t.w0)))
  })
}
export function bezier(p: Twig['p'], t: number) { const u = 1 - t; return V().addScaledVector(p[0], u * u * u).addScaledVector(p[1], 3 * u * u * t).addScaledVector(p[2], 3 * u * t * t).addScaledVector(p[3], t * t * t) }

/** Topics differ a little in colour, in degrees, never so much that the tree falls apart. */
export const lean = (K: number, k: number) => K > 1 ? -26 + 60 * (((k * 5) % K) / (K - 1)) : 0
/** The colour of a topic's light in degrees: from sea green over blue to violet, a little to one side or the other for each person.
 *  It keeps away from coral (hue 11), which says "found" and nothing else. */
export const tone = (hue: number, K: number, k: number) => 176 + 12 * Math.sin(hue / 180 * Math.PI) + 88 * (lean(K, k) + 26) / 60
