import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
type Row = typeof Row.Type
const a: Row = { id: 'a', n: 3 }
const b: Row = { id: 'b', n: 4 }
const changed: Row = { id: 'b', n: 9 }
const entries = [
  ['a', a],
  ['b', b],
] as const
const table = Kept.tableFromEntries('id', entries)
const rows = Schema.Array(Row)
const keep = Kept.filter(Row, () => true)
const operator = Kept.initOperator(rows, keep, entries)
const pipeline = Kept.initPipeline(Kept.pipe(rows, keep), entries)
const fold = Kept.initFold(
  Kept.sum(Row, $ => $.n),
  entries,
)

it('emits held values from bare changes and feeds those deltas into another stage', () => {
  const changes = [Kept.updatedChange('b', changed), Kept.removedChange('a')]
  const step = Kept.stepOperator(operator, changes)
  expect(step.deltas).toStrictEqual([
    Kept.updatedDelta('b', b, changed),
    Kept.removedDelta('a', a, 0),
  ])
  expect(Kept.applyDeltas(table, changes).toArray()).toStrictEqual([changed])
  expect(Kept.foldOutcome(Kept.stepFold(fold, step.deltas))).toEqual(Kept.keptValue(9))
})

const failRead = (): never => {
  throw new Error('unexpected read')
}

it('ignores old-value getters and batch methods supplied by the caller', () => {
  const changes = [
    Object.defineProperty(Kept.updatedChange('b', changed), 'before', { get: failRead }),
    Object.defineProperty(Kept.removedChange('a'), 'row', { get: failRead }),
  ]
  Object.defineProperty(changes, 'map', { get: failRead })
  Object.defineProperty(changes, Symbol.iterator, { get: failRead })
  expect(Kept.pipelineOutcome(Kept.stepPipeline(pipeline, changes).state)).toEqual(
    Kept.keptValue([changed]),
  )
  expect(Kept.applyDeltas(table, changes).toArray()).toStrictEqual([changed])
})

it('retains the same row on a move and takes a composed update once for repeated replay', () => {
  const move = Kept.movedDelta('b', 1, 0)
  expect(Kept.applyDelta(table, move).toArray()[0]).toBe(b)
  const reads: string[] = []
  const update = {
    ...Kept.updatedDelta('b', b, changed),
    get key() {
      reads.push('key')
      return 'b'
    },
    get after() {
      reads.push('after')
      return changed
    },
  }
  const composed = Kept.composeDeltas([move], [update])
  expect(composed).toStrictEqual([Kept.updatedDelta('b', b, changed), move])
  expect(Kept.applyDeltas(table, composed).toArray()).toStrictEqual([changed, a])
  expect(Kept.operatorOutcome(Kept.stepOperator(operator, composed).state)).toEqual(
    Kept.keptValue([changed, a]),
  )
  expect(reads.sort()).toEqual(['after', 'key'])
})

const relation = Relation.define({
  name: 'Row.self',
  parent: Row,
  child: Row,
  parentKey: row => row.id,
  foreignKey: row => row.id,
})
const joined = Kept.initJoin(Kept.join<Row, Row>(relation), entries, entries)
const legacy = Object.defineProperty(Kept.movedDelta('b', 1, 0), 'row', { get: failRead })
const doors: Readonly<Record<string, () => unknown>> = {
  constructor: () => Reflect.apply(Kept.movedDelta, undefined, ['b', 1, 0, changed]),
  applyDelta: () => Kept.applyDelta(table, legacy),
  applyDeltas: () => Kept.applyDeltas(table, [legacy]),
  composeKeyDeltas: () => Kept.composeKeyDeltas(legacy, Kept.removedDelta('b', b)),
  composeFirst: () => Kept.composeDeltas([legacy], []),
  composeSecond: () => Kept.composeDeltas([], [legacy]),
  operator: () => Kept.stepOperator(operator, [legacy]),
  fold: () => Kept.stepFold(fold, [legacy]),
  pipeline: () => Kept.stepPipeline(pipeline, [legacy]),
  resumable: () => Kept.stepResumable(Kept.asResumable(pipeline), [legacy]),
  parent: () => Kept.stepJoin(joined, [legacy], []),
  child: () => Kept.stepJoin(joined, [], [legacy]),
}

it.each(Object.entries(doors))('%s rejects a legacy move without reading its payload', (_, run) => {
  expect(run).toThrow(/Moved cannot carry a row/)
})
