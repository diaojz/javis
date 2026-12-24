import assert from 'node:assert/strict'
import { test } from 'node:test'
import { echoes, Pcm } from '../src/echo.ts'

test('his own words are known when they come back, a question is not', () => {
  const said = '好的，今晚可以早点休息。我建议你先散步二十分钟，回来洗个热水澡。'
  assert.ok(echoes('我建议你先散步二十分钟', said))
  assert.ok(echoes('今晚可以早点休息我建议先散步。', said))
  assert.ok(!echoes('为什么要先散步，不能直接睡觉吗', said))
  assert.ok(!echoes('停', said) && !echoes('好的', said) && !echoes('', said))
})
test('samples survive being cut in the middle', () => {
  const b = new Uint8Array(new Int16Array([0, 16384, -32768, 100]).buffer), p = new Pcm()
  const got = [b.slice(0, 3), b.slice(3, 4), b.slice(4, 8)].flatMap(x => [...p.take(x)])
  assert.deepEqual(got, [0, 0.5, -1, 100 / 32768])
})
