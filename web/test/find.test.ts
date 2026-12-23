import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pieces, words } from '../src/find.ts'

const hits = (t: string, q: string) => pieces(t, q).filter(p => p.hit).map(p => p.s)

test('query splits on spaces and Chinese punctuation, longest word first', () => {
  assert.deepEqual(words(' 海边，外婆家 海边 '), ['外婆家', '海边'])
  assert.deepEqual(words('  '), [])
})
test('every match is marked, ignoring case, and no text is lost', () => {
  assert.deepEqual(hits('Tea and tea', 'TEA'), ['Tea', 'tea'])
  assert.equal(pieces('在海边散步', '海边').map(p => p.s).join(''), '在海边散步')
})
test('regular expression characters are plain text', () => assert.deepEqual(hits('a+b (c)', 'a+b (c)'), ['a+b', '(c)']))
test('a match far down is brought to the front', () => {
  const p = pieces('字'.repeat(200) + '外婆', '外婆')
  assert.ok(p[0].s.startsWith('…') && p[0].s.length < 30); assert.equal(p[1].s, '外婆')
})
test('no literal match leaves the text whole', () => assert.deepEqual(pieces('散步', '大海'), [{ s: '散步', hit: false }]))
