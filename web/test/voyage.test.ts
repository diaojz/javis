import assert from 'node:assert/strict'
import { test } from 'node:test'
import { curve, flight, LAND, Voyage } from '../src/voyage.ts'

/** Lets time pass until the way comes to rest. */
const settle = (w: Voyage, dt = 1 / 60) => { let t = 0; while ((w.pulling || !w.still) && t < 60) { w.step(dt); t += dt } return t }
const pull = (w: Voyage, f: number, n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) { w.zoom(f); w.step(dt) } }

test('each click leads to the next stop, a second one on the way to the one after it', () => {
  const w = new Voyage()
  w.onward(); assert.ok(settle(w) < 15); assert.equal(w.p, LAND)
  w.onward(); assert.ok(settle(w) < 15); assert.equal(w.p, 1)
  const q = new Voyage()
  q.onward(); q.step(0.1); q.onward(); assert.equal(q.dest, 1)
})

test('a pull carries on to the next stop in its direction, a twitch falls back', () => {
  const w = new Voyage()
  pull(w, 0.97, 20); settle(w); assert.equal(w.p, LAND)
  pull(w, 0.99, 3); settle(w); assert.equal(w.p, LAND)
  pull(w, 1.03, 20); settle(w); assert.equal(w.p, 0)
})

test('while the hands hold still it waits for them', () => {
  const w = new Voyage()
  pull(w, 0.97, 20)
  for (let i = 0; i < 120; i++) w.step(1 / 60, true)
  assert.ok(w.pulling && w.p > 0 && w.p < LAND)
})

test('skip is quick, leaving goes all the way up, and 15 fps arrives like 60', () => {
  const w = new Voyage()
  w.skip(); assert.ok(settle(w) < 5); assert.equal(w.p, 1)
  w.leave(); settle(w, 1 / 15); assert.equal(w.p, 0)
})

test('the way never leaves its range, however wild the wheel', () => {
  const w = new Voyage()
  for (let i = 0; i < 200; i++) { w.zoom(i % 7 ? 0.01 : 100); w.step(1 / 30); assert.ok(w.p >= 0 && w.p <= 1) }
})

test('a curve meets its points and does not overshoot; the flight only ever comes closer', () => {
  const c = curve([[0, 0], [0.5, 1], [1, 1]])
  assert.deepEqual([c(0), c(0.5), c(1)], [0, 1, 1])
  let last = Infinity
  for (let p = 0; p <= 1.0001; p += 0.01) { assert.ok(c(p) <= 1 + 1e-9); const d = flight.far(p); assert.ok(d <= last + 1e-9); last = d }
  assert.deepEqual([flight.grown(LAND), flight.grown(1)], [0, 1])
})
