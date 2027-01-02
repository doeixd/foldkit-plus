import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'

const keys = [
  null,
  undefined,
  false,
  true,
  -Infinity,
  -1,
  0,
  1,
  Infinity,
  NaN,
  '1',
  '\ue000',
  '\ud800',
  '\ud801',
  '\ufffd',
  '😀',
] as const

it('orders host scalar keys in the same equivalence classes as a Map', () => {
  for (const [i, left] of keys.entries()) {
    for (const [j, right] of keys.entries()) {
      expect(Math.sign(Kept.compareCanonicalKey(left, right))).toBe(Math.sign(i - j))
    }
  }
  expect(Kept.compareCanonicalKey(-0, 0)).toBe(0)
  const before = Kept.mapFromEntries([
    [NaN, 'first'],
    [-0, 'zero'],
  ] as const)
  const next = before.set(NaN, 'zero')
  expect(next.size).toBe(2)
  expect(next.get(0)).toBe('zero')
  expect(next.get(NaN)).toBe('zero')
  expect(before.get(NaN)).toBe('first')
  expect(next.remove(NaN).entries()).toEqual([[0, 'zero']])
})

it('keeps an explicit NaN key when its row changes by position or by key', () => {
  const table = Kept.tableFromEntries('id', [[NaN, 'old']])
  for (const next of [Arr.withOp.evaluate([table, 0, 'new']), Lowered.replace(table, NaN, 'new')]) {
    if (!Lowered.isTable(next)) throw new Error('expected a table')
    expect(Kept.tableGet(next, NaN)).toEqual(Option.some('new'))
  }
  expect(Kept.tableGet(table, NaN)).toEqual(Option.some('old'))
})

const Row = Schema.Struct({ id: Schema.Int })
const Rows = Schema.Array(Row)
const pipe = Kept.pipe(Rows, Kept.sort(Row, [{ by: () => 0 }]))

it('rejects repeated host keys before a fresh list and its index can disagree', () => {
  const filter = Kept.filter(Row, () => true)
  const fold = Kept.sum(Row, row => row.id)
  for (const key of keys) {
    const entries = [
      [key, { id: 1 }],
      [key === 0 ? -0 : key, { id: 2 }],
    ] as const
    for (const make of [
      () => Kept.tableFromEntries('id', entries),
      () => Kept.evaluatePipeline(pipe, entries),
      () => Kept.initPipeline(pipe, entries),
      () => Kept.evaluateOperator(Rows, filter, entries),
      () => Kept.initOperator(Rows, filter, entries),
      () => Kept.initFold(fold, entries),
    ])
      expect(make).toThrow('duplicate host key')
  }
})

it('composes only changes that name the same host row', () => {
  const add = Kept.addedDelta(NaN, 1)
  const remove = Kept.removedDelta(NaN, 1)
  expect(Kept.composeDeltas([add], [remove])).toEqual([])
  expect(Kept.composeKeyDeltas(Kept.addedDelta(-0, 1), Kept.removedDelta(0, 1))).toEqual([])
  expect(() =>
    Kept.composeKeyDeltas(Kept.addedDelta(null, 1), Kept.removedDelta(undefined, 1)),
  ).toThrow('same key')
})

it('addresses each tied row independently across a replay and changes', () => {
  const entries = keys.map((key, id) => [key, { id }] as const)
  const rows = entries.map(([, row]) => row)
  const reverse = entries.slice().reverse()
  const fromEmpty = Kept.stepPipeline(
    Kept.initPipeline(pipe, []),
    reverse.map(([key, row]) => Kept.addedDelta(key, row)),
  )
  expect(Kept.evaluatePipeline(pipe, reverse)).toEqual(Kept.keptValue(rows))
  for (const initial of [Kept.initPipeline(pipe, reverse), fromEmpty.state]) {
    expect(Kept.pipelineOutcome(initial)).toEqual(Kept.keptValue(rows))
    for (const [i, key] of keys.entries()) {
      const update = Kept.stepPipeline(initial, [Kept.updatedChange(key, { id: -1 })])
      expect(Kept.pipelineOutcome(update.state)).toEqual(
        Kept.keptValue(rows.map((row, j) => (j === i ? { id: -1 } : row))),
      )
      const remove = Kept.stepPipeline(update.state, [Kept.removedChange(key)])
      expect(Kept.pipelineOutcome(remove.state)).toEqual(
        Kept.keptValue(rows.filter((_, j) => j !== i)),
      )
    }
  }
})

it('normalizes projection text even when the host keys differ', () => {
  const Text = Schema.Struct({ text: Schema.String })
  const distinct = Kept.pipe(
    Schema.Array(Text),
    Kept.distinct(Text, row => row.text),
  )
  const initial = Kept.initPipeline(distinct, [
    ['\ud800', { text: '\ud800' }],
    ['\ufffd', { text: '\ufffd' }],
  ])
  expect(Kept.pipelineOutcome(initial)).toEqual(Kept.keptValue(['\ufffd']))
  const next = Kept.stepPipeline(initial, [Kept.removedChange('\ufffd')])
  expect(Kept.pipelineOutcome(next.state)).toEqual(Kept.keptValue(['\ufffd']))
})
