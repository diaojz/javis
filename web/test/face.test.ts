import assert from 'node:assert/strict'
import { test } from 'node:test'
import { POINTS, settle, triangles } from '../src/face.ts'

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
