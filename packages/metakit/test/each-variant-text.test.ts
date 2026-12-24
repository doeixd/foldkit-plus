import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Keyed from '@doeixd/metakit/keyed'

const edit = (left: string, right: string) => {
  const step = Schema.Union([
    Schema.TaggedStruct(left, { payload: Schema.Struct({ x: Schema.Int }) }),
    Schema.TaggedStruct(right, {
      payload: Schema.Struct({ x: Schema.Int, y: Schema.Int }),
      other: Schema.String,
    }),
  ])
  const Row = Schema.Struct({ id: Schema.Int, step })
  const Rows = Arr.keyed(Row, r => r.id)
  const Outer = Schema.Struct({ rows: Rows })
  const update = Transition.make({
    state: Row,
    input: Schema.Struct({ x: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.step.payload.x, input.x)],
  })
  const row = { id: 1, step: { _tag: right, payload: { x: 0, y: 2 }, other: 'held' } }
  const expected = { id: 1, step: { ...row.step, payload: { x: 7, y: 2 } } }
  expect(Result.getOrThrow(Transition.step(update, row, { x: 7 })).state).toStrictEqual(expected)
  const child = Machine.make({ state: Row, transitions: { update } })
  return () => {
    const placed = Machine.each(Path.from(Outer).rows, child).transitions.update
    const result = Result.getOrThrow(
      Transition.step(placed, { rows: Keyed.make(Rows, [row]) }, { id: 1, x: 7 }),
    )
    expect(Keyed.toArray(result.state.rows)).toStrictEqual([expected])
  }
}

it.each([
  ['\ud800', '\ufffd'],
  ['\ud800', '\udc00'],
  ['\ufffd', '\ud800'],
])('refuses a row edit whose reconstruction cannot distinguish %j from %j', (left, right) => {
  expect(edit(left, right)).toThrow(/Machine\.each: .*"step".*same text/)
})

it.each([
  ['A', 'B'],
  ['A', '\ud800'],
  ['\ud800', 'B'],
])('keeps the declared sibling fields of distinguishable variants %j and %j', (left, right) => {
  edit(left, right)()
})
