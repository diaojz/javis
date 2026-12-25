import assert from 'node:assert/strict'
import test from 'node:test'
import { pieces, place } from '../src/marks.ts'

test('记得、推断、想象分得清，句号不掉', () => {
  const p = pieces('你说忙完这阵 [8]，说完自己都不信。[8]\n我偏向回去。你知道要腾地方。[推 22,8] 如果去了，那晚你会早睡。[想] 你定。')
  assert.deepEqual(p.map(x => x.kind), ['known', 'known', 'plain', 'guess', 'dream', 'plain'])
  assert.deepEqual(p[3].refs, [22, 8])
  assert.equal(p.map(x => x.text).join('').replace(/\s/g, ''), '你说忙完这阵，说完自己都不信。我偏向回去。你知道要腾地方。如果去了，那晚你会早睡。你定。')
})
test('连着的两个编号归同一句', () => { const p = pieces('那条还在清单上。[16][23]'); assert.equal(p.length, 1); assert.deepEqual(p[0].refs, [16, 23]) })
test('没有记号就是普通的话', () => assert.deepEqual(pieces('嗯。'), [{ text: '嗯。', kind: 'plain', refs: [] }]))
test('每团雾在星球上的位置固定且互不重叠', () => {
  const ps = Array.from({ length: 60 }, (_, i) => place(i))
  for (const [i, a] of ps.entries()) { assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-9); for (const b of ps.slice(i + 1)) assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.12) }
})
