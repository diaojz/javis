import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vad, wav } from '../src/vad.ts'

const run = (v: Vad, level: number, n: number, over = false) => Array.from({ length: n }, () => v.feed(level, over)).filter(Boolean)

test('a sentence starts at once and ends after a pause, not at a breath', () => {
  const v = new Vad()
  assert.deepEqual(run(v, 0.002, 60), [])
  assert.deepEqual(run(v, 0.08, 30), ['start'])
  assert.deepEqual(run(v, 0.002, 12), [])
  assert.deepEqual(run(v, 0.08, 20), [])
  assert.deepEqual(run(v, 0.002, 30), ['end'])
})
test('the silence after a real sentence is counted, that after a click is not', () => {
  const v = new Vad()
  run(v, 0.002, 30); run(v, 0.1, 20); assert.equal(v.still, 0)
  run(v, 0.002, 7); assert.equal(v.still, 7)
  run(v, 0.1, 1); assert.equal(v.still, 0)
  run(v, 0.002, 14); assert.equal(v.still, 0)
  run(v, 0.2, 5); run(v, 0.002, 7); assert.equal(v.still, 0)
})
test('a click is dropped', () => {
  const v = new Vad()
  assert.deepEqual([...run(v, 0.2, 5), ...run(v, 0.002, 30)], ['start', 'drop'])
})
test('his own quiet echo does not interrupt him, a voice does', () => {
  const v = new Vad()
  assert.deepEqual(run(v, 0.02, 200, true), [])
  assert.deepEqual(run(v, 0.1, 10, true), ['start'])
})
test('a steady new noise is taken for speech once only', () => {
  const v = new Vad()
  assert.deepEqual(run(v, 0.03, 4000), ['start', 'end'])
})
test('wav has a header and clips', () => {
  const d = new DataView(wav([new Float32Array([0, 2, -2])], 16000))
  assert.deepEqual([d.byteLength, d.getUint32(24, true), d.getInt16(46, true), d.getInt16(48, true)], [50, 16000, 32767, -32767])
})

test('a loud echo does not interrupt him, somebody louder than the echo does', () => {
  const v = new Vad(), voice = (i: number) => 0.12 + 0.08 * Math.sin(i / 3)
  const say = (n: number, back: number, me = 0) => Array.from({ length: n }, (_, i) => v.feed(Math.max(me, back * voice(i - 2)), true, voice(i))).filter(Boolean)
  assert.deepEqual(say(400, 0.5), [])
  assert.deepEqual(run(v, 0.003, 30), [])
  assert.deepEqual(say(200, 0.5), [])
  assert.deepEqual(say(20, 0.5, 0.35), ['start'])
})
