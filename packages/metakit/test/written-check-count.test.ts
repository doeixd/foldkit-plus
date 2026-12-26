/**
 * How many rows a step's `Written` check reads, counted, so a step that reads
 * every row of a keyed list again fails here and not only as a timeout of the
 * step-time gates (`keyed-step-time.test.ts`). A row's filter counts its runs:
 * once a step has made the state, the next step that writes one row checks
 * that row and its neighbours' keys, the same count at 200 rows as at 2,000.
 * A step that writes nothing it fails, and meets no throw, checks no row
 * again, so the check of the state as given that a throw starts (row 246)
 * never runs on the way.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Num, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'

const runs = { count: 0 }
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int }).check(
  Schema.makeFilter(() => {
    runs.count++
    return undefined
  }),
)
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ total: Schema.Int, lines: Lines })
const SetQty = Transition.make({
  state: State,
  input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
  ],
})
const Count = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.total, Num.add(state.total, 1))],
})

type S = typeof State.Type

/** The state a step made over `size` rows, so a later step may take its rows as checked. */
const madeOver = (size: number): S => {
  const rows = Array.from({ length: size }, (_, at) => ({ id: `r${at}`, qty: 0 }))
  const made = Transition.step(Count, { total: 0, lines: Keyed.make(Lines, rows) }, {})
  if (Result.isFailure(made)) throw new Error('the first step was refused')
  return made.success.state
}

/** The row filter's runs during one step of `transition` from `state`. */
const rowChecks = <I>(transition: Transition.Transition<S, I>, state: S, input: I): number => {
  const before = runs.count
  const stepped = Transition.step(transition, state, input)
  if (Result.isFailure(stepped)) throw new Error('the step was refused')
  return runs.count - before
}

describe('rows a step reads again, counted', () => {
  it('a one-row write checks the same rows at 200 as at 2,000, and fewer than three', () => {
    const counts = [200, 2_000].map(size => rowChecks(SetQty, madeOver(size), { id: 'r7', qty: 3 }))
    expect([counts[0], counts[0]! <= 2]).toEqual([counts[1], true])
  })

  it('a write outside the list checks no row of it', () => {
    expect([200, 2_000].map(size => rowChecks(Count, madeOver(size), {}))).toEqual([0, 0])
  })
})
