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
  sum(t: 'turn' | 'fourth', k: string) { return this.events.filter(e => e.t === t).reduce((n, e) => n + (e as unknown as Record<string, number>)[k], 0) }
}

test('pointing then a short pinch is one tap, aimed where the finger pointed before it closed', () => {
  const p = new Play().go(400, () => [hand('point', 0.5, 0.5)])
  const aim = p.last.cursor!
  p.go(150, () => [hand('pinch', 0.5, 0.5)]).go(200, () => [hand('point', 0.5, 0.5)])
  const taps = p.events.filter(e => e.t === 'tap') as { x: number; y: number }[]
  assert.equal(taps.length, 1)
  assert.ok(Math.hypot(taps[0].x - aim.x, taps[0].y - aim.y) < 0.02, JSON.stringify([taps, aim]))
  assert.ok(!p.names().includes('turn'))
})

test('pinch and drag turns, never selects, and keeps its speed on release', () => {
  const p = new Play().go(200, () => [hand('pinch', 0.6, 0.5)]).go(400, k => [hand('pinch', 0.6 - 0.25 * k, 0.5)]).go(100, () => [hand('rest', 0.35, 0.5)])
  assert.deepEqual(p.names(), ['down', 'grab', 'turn', 'release'])
  assert.ok(Math.abs(p.sum('turn', 'dx') - 0.2) < 0.06, String(p.sum('turn', 'dx')))
  assert.ok((p.events.at(-1) as { vx: number }).vx > 0.2)
})

test('holding still before letting go throws nothing', () => {
  const p = new Play().go(200, () => [hand('pinch', 0.6, 0.5)]).go(300, k => [hand('pinch', 0.6 - 0.2 * k, 0.5)]).go(500, () => [hand('pinch', 0.4, 0.5)]).go(100, () => [hand('rest', 0.4, 0.5)])
  assert.ok(Math.abs((p.events.at(-1) as { vx: number }).vx) < 0.05)
})

test('the same movement turns by the same amount at 15 and 60 fps', () => {
  const at = (fps: number) => new Play(fps).go(300, () => [hand('pinch', 0.7, 0.5)]).go(600, k => [hand('pinch', 0.7 - 0.3 * k, 0.5)]).go(300, () => [hand('pinch', 0.4, 0.5)]).sum('turn', 'dx')
  assert.ok(Math.abs(at(15) - at(60)) < 0.04, `${at(15)} ${at(60)}`)
})

test('fingers hovering between the two thresholds do not flicker', () => {
  const p = new Play().go(300, () => [hand('near', 0.5, 0.5)])
  assert.ok(!p.names().includes('down'))
  p.go(150, () => [hand('pinch', 0.5, 0.5)]).go(400, () => [hand('near', 0.5, 0.5)])
  assert.equal(p.events.filter(e => e.t === 'down').length, 1)
  assert.ok(!p.names().includes('tap'))
})

test('two pinches zoom; letting one go does not become a click or a turn', () => {
  const p = new Play().go(200, () => [hand('pinch', 0.4, 0.5), hand('pinch', 0.6, 0.5)]).go(400, k => [hand('pinch', 0.4 - 0.1 * k, 0.5), hand('pinch', 0.6 + 0.1 * k, 0.5)])
    .go(300, () => [hand('pinch', 0.3, 0.5), hand('rest', 0.7, 0.5)])
  assert.deepEqual(p.names(), ['grab', 'zoom', 'release'])
  const f = p.events.filter(e => e.t === 'zoom').reduce((n, e) => n * (e as { f: number }).f, 1)
  assert.ok(f > 0.4 && f < 0.65, String(f))
})

test('a second hand joining a single pinch switches to zoom without a click', () => {
  const p = new Play().go(120, () => [hand('pinch', 0.4, 0.5)]).go(300, () => [hand('pinch', 0.4, 0.5), hand('pinch', 0.7, 0.5)])
  assert.deepEqual(p.names(), ['down', 'grab', 'zoom'])
})

test('two open palms pulled apart take the mask apart; the leftover palm is not "back"', () => {
  const p = new Play().go(300, () => [hand('flat', 0.42, 0.5), hand('flat', 0.58, 0.5)])
  assert.deepEqual([p.last.mode, p.last.stage, p.events.length], ['pull', 'sensing', 0])
  p.go(600, k => [hand('flat', 0.42 - 0.2 * k, 0.5), hand('flat', 0.58 + 0.2 * k, 0.5)])
  assert.ok((p.events.at(-1) as { v: number }).v > 0.85)
  p.go(200, () => [hand('rest', 0.22, 0.5), hand('rest', 0.78, 0.5)])
  assert.equal(p.names().at(-1), 'release')
  const q = new Play().go(200, () => [hand('flat', 0.4, 0.5), hand('flat', 0.6, 0.5)]).go(400, k => [hand('flat', 0.4 - 0.2 * k, 0.5), hand('flat', 0.6 + 0.2 * k, 0.5)])
    .go(1500, () => [hand('flat', 0.2, 0.5)])
  assert.ok(!q.names().includes('back'), q.names().join())
})

test('a palm held still goes back once; a waving palm does not', () => {
  const p = new Play().go(2000, () => [hand('flat', 0.5, 0.5)])
  assert.equal(p.events.filter(e => e.t === 'back').length, 1)
  const q = new Play().go(1500, k => [hand('flat', 0.5 + 0.2 * Math.sin(k * 12), 0.5)])
  assert.ok(!q.names().includes('back'))
  assert.ok(q.events.length <= 1, q.names().join())
})

test('a fist turns the fourth dimension and is not mistaken for a pinch', () => {
  const p = new Play().go(300, () => [hand('fist', 0.6, 0.5)]).go(400, k => [hand('fist', 0.6 - 0.2 * k, 0.5)])
  assert.deepEqual(p.names(), ['grab', 'fourth'])
  assert.ok(p.sum('fourth', 'd') > 0.12)
})

test('a short dropout holds still and resumes without a jump', () => {
  const p = new Play().go(200, () => [hand('pinch', 0.6, 0.5)]).go(300, k => [hand('pinch', 0.6 - 0.1 * k, 0.5)])
  const before = p.sum('turn', 'dx')
  p.go(130, () => [])
  assert.deepEqual([p.last.stage, p.sum('turn', 'dx')], ['lost', before])
  p.go(200, () => [hand('pinch', 0.42, 0.5)])
  assert.ok(Math.abs(p.sum('turn', 'dx') - before) < 0.045, String(p.sum('turn', 'dx') - before))
  assert.ok(!p.names().includes('drop'))
})

test('a long dropout lets go without a throw or a click', () => {
  const p = new Play().go(200, () => [hand('pinch', 0.6, 0.5)]).go(300, k => [hand('pinch', 0.6 - 0.2 * k, 0.5)]).go(400, () => [])
  assert.equal(p.names().at(-1), 'drop')
  const q = new Play().go(120, () => [hand('pinch', 0.5, 0.5)]).go(400, () => [])
  assert.ok(!q.names().includes('tap'))
  assert.equal(q.last.mode, 'none')
})

test('sensor noise does not move a resting cursor visibly', () => {
  const p = new Play().go(500, () => [hand('point', 0.5, 0.5, 0.004)]), xs: number[] = []
  for (let i = 0; i < 60; i++) { p.go(33, () => [hand('point', 0.5, 0.5, 0.004)]); if (p.last.cursor) xs.push(p.last.cursor.x) }
  assert.ok(xs.length > 55)
  assert.ok(Math.max(...xs) - Math.min(...xs) < 0.006, String(Math.max(...xs) - Math.min(...xs)))
})

/** The same hand in metres; `tilt` turns it about the wrist's sideways axis: 0 faces the camera, 90 lies like a tray. */
const world = (h: P[], tilt = 0): P[] => { const a = tilt * Math.PI / 180; return h.map(p => { const y = (p.y - h[0].y) * 0.75, x = p.x - h[0].x; return { x, y: y * Math.cos(a), z: y * Math.sin(a) } }) }
function play3(p: Play, ms: number, f: (k: number) => { img: P[]; tilt: number }) {
  const n = Math.round(ms / p.dt)
  for (let i = 1; i <= n; i++) { const { img, tilt } = f(i / n); p.t += p.dt; p.last = p.r.read(p.t, [img], 4 / 3, [world(img, tilt)]); p.events.push(...p.last.events) }
  return p
}

test('one quick stroke of an open hand is one swipe; the way back is not another', () => {
  const p = new Play().go(250, () => [hand('flat', 0.65, 0.5)]).go(220, k => [hand('flat', 0.65 - 0.35 * k, 0.5)]).go(120, () => [hand('flat', 0.3, 0.5)]).go(220, k => [hand('flat', 0.3 + 0.35 * k, 0.5)])
  const s = p.events.filter(e => e.t === 'swipe') as { by: number }[]
  assert.deepEqual(s.map(e => e.by), [-1])
  assert.ok(!p.names().includes('back'))
  p.go(500, () => [hand('flat', 0.65, 0.5)]).go(220, k => [hand('flat', 0.65 - 0.35 * k, 0.5)])
  assert.equal(p.events.filter(e => e.t === 'swipe').length, 2)
  const slow = new Play().go(250, () => [hand('flat', 0.7, 0.5)]).go(1800, k => [hand('flat', 0.7 - 0.4 * k, 0.5)])
  assert.ok(!slow.names().includes('swipe'))
})

test('a hand flying in from the side does not swipe', () => {
  const p = new Play().go(300, k => [hand('flat', 0.95 - 0.45 * k, 0.5)])
  assert.ok(!p.names().includes('swipe'), p.names().join())
})

/** Turned about the wrist-and-palm centre, for hands that cross. */
const tilt = (h: P[], deg: number): P[] => {
  const a = deg * Math.PI / 180, o = h[0]
  return h.map(p => { const x = p.x - o.x, y = (p.y - o.y) * 0.75; return { x: o.x + x * Math.cos(a) - y * Math.sin(a), y: o.y + (x * Math.sin(a) + y * Math.cos(a)) / 0.75, z: 0 } })
}
const still = (s: Shape, x = 0.5) => () => [hand(s, x, 0.5)]

test('a fist that opens on the spot blooms once, at any frame rate, and only when something is chosen', () => {
  for (const fps of [15, 30, 60]) {
    const go = (picked: boolean) => { const p = new Play(fps); p.r.picked = picked; return p.go(300, still('fist')).go(130, still('rest')).go(1500, still('flat')).names() }
    assert.equal(go(true).filter(n => n === 'bloom').length, 1, String(fps))
    assert.ok(!go(true).includes('back') && !go(true).includes('fourth'))
    assert.ok(!go(false).includes('bloom'))
  }
})
test('an open hand, a passing hand or a fist that travelled does not bloom', () => {
  const p = new Play(); p.r.picked = true
  p.go(500, still('flat')).go(300, still('rest')).go(400, still('point')).go(300, still('flat'))
  assert.ok(!p.names().includes('bloom'))
  const q = new Play(); q.r.picked = true
  q.go(200, still('fist')).go(400, k => [hand('fist', 0.5 + 0.2 * k, 0.5)]).go(400, still('flat', 0.7))
  assert.ok(!q.names().includes('bloom'))
})
test('with a card open: closing the hand closes it, and letting that fist go does not reopen it', () => {
  const p = new Play(); p.r.picked = true; p.go(300, still('fist')).go(200, still('flat'))
  assert.deepEqual(p.names().filter(n => n === 'bloom'), ['bloom'])
  p.r.card = true; p.events = []
  p.go(900, still('flat')); assert.deepEqual(p.names(), [])
  p.go(130, still('rest')).go(200, still('fist')); assert.deepEqual(p.names(), ['clench'])
  p.r.card = false; p.go(400, still('fist')).go(130, still('rest')).go(600, still('flat'))
  assert.deepEqual(p.names(), ['clench'])
})
test('with a card open: an X closes it, even if one hand vanishes behind the other; hands side by side do not', () => {
  const x = () => [tilt(hand('flat', 0.45, 0.5), 40), tilt(hand('flat', 0.55, 0.5), -40)]
  const p = new Play(); p.r.card = true
  p.go(700, () => [hand('flat', 0.35, 0.5), hand('flat', 0.65, 0.5)]); assert.deepEqual(p.names(), [])
  p.go(100, x).go(60, () => [x()[0]]).go(200, x); assert.deepEqual(p.names(), ['cross'])
})
test('a card hides the scene from every other gesture', () => {
  const p = new Play().go(300, still('pinch')); p.r.card = true; p.events = []
  p.go(600, k => [hand('pinch', 0.5 - 0.3 * k, 0.5)]).go(300, still('point')).go(900, still('rest'))
  assert.ok(p.names().every(n => n === 'drop'), p.names().join())
})

test('two palms coming together gather when closed, and still close the heart when open', () => {
  const p = new Play().go(300, () => [hand('flat', 0.25, 0.5), hand('flat', 0.75, 0.5)]).go(500, k => [hand('flat', 0.25 + 0.15 * k, 0.5), hand('flat', 0.75 - 0.15 * k, 0.5)])
  assert.deepEqual(p.names(), ['gather'])
  const q = new Play(); q.r.open = true
  q.go(300, () => [hand('flat', 0.2, 0.5), hand('flat', 0.8, 0.5)]).go(500, k => [hand('flat', 0.2 + 0.22 * k, 0.5), hand('flat', 0.8 - 0.22 * k, 0.5)])
  assert.deepEqual(q.names(), ['grab', 'pull'])
  assert.ok((q.events.at(-1) as { v: number }).v < 0.2)
})

test('a pointing finger survives a misread moment', () => {
  const p = new Play().go(300, () => [hand('point', 0.5, 0.5)]).go(100, () => [hand('rest', 0.5, 0.5)])
  assert.ok(p.last.cursor)
  p.go(200, () => [hand('point', 0.5, 0.5)])
  assert.deepEqual(p.names(), ['point'])
})

test('calibration moves the pinch thresholds and refuses useless measurements', () => {
  const r = new Recognizer()
  assert.equal(r.tune(0.4, 0.35), false)
  assert.equal(r.pinchIn, 0.28)
  assert.equal(r.tune(1.1, 0.3), true)
  assert.ok(r.pinchIn > 0.4 && r.pinchOut > r.pinchIn + 0.07)
})
