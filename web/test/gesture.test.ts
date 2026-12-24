import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Recognizer } from '../src/gesture.ts'
import type { GEvent, P, Reading } from '../src/gesture.ts'

type Shape = 'point' | 'pinch' | 'near' | 'fist' | 'flat' | 'rest'
/** A plausible right hand, wrist at (x, y + 0.12). `near` sits between the two pinch thresholds. */
function hand(shape: Shape, x: number, y: number, noise = 0): P[] {
  const n = () => (Math.random() - 0.5) * noise
  const at = (dx: number, dy: number): P => ({ x: x + dx + n(), y: y + dy + n(), z: 0 })
  const up = { point: [1, 0, 0, 0], pinch: [2, 2, 2, 2], near: [2, 2, 2, 2], fist: [0, 0, 0, 0], flat: [1, 1, 1, 1], rest: [2, 2, 2, 2] }[shape]
  const p: P[] = Array(21).fill(null).map(() => at(0, 0))
  p[0] = at(0, 0.12); p[1] = at(-0.03, 0.09); p[2] = at(-0.05, 0.06); p[3] = at(-0.06, 0.03); p[4] = at(-0.085, 0.01)
  up.forEach((u, i) => {
    const fx = -0.03 + i * 0.02, b = 5 + i * 4
    p[b] = at(fx, 0); p[b + 1] = at(fx, -0.06)
    p[b + 2] = at(fx, u === 1 ? -0.1 : u ? -0.068 : -0.03); p[b + 3] = at(fx, u === 1 ? -0.14 : u ? -0.066 : 0.02)
  })
  const palm = Math.hypot(p[9].x - p[0].x, (p[9].y - p[0].y) * 0.75)
  if (shape === 'pinch' || shape === 'near') p[4] = { x: p[8].x + palm * (shape === 'pinch' ? 0.15 : 0.34), y: p[8].y, z: 0 }
  if (shape === 'fist') p[4] = at(-0.02, 0.03)
  return p
}

class Play {
  r = new Recognizer(); t = 1000; events: GEvent[] = []; last!: Reading; dt: number
  constructor(fps = 30) { this.dt = 1000 / fps }
  /** Play `ms` of frames. f gets progress 0..1. */
  go(ms: number, f: (k: number) => P[][]) {
    const n = Math.max(1, Math.round(ms / this.dt))
    for (let i = 1; i <= n; i++) { this.t += this.dt; this.last = this.r.read(this.t, f(i / n)); this.events.push(...this.last.events) }
    return this
  }
  names() { return this.events.map(e => e.t).filter((t, i, a) => t !== a[i - 1]) }
  count(t: GEvent['t']) { return this.events.filter(e => e.t === t).length }
  dx() { return this.events.reduce((n, e) => n + (e.t === 'drag' ? e.dx : 0), 0) }
}
const still = (s: Shape, x = 0.5, y = 0.45) => () => [hand(s, x, y)]

test('any relaxed hand moves the cursor, whatever its shape, and never does anything else', () => {
  for (const s of ['point', 'rest', 'flat', 'fist'] as Shape[]) assert.deepEqual(new Play().go(1500, still(s)).names(), ['point'], s)
  const p = new Play()
  for (const s of ['flat', 'fist', 'rest', 'flat', 'point', 'fist', 'flat'] as Shape[]) p.go(300, still(s))
  assert.deepEqual(p.names(), ['point'])
  assert.deepEqual(new Play().go(1500, k => [hand('flat', 0.5 + 0.2 * Math.sin(k * 12), 0.45)]).names(), ['point'])
  assert.deepEqual(new Play().go(900, () => [hand('flat', 0.35, 0.45), hand('fist', 0.65, 0.45)]).names(), ['point'])
})

test('a short pinch is one click at any frame rate, aimed where the hand was before it closed', () => {
  for (const fps of [15, 30, 60]) {
    const p = new Play(fps).go(400, still('rest')), aim = p.last.cursor!
    p.go(200, k => [hand('pinch', 0.5 - 0.02 * k, 0.45)]).go(300, still('rest', 0.48))
    assert.deepEqual([p.count('down'), p.count('tap'), p.count('grab')], [1, 1, 0], String(fps))
    const d = p.events.find(e => e.t === 'down') as { x: number; y: number }
    assert.ok(Math.hypot(d.x - aim.x, d.y - aim.y) < 0.02, JSON.stringify([d, aim]))
  }
})

test('the cursor stands still during a pinch', () => {
  const p = new Play().go(300, still('rest')).go(100, still('pinch')), c = p.last.cursor
  p.go(100, still('pinch', 0.51)); assert.deepEqual(p.last.cursor, c)
})

test('one misread frame neither clicks nor lets go', () => {
  const p = new Play().go(300, still('rest')).go(33, still('pinch')).go(300, still('rest'))
  assert.deepEqual(p.names(), ['point'])
  p.go(200, still('pinch')).go(33, still('rest')).go(200, still('pinch')).go(200, still('rest'))
  assert.deepEqual([p.count('down'), p.count('tap')], [1, 1])
})

test('fingers hovering between the two thresholds do not flicker', () => {
  const p = new Play().go(300, still('near')); assert.equal(p.count('down'), 0)
  p.go(150, still('pinch')).go(400, still('near')); assert.deepEqual([p.count('down'), p.count('tap')], [1, 0])
})

test('a hand that arrives closed must open before it can press; a very long pinch is not a click', () => {
  const p = new Play().go(600, still('pinch')).go(200, still('rest')); assert.deepEqual(p.names(), ['point'])
  p.go(1800, still('pinch')).go(200, still('rest')); assert.deepEqual([p.count('down'), p.count('tap')], [1, 0])
})

test('pinch and move drags the way the hand goes, never clicks, and keeps its speed on release', () => {
  const p = new Play().go(200, still('rest', 0.65)).go(200, still('pinch', 0.65)).go(400, k => [hand('pinch', 0.65 - 0.25 * k, 0.45)]).go(150, still('rest', 0.4))
  assert.deepEqual(p.names(), ['point', 'down', 'grab', 'drag', 'release', 'point'])
  assert.ok(p.dx() > 0.3 && p.dx() < 0.43, String(p.dx()))
  assert.ok((p.events.find(e => e.t === 'release') as { vx: number }).vx > 0.3)
})

test('holding still before letting go throws nothing', () => {
  const p = new Play().go(200, still('rest', 0.6)).go(200, still('pinch', 0.6)).go(300, k => [hand('pinch', 0.6 - 0.2 * k, 0.45)]).go(500, still('pinch', 0.4)).go(100, still('rest', 0.4))
  assert.ok(Math.abs((p.events.find(e => e.t === 'release') as { vx: number }).vx) < 0.05)
})

test('the same movement drags by the same amount at 15 and 60 fps', () => {
  const at = (fps: number) => new Play(fps).go(300, still('rest', 0.7)).go(300, still('pinch', 0.7)).go(600, k => [hand('pinch', 0.7 - 0.3 * k, 0.45)]).go(300, still('pinch', 0.4)).dx()
  assert.ok(Math.abs(at(15) - at(60)) < 0.06, `${at(15)} ${at(60)}`)
})

test('two pinches zoom; the hand that lets go last neither clicks nor drags', () => {
  const p = new Play().go(200, () => [hand('rest', 0.4, 0.45), hand('rest', 0.6, 0.45)]).go(120, () => [hand('pinch', 0.4, 0.45), hand('rest', 0.6, 0.45)])
    .go(200, () => [hand('pinch', 0.4, 0.45), hand('pinch', 0.6, 0.45)]).go(400, k => [hand('pinch', 0.4 - 0.1 * k, 0.45), hand('pinch', 0.6 + 0.1 * k, 0.45)])
    .go(300, k => [hand('pinch', 0.3 + 0.2 * k, 0.45), hand('rest', 0.7, 0.45)]).go(200, still('rest'))
  assert.deepEqual(p.names().filter(n => n !== 'drag'), ['point', 'down', 'grab', 'zoom', 'release', 'point'])
  assert.ok(Math.abs(p.dx()) < 0.01, String(p.dx()))       // the hand that turns back may carry the scene by a hair, not visibly
  const f = p.events.reduce((n, e) => e.t === 'zoom' ? n * e.f : n, 1)
  assert.ok(f > 0.4 && f < 0.65, String(f))
})

test('two hands moving together turn the scene instead of zooming it, and it coasts on', () => {
  const both = (x: number) => [hand('pinch', x - 0.1, 0.45), hand('pinch', x + 0.1, 0.45)]
  const p = new Play().go(200, () => [hand('rest', 0.5, 0.45), hand('rest', 0.7, 0.45)]).go(200, () => both(0.6)).go(300, k => both(0.6 - 0.15 * k)).go(66, () => [hand('rest', 0.35, 0.45), hand('rest', 0.55, 0.45)])
  const f = p.events.reduce((n, e) => e.t === 'zoom' ? n * e.f : n, 1), r = p.events.find(e => e.t === 'release') as { vx: number }
  assert.ok(Math.abs(f - 1) < 0.05 && p.dx() > 0.18, JSON.stringify([f, p.dx()])); assert.ok(r.vx > 0.2, String(r.vx))
})

test('zooming with one hand while the other rests turns nothing', () => {
  const p = new Play().go(200, () => [hand('rest', 0.4, 0.45), hand('rest', 0.6, 0.45)]).go(200, () => [hand('pinch', 0.4, 0.45), hand('pinch', 0.6, 0.45)]).go(400, k => [hand('pinch', 0.4 - 0.15 * k, 0.45), hand('pinch', 0.6, 0.45)])
  assert.ok(Math.abs(p.dx()) < 0.02, String(p.dx()))
})

test('a drag gives back the way it took to begin: the scene ends where the hand ends', () => {
  const p = new Play().go(300, still('rest', 0.6)).go(150, still('pinch', 0.6)).go(400, k => [hand('pinch', 0.6 - 0.12 * k, 0.45)]).go(500, still('pinch', 0.48))
  assert.ok(Math.abs(p.dx() - 0.2) < 0.012, String(p.dx()))
})

test('opening the fingers slows the hand but does not spoil the throw', () => {
  const p = new Play().go(300, still('rest', 0.7)).go(150, still('pinch', 0.7)).go(300, k => [hand('pinch', 0.7 - 0.2 * k, 0.45)]).go(66, k => [hand('pinch', 0.5 - 0.012 * k, 0.45)]).go(100, still('rest', 0.488))
  const r = p.events.find(e => e.t === 'release') as { vx: number }
  assert.ok(r.vx > 0.7, String(r.vx))
})

test('a short dropout holds still and resumes without a jump; a long one lets go without a click', () => {
  const start = () => new Play().go(200, still('rest', 0.6)).go(200, still('pinch', 0.6)).go(300, k => [hand('pinch', 0.6 - 0.1 * k, 0.45)])
  const p = start(), before = p.dx()
  p.go(170, () => []); assert.deepEqual([p.last.lost, p.dx()], [true, before])
  p.go(200, still('pinch', 0.42)); assert.ok(Math.abs(p.dx() - before) < 0.02, String(p.dx() - before)); assert.equal(p.count('drop'), 0)
  const q = start().go(500, () => []); assert.deepEqual(q.names().slice(-2), ['drop', 'away'])
  const r = new Play().go(200, still('rest')).go(120, still('pinch')).go(500, () => []); assert.equal(r.count('tap'), 0); assert.equal(r.last.mode, 'none')
})

test('after the mouse took over, the same pinch does nothing more', () => {
  const p = new Play().go(200, still('rest')).go(120, still('pinch')); p.r.cancel(); p.events = []
  p.go(300, k => [hand('pinch', 0.5 - 0.2 * k, 0.45)]).go(200, still('rest', 0.3)); assert.deepEqual(p.names(), ['point'])
})

test('sensor noise does not move a resting cursor visibly', () => {
  const p = new Play().go(500, () => [hand('rest', 0.5, 0.45, 0.004)]), xs: number[] = []
  for (let i = 0; i < 60; i++) { p.go(33, () => [hand('rest', 0.5, 0.45, 0.004)]); xs.push(p.last.cursor!.x) }
  assert.ok(Math.max(...xs) - Math.min(...xs) < 0.007, String(Math.max(...xs) - Math.min(...xs)))
})

test('calibration moves the pinch thresholds and refuses useless measurements', () => {
  const r = new Recognizer(), was = r.pinchIn
  assert.equal(r.tune(0.4, 0.35), false); assert.equal(r.pinchIn, was)
  assert.equal(r.tune(1.1, 0.3), true); assert.ok(r.pinchIn > 0.4 && r.pinchOut > r.pinchIn + 0.07)
})

test('after a click the cursor stays where it clicked, however the hand slid meanwhile', () => {
  const p = new Play().go(400, still('rest')), aim = p.last.cursor!
  p.go(150, k => [hand('pinch', 0.5 - 0.03 * k, 0.45)]).go(300, still('rest', 0.47))
  assert.equal(p.count('tap'), 1); assert.ok(Math.hypot(p.last.cursor!.x - aim.x, p.last.cursor!.y - aim.y) < 0.03, JSON.stringify([p.last.cursor, aim]))
})

test('slow movements are finer than fast ones, and a wide one still reaches every edge', () => {
  const way = (ms: number) => { const p = new Play().go(400, still('rest')), x = p.last.cursor!.x; p.go(ms, k => [hand('rest', 0.5 - 0.03 * k, 0.45)]); return p.last.cursor!.x - x }
  assert.ok(way(1500) < way(100) * 0.85, `${way(1500)} ${way(100)}`)
  const p = new Play().go(300, still('rest')).go(500, k => [hand('rest', 0.5 - 0.36 * k, 0.45 + 0.33 * k)]).go(200, still('rest', 0.14, 0.78)); assert.deepEqual(p.last.cursor, { x: 1, y: 1 })
  p.go(900, k => [hand('rest', 0.14 + 0.75 * k, 0.78 - 0.66 * k)]).go(200, still('rest', 0.89, 0.12)); assert.deepEqual(p.last.cursor, { x: 0, y: 0 })
})

test('a quick pinch counts although the tips do not quite meet; resting there does not', () => {
  const light = (x = 0.5) => { const h = hand('rest', x, 0.45), palm = 0.09; h[4] = { x: h[8].x + palm * 0.36, y: h[8].y, z: 0 }; return [h] }
  const p = new Play().go(400, still('rest')).go(130, () => light()).go(300, still('rest')); assert.deepEqual([p.count('down'), p.count('tap')], [1, 1])
  assert.equal(new Play().go(1500, () => light()).count('down'), 0)
})

test('something that can only be clicked needs more movement to become a drag', () => {
  const run = (firm: number) => { const p = new Play().go(300, still('rest')).go(66, still('pinch')); p.r.firm = firm; return p.go(400, k => [hand('pinch', 0.5 - 0.04 * k, 0.45)]).go(200, still('rest', 0.46)) }
  assert.deepEqual([run(1).count('grab'), run(1).count('tap')], [1, 0]); assert.deepEqual([run(2).count('grab'), run(2).count('tap')], [0, 1])
  const p = run(2).go(66, still('pinch', 0.46)); assert.equal(p.r.firm, 1)
})

test('a drag survives a blurred moment that would end a mere pointing', () => {
  const p = new Play().go(200, still('rest', 0.6)).go(200, still('pinch', 0.6)).go(300, k => [hand('pinch', 0.6 - 0.1 * k, 0.45)]).go(330, () => []).go(100, still('pinch', 0.45))
  assert.equal(p.count('drop'), 0); assert.equal(p.last.mode, 'drag')
})
