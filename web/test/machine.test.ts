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

test('any touch during the opening only skips it', () => {
  const [s, fx] = step(START, { t: 'select', at: { kind: 'memory', id: 3 } })
  assert.equal(s.intro, false)
  assert.deepEqual(names(fx), ['skip'])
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

test('a small pull springs back, a clear pull changes sides, lost hands need a clearer one', () => {
  const pull = (s: State, v: number, end: 'release' | 'drop') => run(s, { t: 'grab', by: 'hand' }, { t: 'pull', by: 'hand', v }, { t: end, by: 'hand' })[0].open
  const open = { ...home, open: true }
  assert.deepEqual([pull(home, 0.2, 'release'), pull(home, 0.5, 'release'), pull(home, 0.5, 'drop'), pull(home, 0.9, 'drop')], [false, true, false, true])
  assert.deepEqual([pull(open, 0.8, 'release'), pull(open, 0.5, 'release'), pull(open, 0.5, 'drop'), pull(open, 0.1, 'drop')], [true, false, true, false])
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

test('a memory is chosen first and opened second; a hand opens it only by the opening gesture', () => {
  const at = { kind: 'memory', id: 3 } as const
  const [s, fx] = step(home, { t: 'select', at, by: 'hand' })
  assert.deepEqual(names(fx), ['pick'])
  assert.deepEqual(step(s, { t: 'select', at, by: 'hand' })[1], [])
  assert.deepEqual(names(step(s, { t: 'select', at, by: 'mouse' })[1]), ['memory'])
  assert.deepEqual(step(s, { t: 'reveal' })[1], [{ do: 'memory', id: 3 }])
  assert.deepEqual(step(home, { t: 'reveal' })[1], [])
  assert.deepEqual(names(step(home, { t: 'select', at, by: 'key' })[1]), ['memory'])
  const shown = run(s, { t: 'modal', on: true })[0]
  assert.equal(step(shown, { t: 'back' })[0].pick, null)
  assert.equal(step(s, { t: 'back' })[0].pick, null)
  assert.equal(step(s, { t: 'select', at: null })[0].pick, null)
})
