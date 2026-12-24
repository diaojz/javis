import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Glide } from '../src/glide.ts'

/** Readings every 33 ms of where the hand was 50 ms ago, frames every 16.7 ms. Returns the cursor per frame. */
function play(where: (t: number) => number, ms: number, held = false) {
  const g = new Glide(), xs: { t: number; x: number }[] = []
  let next = 0
  g.jump(where(-50), 0, 0)
  for (let t = 0; t < ms; t += 1000 / 60) { if (t >= next) { g.aim(where(t - 50), 0, t, !held); next += 1000 / 30 } g.step(t, 1 / 60); xs.push({ t, x: g.x }) }
  return xs
}
test('a moving cursor makes up for most of the delay of the camera', () => {
  const v = 900, late = play(t => v * t / 1000, 1000).slice(-20).map(p => (v * p.t / 1000 - p.x) / v * 1000)
  const mean = late.reduce((a, b) => a + b) / late.length; assert.ok(mean < 45 && mean > -5, String(mean))
})
test('it moves evenly between readings', () => {
  const xs = play(t => 900 * t / 1000, 1000).slice(-30), d = xs.slice(1).map((p, i) => p.x - xs[i].x); assert.ok(Math.min(...d) > 7 && Math.max(...d) < 23, `${Math.min(...d)} ${Math.max(...d)}`)
})
test('stopping does not shoot far past the goal, and ends exactly on it', () => {
  const xs = play(t => 900 * Math.min(t, 500) / 1000, 1200), most = Math.max(...xs.map(p => p.x)); assert.ok(most < 450 + 25, String(most)); assert.ok(Math.abs(xs.at(-1)!.x - 450) < 0.1)
})
test('trembling and a held cursor are never exaggerated', () => {
  for (const p of play(t => 100 + 1.5 * Math.sin(t / 20), 1000)) assert.ok(Math.abs(p.x - 100) < 1.8)
  const xs = play(t => Math.min(200, t), 1000, true); assert.ok(Math.max(...xs.map(p => p.x)) <= 200.01)
})
test('something to rest on beats the hand', () => {
  const g = new Glide(); g.jump(0, 0, 0); g.aim(300, 0, 33); for (let i = 0; i < 60; i++) g.step(40 + i * 16, 1 / 60, { x: 50, y: 60 }); assert.ok(Math.hypot(g.x - 50, g.y - 60) < 0.1)
})
