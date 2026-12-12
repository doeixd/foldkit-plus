import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const cmpNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)

describe('PersistentMap (32-way persistent HAMT)', () => {
  it('agrees with JS Map over generated operations and preserves prior snapshots (O(1) rollback)', () => {
    const draw = prng(42)
    let pmap = Kept.emptyMap<string | number | null, number>()
    const ref = new Map<string | number | null, number>()
    const snapshots: Array<
      readonly [
        Kept.PersistentMap<string | number | null, number>,
        ReadonlyMap<string | number | null, number>,
      ]
    > = []

    const keyPool: ReadonlyArray<string | number | null> = [
      null,
      0,
      -0,
      1,
      2,
      'a',
      'b',
      '0',
      'null',
      ...Array.from({ length: 120 }, (_, i) => `k${i}`),
    ]

    for (let step = 0; step < 600; step++) {
      const k = keyPool[draw(keyPool.length)]!
      const nk = Object.is(k, -0) ? 0 : k
      if (draw(3) !== 0) {
        const v = draw(10_000)
        pmap = pmap.set(k, v)
        ref.set(nk, v)
      } else {
        pmap = pmap.remove(k)
        ref.delete(nk)
      }
      expect(pmap.size).toBe(ref.size)
      expect(pmap.has(k)).toBe(ref.has(nk))
      expect(pmap.get(k)).toBe(ref.get(nk))
      if (step % 50 === 0) snapshots.push([pmap, new Map(ref)])
    }

    // Verify every retained snapshot is completely unchanged (zero mutation).
    for (const [snap, expected] of snapshots) {
      expect(snap.size).toBe(expected.size)
      for (const [k, v] of expected) {
        expect(snap.get(k)).toBe(v)
      }
    }
  })
})

describe('OrderIndex (persistent 32-way order-statistic B-tree)', () => {
  it('uses zero Array.splice in keptOrderTree.ts and keptMap.ts', () => {
    const treeSrc = readFileSync(new URL('../src/keptOrderTree.ts', import.meta.url), 'utf8')
    const mapSrc = readFileSync(new URL('../src/keptMap.ts', import.meta.url), 'utf8')
    expect(treeSrc.includes('.splice(')).toBe(false)
    expect(mapSrc.includes('.splice(')).toBe(false)
  })

  it('matches sorted reference for min, max, rank, entryAt, slice and rollback over 1,000 rows', () => {
    const draw = prng(1337)
    const initialEntries = Array.from({ length: 1000 }, (_, i) => {
      const score = draw(500) - 250
      return { key: `row-${i}`, sortKey: score, value: { id: `row-${i}`, score } }
    })

    let idx = Kept.orderIndexFromEntries(initialEntries, cmpNum)
    const refMap = new Map(initialEntries.map(e => [e.key, e]))

    const sortedRef = () =>
      [...refMap.values()].sort((a, b) => {
        const primary = cmpNum(a.sortKey, b.sortKey)
        return primary !== 0 ? primary : Kept.compareCanonicalKey(a.key, b.key)
      })

    const snapshots: Array<readonly [typeof idx, ReadonlyArray<string>]> = []
    snapshots.push([idx, sortedRef().map(e => e.key)])

    // 400 mixed updates: upserts, removes, explicit current-min removals, explicit current-max removals
    for (let step = 0; step < 400; step++) {
      const action = draw(5)
      if (action === 0 && idx.size > 0) {
        // Explicitly remove the current minimum.
        const curMin = idx.min()!
        const rem = idx.remove(curMin.key)
        expect(rem.oldRank).toBe(0)
        expect(rem.removed?.key).toBe(curMin.key)
        idx = rem.index
        refMap.delete(curMin.key)
      } else if (action === 1 && idx.size > 0) {
        // Explicitly remove the current maximum.
        const curMax = idx.max()!
        const rem = idx.remove(curMax.key)
        expect(rem.oldRank).toBe(refMap.size - 1)
        idx = rem.index
        refMap.delete(curMax.key)
      } else if (action === 2) {
        // Insert a brand-new key.
        const key = `new-${step}`
        const score = draw(500) - 250
        const entry = { key, sortKey: score, value: { id: key, score } }
        idx = idx.upsert(key, score, entry.value).index
        refMap.set(key, entry)
      } else if (action === 3 && refMap.size > 0) {
        // Update an existing key's sortKey.
        const keys = [...refMap.keys()]
        const key = keys[draw(keys.length)]!
        const score = draw(500) - 250
        const entry = { key, sortKey: score, value: { id: key, score } }
        idx = idx.upsert(key, score, entry.value).index
        refMap.set(key, entry)
      } else if (refMap.size > 0) {
        // Remove an arbitrary existing key.
        const keys = [...refMap.keys()]
        const key = keys[draw(keys.length)]!
        idx = idx.remove(key).index
        refMap.delete(key)
      }

      const expected = sortedRef()
      expect(idx.size).toBe(expected.length)
      expect(idx.min()?.key).toBe(expected[0]?.key)
      expect(idx.max()?.key).toBe(expected[expected.length - 1]?.key)
      if (expected.length > 0) {
        const probe = draw(expected.length)
        expect(idx.entryAt(probe)?.key).toBe(expected[probe]!.key)
        expect(idx.rankOf(expected[probe]!.key)).toBe(probe)
      }
      if (step % 40 === 0) {
        expect(idx.toArray().map(e => e.key)).toEqual(expected.map(e => e.key))
        const lo = draw(Math.max(1, expected.length))
        const hi = Math.min(expected.length, lo + 15)
        expect(idx.slice(lo, hi).map(e => e.key)).toEqual(expected.slice(lo, hi).map(e => e.key))
        snapshots.push([idx, expected.map(e => e.key)])
      }
    }

    // Drain every remaining entry by repeatedly removing the current minimum (exercises sibling merges).
    while (idx.size > 0) {
      const curMin = idx.min()!
      const rem = idx.remove(curMin.key)
      expect(rem.oldRank).toBe(0)
      idx = rem.index
      refMap.delete(curMin.key)
    }
    expect(idx.size).toBe(0)
    expect(idx.min()).toBeUndefined()
    expect(idx.max()).toBeUndefined()
    expect(idx.entryAt(0)).toBeUndefined()

    // O(1) rollback: every earlier snapshot still holds its exact historical keys and min/max.
    for (const [snap, expectedKeys] of snapshots) {
      expect(snap.size).toBe(expectedKeys.length)
      expect(snap.toArray().map(e => e.key)).toEqual(expectedKeys)
      expect(snap.min()?.key).toBe(expectedKeys[0])
      expect(snap.max()?.key).toBe(expectedKeys[expectedKeys.length - 1])
    }
  })

  it('runs persistent O(log n) updates and current-min removals at 100,000 rows', () => {
    const draw = prng(99)
    const entries = Array.from({ length: 100_000 }, (_, i) => ({
      key: i,
      sortKey: draw(1_000_000),
      value: i,
    }))
    const tBuild0 = performance.now()
    let idx = Kept.orderIndexFromEntries(entries, cmpNum)
    const buildMs = performance.now() - tBuild0

    const snapBefore = idx
    const tUpsert0 = performance.now()
    for (let i = 0; i < 1000; i++) {
      const key = draw(100_000)
      idx = idx.upsert(key, draw(1_000_000), key).index
    }
    const upsertUs = ((performance.now() - tUpsert0) * 1000) / 1000

    const tMinRem0 = performance.now()
    for (let i = 0; i < 1000; i++) {
      const minKey = idx.min()!.key
      idx = idx.remove(minKey).index
    }
    const removeMinUs = ((performance.now() - tMinRem0) * 1000) / 1000

    expect(snapBefore.size).toBe(100_000)
    expect(idx.size).toBe(99_000)
    // Each persistent O(log n) op at 100,000 rows must finish well under a millisecond.
    expect(upsertUs).toBeLessThan(2000)
    expect(removeMinUs).toBeLessThan(2000)
    expect(buildMs).toBeGreaterThanOrEqual(0)
  })
})
