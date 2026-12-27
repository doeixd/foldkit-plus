/** A record a term makes of parts it reads and one part it refuses is refused, for the reason of that part, by a step and a page. */
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Num, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const Row = Schema.Struct({ n: Schema.Int, held: Schema.Struct({ x: Schema.Int }) })
const Outer = Schema.Struct({ row: Row, held: Schema.Struct({ x: Schema.Int }) })
const Input = Schema.Struct({ by: Schema.Int })
const row = { n: Number.MAX_SAFE_INTEGER, held: { x: 1 } }

it('where the record is written whole', () => {
  const bump = Transition.make({
    state: Row,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(state, Rec.make(Row, { n: Num.add(state.n, input.by), held: state.held })),
    ],
  })
  const step = Result.getFailure(Transition.step(bump, row, { by: 1 }))
  expect(step).toMatchObject({
    value: { why: { _tag: 'Evaluation', refusal: { reason: 'unsafe-integer', at: 'num.add' } } },
  })
  const page = Compile.transition(bump)(row, { by: 1 })
  expect(page).toMatchObject({
    ok: false,
    why: { _tag: 'Evaluation', refusal: { reason: 'unsafe-integer', at: 'num.add' } },
  })
})

it('where the record is a part of one', () => {
  const bump = Transition.make({
    state: Outer,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(
        state,
        Rec.make(Outer, {
          row: Rec.make(Row, { n: Num.add(state.row.n, input.by), held: state.row.held }),
          held: state.held,
        }),
      ),
    ],
  })
  const start = { row, held: { x: 2 } }
  expect(Result.getFailure(Transition.step(bump, start, { by: 1 }))).toMatchObject({
    value: { why: { _tag: 'Evaluation', refusal: { reason: 'unsafe-integer', at: 'num.add' } } },
  })
  expect(Compile.transition(bump)(start, { by: 1 })).toMatchObject({
    ok: false,
    why: { _tag: 'Evaluation', refusal: { reason: 'unsafe-integer' } },
  })
})

it('where another part of the record is asked for', () => {
  const read = Transition.make({
    state: Outer,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(
        state.held,
        Rec.get(
          Rec.make(Row, { n: Num.add(state.row.n, input.by), held: state.row.held }),
          made => made.held,
        ),
      ),
    ],
  })
  const start = { row, held: { x: 2 } }
  const why = { _tag: 'Evaluation', refusal: { reason: 'unsafe-integer', at: 'num.add' } }
  expect(Result.getFailure(Transition.step(read, start, { by: 1 }))).toMatchObject({
    value: { why },
  })
  expect(Result.merge(Transition.step(read, start, { by: 0 }))).toMatchObject({
    state: { held: { x: 1 } },
  })
})
