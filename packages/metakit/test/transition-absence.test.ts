import { Expr, Path, Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const Child = Schema.Struct({ enabled: Schema.NullOr(Schema.Boolean), count: Schema.Int })
const Parent = Schema.Struct({ child: Schema.NullOr(Child) })
const bump = Transition.lift(
  Path.from(Parent).child,
  Transition.make({
    state: Child,
    input: Schema.Struct({}),
    when: ({ state }) => state.enabled,
    apply: ({ state }) => [
      Transition.set(
        state.count,
        Expr.opaque({ reads: [state.count] }, env => env.state.count + 1),
      ),
    ],
  }),
)

it('reads a lifted opaque write as null when its child is absent', () => {
  // A step short-circuits at the guard before this expression can be read.
  const read = (child: typeof Parent.Type.child) =>
    Expr.evaluate(bump.writes[0]!.value, { state: { child }, input: {}, supplied: {} })
  expect(read({ enabled: true, count: 3 })).toBe(4)
  expect(read(null)).toBeNull()
})

it('distinguishes a missing child from a present child whose guard answers null', () => {
  const step = (child: typeof Parent.Type.child) => Transition.step(bump, { child }, {})
  expect(Result.getFailure(step(null))).toMatchObject({
    value: { why: { _tag: 'Guard', answer: false } },
  })
  expect(Result.getFailure(step({ enabled: null, count: 3 }))).toMatchObject({
    value: { why: { _tag: 'Guard', answer: null } },
  })
  expect(Result.getOrThrow(step({ enabled: true, count: 3 })).state.child?.count).toBe(4)
})
