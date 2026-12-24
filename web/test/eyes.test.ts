import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Eyes } from '../src/eyes.ts'

/** How often each model looked while `there(t)` hands were in the picture. */
function play(there: (t: number) => number, ms: number) {
  const e = new Eyes(), log: { t: number; want: number }[] = []
  for (let t = 1000; t < 1000 + ms; t += 33) { const want = e.want(t); e.saw(t, Math.min(want, there(t - 1000))); log.push({ t: t - 1000, want }) }
  return log
}
test('one hand is followed by the quick model, with a glance now and then', () => {
  const slow = play(() => 1, 3300).filter(l => l.want === 2).length; assert.ok(slow >= 9 && slow <= 12, String(slow))
})
test('an empty picture never takes the slow model', () => { assert.ok(play(() => 0, 2000).every(l => l.want === 1)) })
test('a second hand is noticed soon, kept through a dropout, and let go afterwards', () => {
  const l = play(t => t < 1000 ? 1 : t > 2000 && t < 2300 ? 1 : t < 3000 ? 2 : 1, 5000)
  assert.ok(l.find(x => x.t > 1000 && x.want === 2)!.t < 1350); assert.ok(l.filter(x => x.t > 1400 && x.t < 3000).every(x => x.want === 2))
  assert.ok(l.filter(x => x.t > 3600 && x.want === 2).length < 7)
})
