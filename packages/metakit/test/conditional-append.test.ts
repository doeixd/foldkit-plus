import { Expr, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specializingFront } from '../src/passes/specialize.js'

const Row = Schema.Struct({ text: Schema.String })
const Rows = Schema.Array(Row)
const State = Schema.Struct({ nested: Schema.Struct({ rows: Rows }), copy: Rows, self: Rows })
const stored = { text: '\ud800', extra: 1 }
const read = { text: '\ufffd' }
const item = { text: 'new\udfff' }
const added = { text: 'new\ufffd' }
const state = { nested: { rows: [stored] }, copy: [], self: [stored] }

it.each([
  { appendFirst: true, flag: true },
  { appendFirst: true, flag: false },
  { appendFirst: false, flag: true },
  { appendFirst: false, flag: false },
])('conditional append with $appendFirst as first arm and guard $flag', ({ appendFirst, flag }) => {
  const edit = Transition.make({
    state: State,
    input: Schema.Struct({ flag: Schema.Boolean, item: Row }),
    apply: ({ state, input }) => {
      const rows = state.nested.rows
      const append = Transition.append(rows, input.item).value
      const choice = Expr.when(input.flag, {
        then: appendFirst ? append : rows,
        else: appendFirst ? rows : append,
      })
      return [
        Transition.set(rows, choice),
        Transition.set(state.copy, choice),
        Transition.set(state.self, state.self),
      ]
    },
  })
  const input = { flag, item }
  const tail = flag === appendFirst ? [added] : []
  const expected = { nested: { rows: [stored, ...tail] }, copy: [read, ...tail], self: [read] }
  const front = specializingFront({ partial: { state, input } })
  const specialized = Compile.Front.transition(front, edit)
  for (const step of [edit, specialized]) {
    expect(Result.getOrThrow(Transition.step(step, state, input)).state).toStrictEqual(expected)
    const next = Compile.transition(step)(state, input)
    if (!next.ok) throw next.why
    expect(next.state).toStrictEqual(expected)
  }
})

it('projects a fresh append even when the input aliases a stored row', () => {
  const edit = Transition.make({
    state: State,
    input: Row,
    apply: ({ state, input }) => [Transition.append(state.self, input)],
  })
  const shared = { text: 'plain', extra: 1 }
  const start = { ...state, self: [shared] }
  const expected = [shared, { text: 'plain' }]
  expect(Result.getOrThrow(Transition.step(edit, start, shared)).state.self).toStrictEqual(expected)
  const next = Compile.transition(edit)(start, shared)
  if (!next.ok) throw next.why
  expect(next.state.self).toStrictEqual(expected)
})

it('projects shared rows in a whole copy but keeps them in the list it edits', () => {
  const edit = Transition.make({
    state: State,
    input: Row,
    apply: ({ state, input }) => [
      Transition.set(state.copy, state.nested.rows),
      Transition.append(state.nested.rows, input),
    ],
  })
  const shared = { text: 'plain', extra: 1 }
  const first = { text: 'first' }
  const start = { ...state, nested: { rows: [first, shared] }, copy: [shared] }
  const expected = {
    ...start,
    nested: { rows: [first, shared, added] },
    copy: [first, { text: 'plain' }],
  }
  expect(Result.getOrThrow(Transition.step(edit, start, item)).state).toStrictEqual(expected)
  const next = Compile.transition(edit)(start, item)
  if (!next.ok) throw next.why
  expect(next.state).toStrictEqual(expected)
})
