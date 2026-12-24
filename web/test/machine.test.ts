import assert from 'node:assert/strict'
import { test } from 'node:test'
import { layer, START, step } from '../src/machine.ts'
import type { Action, Effect, State } from '../src/machine.ts'

const run = (s: State, ...as: Action[]): [State, Effect[]] => {
  const all: Effect[] = []
  for (const a of as) { const [n, fx] = step(s, a); s = n; all.push(...fx) }
  return [s, all]
}
const home = run(START, { t: 'ready' })[0]
const names = (fx: Effect[]) => fx.map(e => e.do)

test('back peels exactly one layer at a time, from the top', () => {
  let s = run(home, { t: 'turn', by: 'mouse', dx: 1, dy: 0 }, { t: 'select', at: { kind: 'cluster', c: 0 } }, { t: 'toggle' }, { t: 'select', at: { kind: 'part', key: 'feed' } }, { t: 'modal', on: true })[0]
  const seen: (string | null)[] = []
  for (let i = 0; i < 6; i++) { seen.push(layer(s)); s = step(s, { t: 'back' })[0] }
  assert.deepEqual(seen, ['modal', 'panel', 'open', 'moved', null, null])
  assert.deepEqual(s, home)
})

test('closing a panel clears its highlight, but a highlight without a panel is its own layer', () => {
  const [lit] = run(home, { t: 'lit', on: true })
  assert.equal(layer(lit), 'lit')
  assert.deepEqual(names(step(lit, { t: 'back' })[1]), ['dark'])
})

test('on the way a click goes on, back and overview go straight to the tree, and nothing can be chosen', () => {
  const [s, fx] = step(START, { t: 'select', at: { kind: 'memory', id: 3 } })
  assert.deepEqual([s, names(fx)], [START, ['onward']])
  for (const t of ['back', 'overview'] as const) assert.deepEqual([step(START, { t })[0].away, names(step(START, { t })[1])], [true, ['skip']])
  assert.deepEqual(step(START, { t: 'hover', at: { kind: 'memory', id: 3 } }), [START, []])
  assert.deepEqual(step(START, { t: 'zoom', by: 'mouse', f: 0.9 }), [START, [{ do: 'zoom', f: 0.9 }]])
  assert.equal(step(START, { t: 'ready' })[0].away, false)
})

test('pulling away from the tree keeps the hold; an open panel stops a pull but not a request', () => {
  const [held] = run(home, { t: 'toggle' }, { t: 'grab', by: 'hand' })
  const [s, fx] = step(held, { t: 'depart' })
  assert.deepEqual([s.away, s.open, s.owner], [true, false, 'hand'])
  assert.deepEqual(fx.at(-1), { do: 'depart', all: false })
  const panel = { ...home, panel: 'timeline' }
  assert.deepEqual(step(panel, { t: 'depart' }), [panel, []])
  const [up, all] = step(panel, { t: 'depart', by: 'ui' })
  assert.deepEqual([up.panel, up.away, all.at(-1)], ['', true, { do: 'depart', all: true }])
  assert.ok(names(all).includes('hide'))
})

test('asking for the planet works at every point of the way, pulling does not', () => {
  const [s, fx] = step(START, { t: 'depart', by: 'key' })
  assert.deepEqual([s, fx.at(-1)], [START, { do: 'depart', all: true }])
  const [up, all] = step({ ...START, panel: 'timeline', lit: true }, { t: 'depart', by: 'ui' })
  assert.deepEqual([up, names(all).includes('hide'), names(all).includes('dark')], [START, true, true])
  assert.deepEqual(step(START, { t: 'depart' }), [START, []])
})

test('parts cannot be hovered or selected while the heart is closed', () => {
  assert.deepEqual(step(home, { t: 'select', at: { kind: 'part', key: 'feed' } })[1], [])
  assert.equal(step(home, { t: 'hover', at: { kind: 'part', key: 'feed' } })[0].hover, null)
})

test('only one source moves the scene; the mouse may take over from a hand, not the reverse', () => {
  const [hand] = run(home, { t: 'grab', by: 'hand' })
  assert.deepEqual(step(hand, { t: 'zoom', by: 'touch', f: 2 })[1], [])
  const [mouse, fx] = step(hand, { t: 'grab', by: 'mouse' })
  assert.deepEqual([mouse.owner, names(fx)], ['mouse', ['cancel', 'hold']])
  assert.equal(step(mouse, { t: 'grab', by: 'hand' })[0].owner, 'mouse')
  assert.deepEqual(step(mouse, { t: 'release', by: 'hand' }), [mouse, []])
})

test('a dialog blocks the scene but never traps a drag', () => {
  const [s] = run(home, { t: 'grab', by: 'mouse' }, { t: 'modal', on: true })
  assert.deepEqual(step(s, { t: 'turn', by: 'mouse', dx: 1, dy: 1 })[1], [])
  assert.equal(step(s, { t: 'release', by: 'mouse' })[0].owner, null)
})

test('clicking empty space clears a highlight, but not the one a panel is showing', () => {
  assert.deepEqual(names(step({ ...home, lit: true }, { t: 'select', at: null })[1]), ['dark'])
  assert.deepEqual(step({ ...home, lit: true, panel: 'timeline' }, { t: 'select', at: null })[1], [])
})

test('the next topic lights up and counts as moved; overview puts everything back at once', () => {
  const [s, fx] = run(home, { t: 'cycle', by: 1 })
  assert.deepEqual([s.lit, s.moved, names(fx)], [true, true, ['hover', 'cycle']])
  const [end, all] = run({ ...s, open: true }, { t: 'overview' })
  assert.deepEqual(end, home)
  assert.deepEqual(names(all), ['explode', 'hover', 'dark', 'home'])
  assert.deepEqual(step({ ...home, owner: 'mouse' }, { t: 'cycle', by: 1 })[1], [])
})

test('the mouse chooses a memory first and opens it second; a hand and the keyboard open it at once', () => {
  const at = { kind: 'memory', id: 3 } as const
  const [s, fx] = step(home, { t: 'select', at, by: 'mouse' })
  assert.deepEqual(names(fx), ['pick'])
  assert.deepEqual(names(step(s, { t: 'select', at, by: 'mouse' })[1]), ['memory'])
  for (const by of ['hand', 'key'] as const) assert.deepEqual(names(step(home, { t: 'select', at, by })[1]), ['memory'])
  assert.equal(step(run(s, { t: 'modal', on: true })[0], { t: 'back' })[0].pick, null)
  assert.equal(step(s, { t: 'back' })[0].pick, null)
  assert.equal(step(s, { t: 'select', at: null })[0].pick, null)
})
