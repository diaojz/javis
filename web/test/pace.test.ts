import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Pace } from '../src/pace.ts'

// A clock and a screen of its own: 120 refreshes a second, of which the pace takes what it needs.
let clock = 1000, focus = true
performance.now = () => clock
;(globalThis as unknown as { document: unknown }).document = { hasFocus: () => focus }
const make = (q: 'max' | 'even' = 'max') => new Pace({ getExtension: () => null } as unknown as WebGL2RenderingContext, q)
/** Let `secs` pass. `moving` keeps it poked, `cost` is how long the machine needs for one frame. Returns the frames drawn. */
function run(p: Pace, secs: number, moving: boolean, cost = 4) {
  let drawn = 0, free = clock
  for (const end = clock + secs * 1000; clock < end; clock += 1000 / 120) {
    if (moving) p.poke(300)
    if (clock < free || !p.due(clock)) continue
    drawn++; free = clock + cost
  }
  return drawn
}

test('sixty frames only while something moves, and a voice short of time comes before them', () => {
  const p = make()
  assert.equal(p.cap, 30)
  p.poke(); assert.equal(p.cap, 60)
  p.guest = 1; assert.equal(p.cap, 60)
  p.guest = 2; assert.equal(p.cap, 30)
  p.guest = 0; clock += 3000; assert.equal(p.cap, 30)
  focus = false; assert.equal(p.cap, 20); focus = true
  const q = make()
  run(q, 1, false)
  assert.ok(Math.abs(run(q, 2, false) - 60) <= 1)
  assert.ok(Math.abs(run(q, 2, true) - 120) <= 1)
  q.guest = 2
  assert.ok(Math.abs(run(q, 2, true) - 60) <= 1)
})

test('a hand in view while a voice is being made: the picture waits, and only then', () => {
  const p = make()
  p.poke(60000)
  p.watch(); assert.equal(p.cap, 60)
  p.guest = 1; assert.equal(p.cap, 30)
  // The hand has left: the voice alone does not need the picture to wait.
  clock += 1600; assert.equal(p.cap, 60)
  p.watch(); p.guest = 0; assert.equal(p.cap, 60)
  // Frames are not judged while it waits.
  const q = make(); q.guest = 1
  for (let i = 0; i < 12; i++) { q.watch(); run(q, 0.5, true, 40) }
  assert.equal(q.level, 0)
})

test('a hand that falls behind at sixty frames gets the card for a while, and for longer when that was not enough', () => {
  const p = make()
  p.poke(3600000)
  /** A hand in view for so many seconds whose looks take `cost` ms. Returns the seconds of them the picture waited. */
  const hand = (secs: number, cost: number) => { let waited = 0; for (const end = clock + secs * 1000; clock < end; clock += 50) { p.watch(cost); if (p.cap === 30) waited += 0.05 } return Math.round(waited) }
  // A slow start, or one slow look, is not a hand that falls behind.
  p.watch(200); clock += 500; p.watch(200); clock += 300; p.watch(30); assert.equal(p.cap, 60)
  assert.equal(hand(1.2, 150), 0); assert.equal(p.cap, 30)
  // It is quick again because the picture waits. After a while the picture tries again, and what held the hand up has passed.
  assert.equal(hand(7, 20), 7); assert.equal(hand(30, 20), 1)
  // It has not passed: the picture comes back, the hand falls behind again, and the picture waits three times as long, and three times again.
  assert.equal(hand(1.2, 150), 0)
  assert.equal(hand(40, 20), 24)
  assert.equal(hand(1.2, 150), 0)
  assert.equal(hand(100, 20), 72)
  // A long calm, and it starts small again.
  assert.equal(hand(70, 20), 0)
  assert.equal(hand(1.2, 150), 0)
  assert.equal(hand(30, 20), 8)
  // The hand leaves while the picture waits: nobody to wait for.
  assert.equal(hand(62, 20), 0); assert.equal(hand(1.2, 150), 0); assert.equal(p.cap, 30)
  clock += 1600; assert.equal(p.cap, 60)
  // A picture at rest has nothing to give.
  const q = make()
  for (let i = 0; i < 30; i++) { clock += 100; q.watch(150) }
  q.poke(); assert.equal(q.cap, 60)
})

test('missed frames cost a level, but not while the card is lent to a voice', () => {
  const p = make()
  run(p, 6, true, 40)
  assert.ok(p.level >= 1)
  const q = make(); q.guest = 1
  run(q, 6, true, 40)
  assert.equal(q.level, 0)
  // At rest nothing is judged either.
  const r = make()
  run(r, 6, false, 40)
  assert.equal(r.level, 0)
})

test('the richer level comes back after a rest, in a quiet moment, and is left alone for longer when it does not hold', () => {
  const p = make()
  let changes = 0
  p.onlevel = () => changes++
  run(p, 3.5, true, 40)
  assert.equal(p.level, 1)
  // It runs well again, but too soon.
  run(p, 8, true); assert.equal(p.level, 1)
  // Rested, and well: not in the middle of the motion.
  run(p, 20, true); assert.equal(p.level, 1)
  run(p, 0.5, false); assert.equal(p.level, 0)
  // It holds.
  run(p, 30, true); run(p, 5, false); run(p, 30, true)
  assert.equal(p.level, 0); assert.equal(changes, 2)

  // It does not hold: down again, and three times the rest before the next attempt.
  const q = make()
  run(q, 3.5, true, 40); run(q, 25, true); run(q, 0.5, false)
  assert.equal(q.level, 0)
  run(q, 3.5, true, 40)
  assert.equal(q.level, 1)
  run(q, 30, true); run(q, 0.5, false); assert.equal(q.level, 1)
  run(q, 35, true); run(q, 0.5, false); assert.equal(q.level, 0)
})

test('"even" stays where it is put', () => {
  const p = make('even')
  run(p, 3.5, true, 40)
  const at = p.level
  assert.ok(at > 3)
  run(p, 60, true); run(p, 1, false)
  assert.equal(p.level, at)
})
