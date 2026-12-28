import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Ord } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Row = Schema.Struct({ n: Schema.Number })
const check = <A extends boolean | number>(
  spec: Kept.FoldSpec<typeof Row.Type, A>,
  hit: NoInfer<A>,
  miss: NoInfer<A>,
) =>
  describe(spec._tag, () => {
    it('retracts the contribution at entry under the same key on either branch', () => {
      const row = { n: 2 }
      const state = Kept.initFold(spec, [
        [-0, row],
        ['0', { n: -3 }],
      ])
      row.n = -7
      const changed = Kept.stepFold(state, [Kept.updatedDelta(0, row, { n: -1 })])
      const removed = Kept.stepFold(state, [Kept.removedDelta(0, row)])
      expect(Kept.foldOutcome(changed)).toEqual(Kept.keptValue(miss))
      expect(Kept.foldOutcome(removed)).toEqual(Kept.keptValue(miss))
      expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(hit))
    })

    it('keeps newly decisive rows through moves and ignores the old row on removal', () => {
      const row = { n: 1 }
      const before = { n: -2 }
      const state = Kept.initFold(spec, [
        ['a', before],
        ['b', { n: -4 }],
      ])
      before.n = 6
      const moved = Kept.stepFold(state, [
        Kept.updatedDelta('a', before, row),
        Kept.movedDelta('a', 0, 1, row),
        Kept.removedDelta('b', { n: 8 }),
      ])
      expect(Kept.foldOutcome(moved)).toEqual(Kept.keptValue(hit))
      let reads = 0
      const old = new Proxy(row, {
        ownKeys(target) {
          reads++
          return Reflect.ownKeys(target)
        },
      })
      const empty = Kept.stepFold(moved, [Kept.removedDelta('a', old)])
      expect(Kept.foldOutcome(empty)).toEqual(Kept.keptValue(miss))
      expect(reads).toBe(0)
    })

    it('reveals the earliest remaining refusal after a move and a retraction', () => {
      const nan = { n: NaN }
      const accessor = {
        get n(): number {
          throw new Error('getter ran')
        },
      }
      const row = { n: 3 }
      const state = Kept.initFold(spec, [
        ['nan', nan],
        ['accessor', accessor],
      ])
      expect(Kept.foldOutcome(state)).toMatchObject({ refusal: { reason: 'non-finite' } })
      const added = Kept.stepFold(state, [
        Kept.movedDelta('accessor', 1, 0, accessor),
        Kept.addedDelta('hit', row),
      ])
      expect(Kept.foldOutcome(added)).toEqual(Kept.evaluateFold(spec, [accessor, nan, row]))
      row.n = -8
      const removed = Kept.stepFold(added, [Kept.removedDelta('hit', row)])
      expect(Kept.foldOutcome(removed)).toMatchObject({ refusal: { reason: 'unsupported' } })
      const next = Kept.stepFold(removed, [Kept.updatedDelta('accessor', accessor, { n: -1 })])
      expect(Kept.foldOutcome(next)).toMatchObject({ refusal: { reason: 'non-finite' } })
    })
  })

check(
  Kept.count(Row, row => Ord.gt(row.n, 0)),
  1,
  0,
)
check(
  Kept.any(Row, row => Ord.gt(row.n, 0)),
  true,
  false,
)
check(
  Kept.every(Row, row => Ord.lte(row.n, 0)),
  false,
  true,
)
