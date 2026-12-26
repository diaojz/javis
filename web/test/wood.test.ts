import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { GROUND } from '../src/glsl.ts'
import { cloud, cords, fork, FORK, joined, melt, pads, route, TIP, tone, type Twig } from '../src/wood.ts'

const shares = [0.3, 0.2, 0.16, 0.13, 0.1, 0.07, 0.04]
const points = (n: number) => Array.from({ length: n }, (_, i) => [Math.sin(i * 1.7), Math.cos(i * 2.3) * 0.6, Math.sin(i * 0.9 + 1) * 0.4, Math.cos(i * 3.1) * 0.3])

test('every topic gets a limb and every kind of memory a root, whatever their number', () => {
  for (const K of [1, 2, 3, 7, 14]) for (const arms of [1, 5, 9]) {
    const s = Array.from({ length: K }, () => 1 / K), cs = cords(pads(s), s, arms)
    for (let k = 0; k < K; k++) assert.equal(cs.filter(c => c.topic === k && c.main).length, 1, `${K} topics, limb ${k}`)
    assert.equal(new Set(cs.map(c => c.arm)).size, arms, `${K} topics, ${arms} roots`)
    for (const c of cs) {
      assert.ok(c.p.every(p => Number.isFinite(p.x + p.y + p.z)) && c.r.every(r => r > 0))
      assert.ok(c.w.every((w, i) => !i || w >= c.w[i - 1]), 'the way only goes up')
    }
  }
})

test('a larger topic has a larger cloud, and no two clouds sit in the same place', () => {
  const at = pads(shares), low = at.filter(p => p.y < 1.5)
  for (let i = 1; i < low.length; i++) assert.ok(low[i - 1].size >= low[i].size)
  for (const a of at) for (const b of at) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 0.55)
})

test('the wood is one closed skin that stands on the ground, also with very few topics', () => {
  for (const s of [shares, [1], [0.5, 0.5]]) {
    const b = melt(cords(pads(s), s, 5)), n = b.position.length / 3, edges = new Map<number, number>()
    assert.ok(b.index.length > 3000)
    for (let i = 0; i < b.index.length; i += 3) for (let k = 0; k < 3; k++) {
      const p = b.index[i + k], q = b.index[i + (k + 1) % 3], key = p < q ? p * n + q : q * n + p
      edges.set(key, (edges.get(key) ?? 0) + (p < q ? 1 : -1))
    }
    assert.equal([...edges.values()].filter(v => v).length, 0, `${s.length} topics: open edges`)
    let low = 9; for (let i = 1; i < b.position.length; i += 3) low = Math.min(low, b.position[i])
    assert.ok(low < GROUND && low > GROUND - 0.4)
    for (let i = 0; i < b.info.length; i += 4) assert.ok(b.info[i] >= 0 && b.info[i] <= TIP + 1e-6)
  }
})

test('a cloud keeps every memory, apart from the others and inside its size', () => {
  assert.equal(cloud([], 0.5, 1, 1).length, 0)
  for (const n of [1, 2, 60, 400]) {
    const c = cloud(points(n), 0.8, 3, 0.9); assert.equal(c.length, n * 4)
    for (let i = 0; i < n; i++) { assert.ok(c.subarray(i * 4, i * 4 + 4).every(Number.isFinite)); assert.ok(Math.hypot(c[i * 4], c[i * 4 + 2]) < 0.8 * 1.25) }
  }
  const same = cloud(Array.from({ length: 30 }, () => [1, 1, 1, 1]), 0.5, 2, 1), seen = new Set<string>()
  for (let i = 0; i < 30; i++) seen.add(`${same[i * 4].toFixed(3)},${same[i * 4 + 2].toFixed(3)}`)
  assert.equal(seen.size, 30, 'the same memory thirty times is still thirty leaves')
})

test('each leaf has one twig, and light runs from the root to that leaf without a jump', () => {
  const at = pads(shares), cs = cords(at, shares, 5), h = at[0], ps = cloud(points(90), h.size, 0, 1)
  const leaf = (i: number) => new Vector3(h.x + ps[i * 4], h.y + ps[i * 4 + 1], h.z + ps[i * 4 + 2]), limb = cs.find(c => c.topic === 0 && c.main)!, end = limb.p[limb.p.length - 1]
  const twigs: Twig[] = [], owner = new Int32Array(90).fill(-1)
  fork(Array.from({ length: 90 }, (_, i) => i), leaf, end, new Vector3(0, 1, 0), 0, 4, twigs, owner)
  assert.ok(owner.every(o => o >= 0 && o < twigs.length))
  for (const t of twigs) { assert.ok(t.up < twigs.indexOf(t)); if (t.up >= 0) assert.ok(t.p[0].distanceTo(twigs[t.up].p[3]) < 1e-6, 'a twig starts where the one below ends') }
  for (const i of [0, 17, 89]) {
    const way = route(cs, twigs, 0, 2, owner[i], leaf(i), 200)
    assert.ok(way[199].distanceTo(leaf(i)) < 1e-6); assert.ok(way[0].y < GROUND + 0.1)
    for (let k = 1; k < 200; k++) assert.ok(way[k].distanceTo(way[k - 1]) < 0.16, `step ${k} of ${i}`)
  }
  assert.ok(FORK < TIP)
})

test('leaves never take the coral that means "found"', () => {
  for (let hue = 0; hue < 360; hue += 5) for (const K of [1, 7, 12]) for (let k = 0; k < K; k++) {
    const d = Math.abs(((tone(hue, K, k) - 11 + 540) % 360 + 360) % 360 - 180)
    assert.ok(d >= 25, `person ${hue}, topic ${k}/${K}: ${d}`)
  }
})

test('limbs never bulge like a bent pipe, and no root is seen end on from the front', () => {
  for (const K of [1, 2, 3, 5, 8, 12, 14]) for (const arms of [1, 3, 5, 6]) {
    const s = Array(K).fill(1 / K), at = pads(s)
    for (const c of cords(at, s, arms)) {
      const limb = c.p.filter((_, i) => c.w[i] >= 0.45), a = limb[0].y, b = limb[limb.length - 1].y
      if (c.main) assert.ok(Math.max(...limb.map(p => p.y)) <= Math.max(a, b) + 0.13, `limb ${K}/${arms}/${c.topic}`)
      const tip = c.p[0], foot = c.p[18], turn = Math.abs(Math.atan2(tip.x - foot.x, tip.z - foot.z))
      assert.ok(turn > 0.3, `root ${K}/${arms}: ${turn.toFixed(2)}`)
    }
  }
})

test('newcomers find a free place in the cloud, and nobody who was there moves', () => {
  for (const n of [3, 12, 200]) {
    const ps = points(n), size = 0.6, old = cloud(ps, size, 2, 0.5), gap = 1.72 * size / Math.sqrt(Math.max(4, n))
    const more = [...ps, ps[1], ps[1], ps[2]], all = joined(more, 3, size, 2, 0.5)
    assert.deepEqual(all.slice(0, n * 4), old, `${n} leaves stay`)
    assert.deepEqual(joined(more.slice(0, -1), 2, size, 2, 0.5), all.slice(0, (n + 2) * 4), 'also when the last one is taken back')
    for (let i = n; i < n + 3; i++) {
      const k = i < n + 2 ? 1 : 2, d = (j: number) => Math.hypot(all[i * 4] - all[j * 4], all[i * 4 + 2] - all[j * 4 + 2])
      assert.ok(all.slice(i * 4, i * 4 + 4).every(Number.isFinite) && d(k) < gap * 1.1, 'beside its kin')
      for (let j = 0; j < i; j++) assert.ok(d(j) > gap * 0.2, `${n}: ${i} does not cover ${j}`)
    }
  }
})
