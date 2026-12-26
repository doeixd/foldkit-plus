/**
 * Row 291's `State` check costs nothing on a state a step gave: a step from
 * the state the previous step returned runs none of the Schema's filters on
 * what it did not write, through `Transition.step` and `Machine.update`, with
 * the state holding an `Option` (a `None` and a `Some`), a nested struct and
 * a list. A start the caller built is still checked whole, and refused where
 * it fails. The class: a part a copy holds that is never `made` (Effect's
 * shared `Option.none()` was one), so the state around it is never known to
 * pass and every step checks it again (the todo app's replay doubled).
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const calls = { count: 0 }

/** An `Int` whose filter counts each time a check runs it. */
const Counted = Schema.Int.check(
  Schema.makeFilter((n: number) => {
    calls.count++
    return n >= 0
  }),
)

/** A struct with a filter of its own, so a check that does not know it passes runs that filter on it whole. */
const Held = Schema.Struct({ none: Schema.Option(Counted), some: Schema.Option(Counted) }).check(
  Schema.makeFilter(() => {
    calls.count++
    return true
  }),
)

const S = Schema.Struct({
  n: Schema.Int,
  none: Schema.Option(Counted),
  some: Schema.Option(Counted),
  held: Held,
  nested: Schema.Struct({ a: Counted, b: Counted }),
  list: Schema.Array(Counted),
})
type S = typeof S.Type

const Input = Schema.Struct({})
const arms = {
  Bump: Transition.make({
    state: S,
    input: Input,
    apply: ({ state }) => [Transition.set(state.n, 7)],
  }),
  Again: Transition.make({
    state: S,
    input: Input,
    apply: ({ state }) => [Transition.set(state.n, 8)],
  }),
  Nothing: Transition.make({ state: S, input: Input, apply: () => [] }),
}
const machine = Machine.make({ state: S, transitions: arms })

const built = (): S => ({
  n: 0,
  none: Option.none(),
  some: Option.some(1),
  held: { none: Option.none(), some: Option.some(2) },
  nested: { a: 1, b: 2 },
  list: [1, 2, 3],
})

/** The filter calls `run` makes. */
const counted = (run: () => void): number => {
  calls.count = 0
  run()
  return calls.count
}

const stepped = (arm: keyof typeof arms, state: S): S => {
  const result = Transition.step(arms[arm], state, {})
  if (Result.isFailure(result)) throw new Error(result.failure.reason)
  return result.success.state
}

describe("row 291's State check on a state a step gave", () => {
  it('checks a start the caller built whole, and refuses one that fails', () => {
    expect(counted(() => stepped('Bump', built()))).toBeGreaterThanOrEqual(5)
    const bad = { ...built(), nested: { a: -1, b: 2 } }
    const refused = Transition.step(arms.Bump, bad, {})
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('State')
  })

  it.each(['Again', 'Bump', 'Nothing'] as const)(
    'runs no filter where %s steps from the state the previous step gave',
    arm => {
      const first = stepped('Bump', built())
      expect(counted(() => stepped(arm, first))).toBe(0)
    },
  )

  it('runs no filter over a run of Machine.update steps after the first', () => {
    let state = Machine.update(machine, built(), { _tag: 'Bump', input: {} })[0]
    const later = counted(() => {
      for (const arm of ['Again', 'Nothing', 'Bump', 'Again'] as const) {
        state = Machine.update(machine, state, { _tag: arm, input: {} })[0]
      }
    })
    expect(state.n).toBe(8)
    expect(later).toBe(0)
  })
})
