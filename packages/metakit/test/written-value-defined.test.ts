/**
 * What a step promises of the state it leaves (`ensures`) is asked of a step
 * that went through, and a step that went through evaluated each value it
 * writes. So `n + 1`, once written, is an integer kept exactly, while `k + 1`
 * no write takes may be past what a number keeps, and refuse.
 */
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const { Int } = Schema
const State = Schema.Struct({ n: Int, m: Schema.NullOr(Int), k: Int })
const Input = Schema.Struct({ by: Int })
const most = Number.MAX_SAFE_INTEGER

type Config = Parameters<typeof Transition.make<typeof State, typeof Input>>[0]
type Definition = Required<Pick<Config, 'apply' | 'ensures'>> & Pick<Config, 'when'>
const step = (given: Definition) => Transition.make({ state: State, input: Input, ...given })
const grown: Definition['apply'] = ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))]
const grownBy: Definition['apply'] = ({ state, input }) => [
  Transition.set(state.n, Num.add(state.n, input.by)),
]

const steps = {
  'n + 1 is more': ['True', step({ apply: grown, ensures: _ => Ord.gt(_.next.n, _.state.n) })],
  'n + 1 is less': ['False', step({ apply: grown, ensures: _ => Ord.lt(_.next.n, _.state.n) })],
  'n + by is more': ['False', step({ apply: grownBy, ensures: _ => Ord.gt(_.next.n, _.state.n) })],
  'n + by is more, by over 0': [
    'True',
    step({
      when: ({ input }) => Ord.gt(input.by, 0),
      apply: grownBy,
      ensures: _ => Ord.gt(_.next.n, _.state.n),
    }),
  ],
  'a sum no write takes is more': [
    'False',
    step({ apply: grown, ensures: _ => Ord.gt(Num.add(_.state.k, 1), _.state.k) }),
  ],
  'a sum over null is more': [
    'False',
    step({
      apply: ({ state }) => [Transition.set(state.m, Num.add(state.m, 1))],
      ensures: _ => Ord.gt(_.next.m, _.state.m),
    }),
  ],
  'a sum one arm writes is no less': [
    'True',
    step({
      apply: ({ state, input }) => [
        Transition.set(
          state.n,
          Expr.when(Ord.gt(input.by, 0), { then: Num.add(state.n, input.by), else: state.n }),
        ),
      ],
      ensures: _ => Ord.gte(_.next.n, _.state.n),
    }),
  ],
} as const

it.each(Object.entries(steps))('%s', async (_, [verdict, transition]) => {
  const proof = await Effect.runPromise(Prove.transition(State, transition))
  expect(proof._tag).toBe(verdict)
  if (verdict === 'False') return
  const promised = Option.getOrThrow(transition.ensures)
  let kept = 0
  // A step that is proved keeps its promise wherever it goes through, at the edges too.
  for (const n of [-most, -1, 0, most - 1, most])
    for (const by of [-1, 0, 1, most]) {
      const state = { n, m: null, k: 0 }
      const input = { by }
      const ran = Transition.step(transition, state, input)
      if (Result.isFailure(ran)) continue
      kept++
      const env = { state, input, supplied: {}, next: ran.success.state }
      expect(Expr.eval(promised, env), `${n}, ${by}`).toBe(true)
    }
  expect(kept).toBeGreaterThan(5)
})
