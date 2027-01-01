import { Rec, Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const field = Schema.optionalKey(Schema.NullOr(Schema.Int))
const row = Schema.Struct({ id: Schema.Int, left: field, right: field })
const state = Schema.Struct({ current: row, rows: Schema.Array(row), made: Schema.Array(row) })
const old = { id: 1, left: 4, right: 5 }
const start = { current: old, rows: [old], made: [old] }

it.each([
  { id: 2, left: null },
  { id: 3, right: null },
  { id: 4 },
  { id: 5, left: null, right: null },
])('a literal and both append forms store only supplied keys for row $id', given => {
  const write = Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state: target }) => [
      Transition.set(target.current, given),
      Transition.append(target.rows, given),
      Transition.append(target.made, Rec.make(row, given)),
    ],
  })
  const expected = { current: given, rows: [old, given], made: [old, given] }
  expect(Result.getOrThrow(specStep(write, start, {}, {})).state).toStrictEqual(expected)
  expect(Result.getOrThrow(Transition.step(write, start, {})).state).toStrictEqual(expected)
})
