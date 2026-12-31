import { Arr, Expr, Transition } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './spec/step.js'

const row = Schema.Struct({ text: Schema.String, n: Schema.Option(Schema.Int) })
const rows = Schema.Array(row)
const state = Schema.Struct({ rows, copy: rows })
const input = Schema.Struct({ index: Schema.Int, item: row, flag: Schema.Boolean })
const first = { text: '\ud800', n: Option.some(1), extra: 1 }
const last = { text: '\udfff', n: Option.none<number>(), extra: 2 }
const old = { text: 'old', n: Option.some(3) }
const start = { rows: [first, old, last], copy: [] }
const item = { text: 'new\ud800', n: Option.some(4) }
const replaced = { text: 'new\ufffd', n: item.n }
const given = { index: 1, item, flag: true }
const projected = (middle: typeof row.Type) => [
  { text: '\ufffd', n: first.n },
  middle,
  { text: '\ufffd', n: last.n },
]

it('a replacement preserves storage on both sides only at its own list', () => {
  const edit = Transition.make({
    state,
    input,
    apply: ({ state, input }) => {
      const list = Arr.with(state.rows, input.index, input.item)
      return [Transition.set(state.rows, list), Transition.set(state.copy, list)]
    },
  })
  const expected = { rows: [first, replaced, last], copy: projected(replaced) }
  expect(Result.getOrThrow(Transition.step(edit, start, given)).state).toStrictEqual(expected)
  expect(Result.getOrThrow(specStep(edit, start, given, {})).state).toStrictEqual(expected)
})

it.each([
  { append: true, flag: true },
  { append: true, flag: false },
  { append: false, flag: true },
  { append: false, flag: false },
])('a conditional edit with append $append and flag $flag', ({ append, flag }) => {
  const edit = Transition.make({
    state,
    input,
    apply: ({ state, input }) => {
      const change = append
        ? Transition.append(state.rows, input.item).value
        : Arr.with(state.rows, input.index, input.item)
      return [Transition.set(state.rows, Expr.when(input.flag, { then: state.rows, else: change }))]
    },
  })
  const values = { ...given, flag }
  const before = {
    rows: [{ text: first.text, n: first.n }, old, { text: last.text, n: last.n }],
    copy: [],
  }
  const appended = flag ? before.rows : [...before.rows, replaced]
  const replacedRows = projected(flag ? old : replaced)
  const expected = { ...before, rows: append ? appended : replacedRows }
  expect(Result.getOrThrow(Transition.step(edit, before, values)).state).toStrictEqual(expected)
  expect(Result.getOrThrow(specStep(edit, before, values, {})).state).toStrictEqual(expected)
})
