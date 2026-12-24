import assert from 'node:assert/strict'
import { test } from 'node:test'
import { POINTS, features, refine, settle, triangles } from '../src/face.ts'

const net = (...ts: number[][]) => ts.flatMap(([a, b, c]) => [{ start: a, end: b }, { start: b, end: c }, { start: c, end: a }])

test('a hole in the net is closed, the outline stays open', () => {
  // A square ring: outer corners 0-3, inner corners 4-7.
  const ring = [0, 1, 2, 3].flatMap(i => { const j = (i + 1) % 4; return [[i, j, i + 4], [j, j + 4, i + 4]] })
  // One more point outside makes the outline the longest rim.
  const { tri, rim } = triangles(net(...ring, [0, 1, 8]))
  assert.equal(tri.length / 3, 9 + 2)
  assert.deepEqual([...rim].sort(), [0, 1, 2, 3, 8])
})

test('iris points never end up in the net', () => {
  assert.equal(triangles(net([0, 1, 2], [1, 2, POINTS + 3])).tri.length, 3)
})

test('a tilted head is turned upright and gets a standard size', () => {
  const pts = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 })), a = 0.4
  const put = (i: number, x: number, y: number) => { pts[i] = { x: 0.5 + (x * Math.cos(a) - y * Math.sin(a)) * 0.2, y: 0.5 + (x * Math.sin(a) + y * Math.cos(a)) * 0.2, z: 0 } }
  put(234, -1, 0); put(454, 1, 0); put(10, 0, -1.2); put(152, 0, 1.2)
  for (const [i, x] of [[33, -0.6], [133, -0.2], [362, 0.2], [263, 0.6]]) put(i, x, -0.1)
  const out = settle(pts, 1000, 1000), at = (i: number) => out.slice(i * 3, i * 3 + 3)
  assert.ok(Math.abs(at(454)[0] - at(234)[0] - 1) < 1e-3)
  assert.ok(Math.abs(at(454)[1] - at(234)[1]) < 1e-3)
  assert.ok(at(10)[1] > 0 && at(152)[1] < 0 && Math.abs(at(10)[0]) < 1e-3)
})

test('a refined net has four times the triangles, stays closed and keeps picture and place together', () => {
  // A 3 x 3 grid, flat, with the picture laid straight over it.
  const pos: number[] = [], uv: number[] = [], tri: number[] = []
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { pos.push(x, y, 0); uv.push(x / 2, y / 2) }
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { const a = y * 3 + x; tri.push(a, a + 1, a + 3, a + 1, a + 4, a + 3) }
  const r = refine(pos, uv, tri)
  assert.equal(r.tri.length, tri.length * 4)
  assert.equal(r.pos.length / 3, 9 + 16)
  assert.ok(Math.max(...r.tri) < 25 && r.pos.every(Number.isFinite))
  for (let i = 0; i < 25; i++) { assert.ok(Math.abs(r.pos[i * 3] / 2 - r.uv[i * 2]) < 1e-9); assert.equal(r.pos[i * 3 + 2], 0) }
})
test('the light of the room goes, a dark brow stays, and what is outside the face does not matter', () => {
  const n = 96, on = new Float32Array(n * n), grey = new Float32Array(n * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x; on[i] = Math.hypot(x - 48, y - 48) < 40 ? 1 : 0
    grey[i] = on[i] ? 0.3 + 0.5 * x / n : 0
    if (Math.abs(y - 36) < 3 && Math.abs(x - 48) < 8) grey[i] *= 0.3
  }
  const { mark, deep } = features(grey, on, n), at = (x: number, y: number) => mark[y * n + x]
  assert.ok(Math.abs(at(30, 62) - at(66, 62)) < 0.05, 'both cheeks alike')
  assert.ok(at(48, 36) < 0.3, 'the brow is dark')
  assert.ok(Math.abs(at(48, 86) - 0.5) < 0.1, 'no dark border')
  assert.ok(deep[48 * n + 48] > 0.95 && deep[0] === 0 && deep[48 * n + 9] < 0.3)
})
