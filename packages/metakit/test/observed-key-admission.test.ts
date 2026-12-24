import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { holdInterp, livePlanOf, observedPlanOf } from '../src/transitionObservePlan.js'

const rows = (id: typeof Schema.Int) =>
  Arr.keyed(
    Schema.Struct({ org: Schema.Int, id }),
    Key.by(row => [row.org, row.id]),
  )
const all = rows(Schema.Int)
const positive = rows(Schema.Int.check(Schema.isGreaterThan(0)))
const record = (items: typeof all) =>
  Schema.StructWithRest(Schema.Struct({}), [
    Schema.Record(Schema.TemplateLiteral(['r_', Schema.String]), items),
  ])
const first = { org: 1, id: 1 }
const second = { org: 1, id: -1 }
const insert = {
  kind: 'keyed-insert',
  path: ['r_list'],
  key: { field: Keyed.empty(all).keyField, value: [1, -1] },
  index: 1,
  value: second,
} as const

it('uses destination key admission for an insert through a template signature', () => {
  const state = { r_list: Keyed.make(positive, [first]) }
  const schema = record(all)
  expect(Schema.is(schema)(state)).toBe(true)
  const replayed = Machine.applyObserved(state, [insert], { schema })
  expect(replayed.r_list.toArray()).toStrictEqual([first, second])
  expect(state.r_list.toArray()).toStrictEqual([first])
})

it('narrows key admission even if no entry had to change', () => {
  const state = { r_list: Keyed.make(all, [first]) }
  const schema = record(positive)
  const replayed = Machine.applyObserved(state, [], { schema })
  expect(Option.isNone(replayed.r_list.keyOf(insert.key.value))).toBe(true)
  expect(Machine.applyObserved(replayed, [], { schema })).toBe(replayed)
})

it('only reuses a partial index for the exact declaration', () => {
  const partial = Keyed.partial(positive, [first])
  expect(holdInterp(partial, livePlanOf(positive)!)).toBe(partial)
  expect(() => holdInterp(partial, livePlanOf(all)!)).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
})

it('reuses a matching index when the portable plan has only its selector', () => {
  const state = Keyed.make(positive, [first])
  const plan = { _tag: 'KeyedStructured', selector: { tuple: ['org', 'id'] } } as const
  expect(observedPlanOf(positive)).toEqual(plan)
  expect(Machine.applyObserved(state, [], { plan })).toBe(state)
  const rebuilt = Machine.applyObserved(state, [], { plan, schema: all })
  expect(Option.isSome(rebuilt.keyOf(insert.key.value))).toBe(true)
})
