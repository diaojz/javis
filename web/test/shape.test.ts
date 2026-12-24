import assert from 'node:assert/strict'
import { test } from 'node:test'
import { body, ELBOW, head, HIP, leaves, skin, TIP } from '../src/shape.ts'

test('the skin of the head is closed and looks outwards', () => {
  const s = skin(head, [-0.9, -1.2, -1.1], [0.9, 1.2, 1.1], 0.08), edges = new Map<string, number>()
  assert.ok(s.index.length > 3000)
  for (let i = 0; i < s.index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = s.index[i + k], b = s.index[i + (k + 1) % 3], key = a < b ? `${a}-${b}` : `${b}-${a}`
    edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1))
  }
  assert.ok([...edges.values()].every(n => n === 0), 'every edge is used once in each direction')
  for (let i = 0; i < s.pos.length; i += 3) assert.ok(Math.abs(head(s.pos[i], s.pos[i + 1], s.pos[i + 2])) < 0.02)
})

test('head and body do not touch: light passes between them', () => {
  for (let y = -1.3; y < -0.6; y += 0.02) assert.ok(!(head(0, y, 0) < 0 && body(0, y, 0) < 0))
})

test('every leaf lies on the figure, below the solid part and above the ground', () => {
  const l = leaves()
  assert.ok(l.count > 40)
  for (let i = 0; i < l.at.length; i += 3) {
    const [x, y, z] = l.at.subarray(i, i + 3), side = l.leaf[i + 2]
    assert.ok(y < (side ? ELBOW : HIP) && y > TIP)
    assert.ok(body(x, y, z) < 0.02, `leaf at ${x}, ${y}, ${z}`)
    assert.equal(Math.sign(x) || 0, side)
  }
})
