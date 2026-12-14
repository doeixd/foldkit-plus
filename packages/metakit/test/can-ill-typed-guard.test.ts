import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Transition, Verdict } from '../src/index.js'

const State = Schema.Struct({ n: Schema.Int })

// The subject is a guard whose value is not a boolean, which the types rule
// out, so the guard is built through a cast here and nowhere else.
const NotBoolean = Transition.make({
  state: State,
  input: Schema.Struct({}),
  when: ({ state }) => Num.add(state.n, 0) as never,
  apply: () => [],
})

it('Transition.can refuses a guard that is not a boolean as the step does', () => {
  const stepped = Transition.step(NotBoolean, { n: 5 }, {})
  if (!Result.isFailure(stepped)) throw new Error('the step should refuse')
  const refusal = Transition.Why.$match(stepped.failure.why, {
    Input: () => undefined,
    Supplied: () => undefined,
    UnknownMessage: () => undefined,
    Guard: () => undefined,
    GuardRefused: ({ refusal }) => refusal,
    Evaluation: () => undefined,
    Unwritable: () => undefined,
    Invalid: () => undefined,
    Unreadable: () => undefined,
    Unavailable: () => undefined,
    Unobservable: () => undefined,
    PlatformChanged: () => undefined,
  })
  expect(refusal).toBeDefined()

  const verdict = Transition.can(NotBoolean, { state: { n: 5 }, input: {} })
  expect(Verdict.isFalse(verdict)).toBe(true)
  Verdict.match(verdict, {
    True: () => expect.unreachable(),
    Unknown: () => expect.unreachable(),
    False: ({ witness }) => expect(witness).toEqual(Option.some(refusal)),
  })
})

const Items = Schema.Struct({ q: Schema.Int })
const Env = { xs: Schema.Array(Items), ys: Schema.Array(Items) }

it('Expr.judge does not take a read of one fold and a read of another as the same term', () => {
  const crossed = Expr.in(Env, ({ xs, ys }) =>
    Arr.every(xs, x => Arr.every(ys, y => Eq.is(x.q, y.q))),
  )
  expect(Verdict.isUnknown(Expr.judge(crossed, {}))).toBe(true)
})
