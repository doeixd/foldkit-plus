import { Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'

test('a step accepts changes or emitted deltas, and only emits deltas', () => {
  const Row = Schema.Struct({ active: Schema.Boolean })
  const op = Kept.filter(Row, $ => $.active)
  const state = Kept.initOperator(Schema.Array(Row), op, [['a', { active: true }]])
  const step = Kept.stepOperator(state, [
    Kept.updatedChange('a', { active: false }),
    Kept.removedChange('a'),
  ])
  expectTypeOf(step.deltas).toEqualTypeOf<ReadonlyArray<Kept.RowDelta<typeof Row.Type>>>()
  Kept.stepOperator(state, step.deltas)
  // @ts-expect-error the operator's input fixes the replacement type
  Kept.stepOperator(state, [Kept.updatedChange('a', { active: 1 })])
  // @ts-expect-error composition needs the value that left
  Kept.composeDeltas(step.deltas, [Kept.removedChange('a')])
  // @ts-expect-error composition needs the previous value
  Kept.composeDeltas(step.deltas, [Kept.updatedChange('a', { active: true })])
})

test('a move cannot replace a row even through an intermediate variable', () => {
  const move = Kept.movedDelta(1, 0, 2)
  expectTypeOf(move).toEqualTypeOf<Kept.MovedDelta<number>>()
  const stale = { ...move, row: 'new' }
  expectTypeOf(stale).not.toExtend<Kept.RowChange<string, number>>()
  expectTypeOf(stale).not.toExtend<Kept.RowDelta<string, number>>()
  // @ts-expect-error changing a value requires an update
  Kept.movedDelta(1, 0, 2, 'new')
})
