import * as Kept from '@doeixd/metakit/kept'
import { Schema } from 'effect'
import { expect, it } from 'vitest'

const Row = Schema.Struct({ n: Schema.Int })
const sum = Kept.sum(Row, row => row.n)
const max = Number.MAX_SAFE_INTEGER

it('retracts exactly what each key contributed, including after a refusal', () => {
  const old = { n: max }
  const base = Kept.initFold(sum, [
    [-0, old],
    ['0', { n: 3 }],
  ])
  expect(Kept.foldOutcome(base)).toMatchObject({ refusal: { reason: 'unsafe-integer' } })
  old.n = -1
  const next = Kept.stepFold(base, [Kept.updatedDelta(0, old, { n: 4 })])
  expect(Kept.foldOutcome(next)).toStrictEqual(Kept.keptValue(7))
  const last = Kept.stepFold(next, [Kept.removedDelta(0, old)])
  expect(Kept.foldOutcome(last)).toStrictEqual(Kept.keptValue(3))
  expect(Kept.foldOutcome(base)).toMatchObject({ refusal: { reason: 'unsafe-integer' } })
})

it('keeps fractional contributions in source order and resumes exact addition after removal', () => {
  const Mixed = Schema.Struct({ n: Schema.Number })
  const total = Kept.sum(Mixed, row => row.n)
  const half = { n: 0.5 }
  const large = { n: 2 ** 52 }
  const negative = { n: -large.n }
  const start = Kept.initFold(total, [
    ['a', large],
    ['b', half],
    ['c', negative],
  ])
  expect(Kept.foldOutcome(start)).toStrictEqual(Kept.keptValue(0))
  const moved = Kept.stepFold(start, [Kept.movedDelta('b', 1, 2, half)])
  expect(Kept.foldOutcome(moved)).toStrictEqual(Kept.keptValue(0.5))
  half.n = 10
  const exact = Kept.stepFold(moved, [
    Kept.removedDelta('b', half),
    Kept.addedDelta('d', { n: max }, 1),
  ])
  expect(Kept.foldOutcome(exact)).toStrictEqual(Kept.keptValue(max))
  expect(Kept.foldOutcome(moved)).toStrictEqual(Kept.keptValue(0.5))
})

it('removes filtered, absent, refused and unsafe values without subtracting the claimed row', () => {
  const Item = Schema.Struct({ on: Schema.Boolean, n: Schema.NullOr(Schema.Number) })
  const total = Kept.sum(
    Item,
    row => row.n,
    row => row.on,
  )
  const keep = { on: true, n: 7 }
  const start = Kept.initFold(total, [
    ['skip', { on: false, n: 10 }],
    ['absent', { on: true, n: null }],
    ['unsafe', { on: true, n: max + 1 }],
    ['bad', { on: true, n: NaN }],
    ['keep', keep],
  ])
  expect(Kept.foldOutcome(start)).toMatchObject({ refusal: { reason: 'non-finite' } })
  const removed = Kept.stepFold(start, [Kept.removedDelta('bad', keep)])
  expect(Kept.foldOutcome(removed)).toMatchObject({ refusal: { reason: 'unsafe-integer' } })
  const next = Kept.stepFold(
    removed,
    ['skip', 'absent', 'unsafe'].map(key => Kept.removedDelta(key, keep)),
  )
  expect(Kept.foldOutcome(next)).toStrictEqual(Kept.keptValue(7))
})
