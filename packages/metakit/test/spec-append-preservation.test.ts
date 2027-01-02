import { Expr, Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const row = Schema.Struct({ text: Schema.String })
const rows = Schema.Array(row)
const state = Schema.Struct({ source: rows, destination: rows, self: rows })
const edit = Transition.make({
  state,
  input: row,
  apply: ({ state, input }) => {
    const append = Transition.append(state.source, input)
    return [
      append,
      Transition.set(state.destination, append.value),
      Transition.set(state.self, state.self),
    ]
  },
})

it.each([
  { stored: '\ud800', read: '\ufffd' },
  { stored: 'x\udfff', read: 'x\ufffd' },
  { stored: '\ud83d\ude00', read: '\ud83d\ude00' },
])('only an append to its own list keeps untouched rows for $stored', ({ stored, read }) => {
  const old = [
    { text: stored, extra: 1 },
    { text: stored, extra: 2 },
  ]
  const start = { source: old, destination: [], self: old }
  const input = { text: stored }
  const added = { text: read }
  const expected = {
    source: [...old, added],
    destination: [added, added, added],
    self: [added, added],
  }
  expect(Result.getOrThrow(specStep(edit, start, input, {})).state).toStrictEqual(expected)
  expect(Result.getOrThrow(Transition.step(edit, start, input)).state).toStrictEqual(expected)
})

it('a branch can supply an append to a nested destination', () => {
  const choose = Transition.make({
    state: Schema.Struct({ nested: Schema.Struct({ rows }) }),
    input: Schema.Struct({ add: Schema.Boolean, item: row }),
    apply: ({ state, input }) => [
      Transition.set(
        state.nested.rows,
        Expr.when(input.add, {
          then: Transition.append(state.nested.rows, input.item).value,
          else: state.nested.rows,
        }),
      ),
    ],
  })
  const item = { text: '\ud800' }
  const start = { nested: { rows: [item] } }
  const input = { add: true, item }
  const skip = { add: false, item }
  expect(Result.getOrThrow(specStep(choose, start, skip, {})).state).toBe(start)
  expect(Result.getOrThrow(Transition.step(choose, start, skip)).state).toBe(start)
  const expected = { nested: { rows: [item, { text: '\ufffd' }] } }
  expect(Result.getOrThrow(specStep(choose, start, input, {})).state).toStrictEqual(expected)
  expect(Result.getOrThrow(Transition.step(choose, start, input)).state).toStrictEqual(expected)
})
