import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Keyed from '@doeixd/metakit/keyed'
import { specializingFront } from '../src/passes/specialize.js'
import * as Compile from '@doeixd/metakit/compile'
import * as Lowered from '@doeixd/metakit/lowered'
import { Arr, Eq, Expr, Transition } from '@doeixd/metakit'

const Row = Schema.Struct({ id: Schema.Int, text: Schema.String })
const Rows = Arr.keyed(Row, row => row.id)
const State = Schema.Struct({ rows: Rows, other: Rows })
const surrogate = '\ud800'
const replacement = '\ufffd'
const rows = [{ id: 1, text: surrogate }]
const normal = [{ id: 1, text: replacement }]
const appended = [...rows, { id: 2, text: replacement }]
const duplicate = { id: 1, text: surrogate }
const fresh = { id: 2, text: surrogate }
const other = [{ id: 3, text: '\ud801' }]
const state = { rows: Keyed.make(Rows, rows), other: Keyed.make(Rows, other) }
const page = { rows: Lowered.keyed('id', rows), other: Lowered.keyed('id', other) }
const append = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.append(state.rows, input)],
})
const insert = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.insert(state.rows, input)],
})
const fields = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.insert(state.rows, { id: input.id, text: input.text })],
})
const appendFields = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.append(state.rows, { id: input.id, text: input.text })],
})
const elsewhere = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [
    Transition.set(state.rows, Transition.append(state.other, input).value),
  ],
})
const self = Transition.make({
  state: State,
  input: Row,
  apply: ({ state }) => [Transition.set(state.rows, state.rows)],
})
const cond = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [
    Transition.set(
      state.rows,
      Expr.when(Eq.is(input.id, 2), { then: state.rows, else: state.other }),
    ),
  ],
})

it.each([
  ['append', append, fresh, appended],
  ['insert', insert, fresh, appended],
  ['duplicate', insert, duplicate, rows],
  ['conditional self', cond, fresh, normal],
  ['conditional copy', cond, duplicate, [{ id: 3, text: replacement }]],
  [
    'append elsewhere',
    elsewhere,
    fresh,
    [
      { id: 3, text: replacement },
      { id: 2, text: replacement },
    ],
  ],
  ['direct self', self, fresh, normal],
  ['fields', fields, fresh, appended],
  ['fields duplicate', fields, duplicate, rows],
  ['append-fields', appendFields, fresh, appended],
] as const)('%s preserves text only on rows left in place', (_, step, input, expected) => {
  const result = Result.getOrThrow(Transition.step(step, state, input))
  expect(Keyed.toArray(result.state.rows)).toStrictEqual(expected)
  const next = Compile.transition(step)(page, input)
  if (!next.ok) throw next.why
  expect(Lowered.rows('append', next.state.rows)).toStrictEqual(expected)
})

it.each([{ input: duplicate }, { state, input: duplicate }])(
  'specializing an insert preserves the untouched row with %o known',
  partial => {
    const specialized = Compile.Front.transition(specializingFront({ partial }), insert)
    expect(Result.getOrThrow(Transition.step(specialized, state, duplicate)).state).toBe(state)
  },
)
