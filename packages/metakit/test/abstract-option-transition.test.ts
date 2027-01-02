import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Opt, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { refusedInvalid } from './support/refusedInvalid.js'
import { shapes } from './support/shapes.js'
import { under } from './support/witness.js'

it.each(shapes.optionField.schemas)(
  'checks guarded writes and replays both Option forms of optionField %#',
  o => {
    const State = Schema.Struct({
      o,
      n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    })
    const isSome = Option.isSome<Option.Option.Value<typeof o.Type>>
    const numeric = Schema.is(o)(Option.some(3))
    const some = numeric ? Option.some(3) : Option.some({ x: 3 })
    const states = [State.make({ o: Option.none<never>(), n: 0 }), State.make({ o: some, n: 0 })]
    for (const before of states) {
      const present = isSome(before.o)
      // Only one arm preserves the bound. A proof needs the guard's presence fact.
      const write = (validWhenPresent: boolean) =>
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
          apply: ({ state }) => [
            Transition.set(
              state.n,
              Expr.when(Opt.isSome(state.o), {
                then: validWhenPresent ? 1 : 2,
                else: validWhenPresent ? 2 : 1,
              }),
            ),
          ],
        })
      const keep = write(present)
      expect(Result.getOrThrow(Transition.step(keep, before, {})).state).toEqual({
        ...before,
        n: 1,
      })
      const kept = Abstract.checkTransition(State, keep)
      if (!Verdict.isTrue(kept)) throw new Error(`expected True, got ${kept._tag}`)
      expect(Option.getOrThrow(kept.evidence).vacuous).toBeUndefined()

      const reject = write(!present)
      expect(refusedInvalid(Transition.step(reject, before, {}))).toBe(true)
      const rejected = Abstract.checkTransition(State, reject)
      if (!Verdict.isFalse(rejected)) throw new Error(`expected False, got ${rejected._tag}`)
      const witness = under(Option.getOrThrow(rejected.witness), 'state')
      if (!Schema.is(State)(witness)) throw new Error('the Schema refused the witnessed state')
      expect(isSome(witness.o)).toBe(present)
      expect(refusedInvalid(Transition.step(reject, witness, {}))).toBe(true)
    }
  },
)

it('keeps a Schema gap ahead of a replayable invalid write', () => {
  const State = Schema.Struct({ n: Schema.Int.check(Schema.isLessThan(2)) }).check(
    Schema.makeFilter(({ n }) => n >= 0, { title: 'nonnegative' }),
  )
  const write = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  expect(refusedInvalid(Transition.step(write, { n: 0 }, {}))).toBe(true)
  const verdict = Abstract.checkTransition(State, write)
  if (!Verdict.isUnknown(verdict)) throw new Error(`expected Unknown, got ${verdict._tag}`)
  expect(Option.getOrThrow(verdict.obligation)).toMatchObject({
    kind: 'unsupported',
    detail: 'check "nonnegative" has no registered representation identity',
  })
})
