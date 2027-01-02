/**
 * What a step promises of the state it leaves (`ensures`) is asked of a step
 * that went through, and a step that went through evaluated each value it
 * writes. So `n + 1`, once written, is an integer kept exactly, while `k + 1`
 * no write takes may be past what a number keeps, and refuse.
 */
import { Arr, Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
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

// A write is evaluated whole whatever the state, but what it writes to each row, or under a branch, is
// evaluated only where a row or the condition takes it. Each promise here holds wherever that inner value
// was evaluated, and is broken by the state beside it, where the step goes through and it was not.
const Rows = Arr.keyed(Schema.Struct({ id: Int, n: Int }), row => row.id)
const Listed = Schema.Struct({ k: Int, rows: Rows.check(Schema.isMaxLength(2)) })
type ListedConfig = Parameters<typeof Transition.make<typeof Listed, typeof Input>>[0]
const listed = (given: Required<Pick<ListedConfig, 'apply' | 'ensures'>>) =>
  Transition.make({ state: Listed, input: Input, ...given })
const eachRow: ListedConfig['apply'] = ({ state }) => [
  Transition.patchWhere(
    state.rows,
    () => true,
    row => ({ n: Num.add(row.n, 1) }),
  ),
]
const eachRowByK: ListedConfig['apply'] = ({ state }) => [
  Transition.patchWhere(
    state.rows,
    () => true,
    () => ({ n: Num.add(state.k, 1) }),
  ),
]
const rowAtK: ListedConfig['apply'] = ({ state, input }) => [
  Transition.patch(state.rows, input.by, () => ({ n: Num.add(state.k, 1) })),
]
const none = { k: most, rows: Keyed.make(Rows, []) }

/** That `transition` goes through on `state` and breaks its promise there, and is not proved. */
const notProved =
  <S extends { readonly k: number }>(
    held: Schema.Codec<S, unknown>,
    transition: Transition.Transition<S, typeof Input.Type, never>,
    state: NoInfer<S>,
  ) =>
  async () => {
    const input = { by: 1 }
    const next = Result.getOrThrow(Transition.step(transition, state, input)).state
    const promised = Option.getOrThrow(transition.ensures)
    expect(Expr.eval(promised, { state, input, supplied: {}, next })).toBe(false)
    const proof = await Effect.runPromise(Prove.transition(held, transition))
    expect(proof._tag).not.toBe('True')
  }

const unevaluated = {
  'rows are left, by a patch of every row': notProved(
    Listed,
    listed({ apply: eachRow, ensures: ({ next }) => Ord.gt(Arr.count(next.rows), 0) }),
    none,
  ),
  'a row is over the least, by a patch of every row': notProved(
    Listed,
    listed({
      apply: eachRow,
      ensures: ({ next }) => Arr.any(next.rows, row => Ord.gt(row.n, -most)),
    }),
    none,
  ),
  'k is under the most, by a patch of every row': notProved(
    Listed,
    listed({ apply: eachRowByK, ensures: ({ state }) => Ord.lt(state.k, most) }),
    none,
  ),
  'k is under the most, by a patch of the row at a key': notProved(
    Listed,
    listed({ apply: rowAtK, ensures: ({ state }) => Ord.lt(state.k, most) }),
    { k: most, rows: Keyed.make(Rows, [{ id: 0, n: 0 }]) },
  ),
  'n is under the most, by a sum one arm writes': notProved(
    State,
    step({
      apply: ({ state, input }) => [
        Transition.set(
          state.n,
          Expr.when(Ord.gt(input.by, 1), { then: Num.add(state.n, 1), else: 0 }),
        ),
      ],
      ensures: ({ state }) => Ord.lt(state.n, most),
    }),
    { n: most, m: null, k: 0 },
  ),
}

it.each(Object.entries(unevaluated))('not proved: %s', (_, claim) => claim())

it('proves what a sum written outright shows of the state before it', async () => {
  const under = step({ apply: grown, ensures: ({ state }) => Ord.lt(state.n, most) })
  expect((await Effect.runPromise(Prove.transition(State, under)))._tag).toBe('True')
})
