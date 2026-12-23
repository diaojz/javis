import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pieces } from '../src/pieces.ts'

test('a long answer becomes few pieces and loses nothing', () => {
  const t = '这是一句话。'.repeat(150) + '长'.repeat(1200) + '\n完了'
  const p = pieces(t)
  assert.equal(p.join(''), t)
  assert.ok(p.every(x => x.length <= 500) && p.length <= 6)
  assert.deepEqual(pieces('你好。再见。'), ['你好。再见。'])
  assert.deepEqual(pieces(''), [])
})
