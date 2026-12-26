/**
 * A rule the prover may assume (a guard, a rule of the state, a value a step
 * evaluated) only narrows the search for a counterexample. So one the solver
 * cannot read costs no answer that does not need it: a proof stands without
 * it, and a counterexample is replayed under it. Where an answer does need it,
 * the verdict says which rule was not read.
 */
import { Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const State = Schema.Struct({
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
  free: Schema.Number,
  above: Schema.Number.check(Schema.isGreaterThan(0)),
})
const Input = Schema.Struct({ x: Schema.Number, by: Schema.Finite })

type Config = Parameters<typeof Transition.make<typeof State, typeof Input>>[0]
type When = NonNullable<Config['when']>
type Apply = Config['apply']

const told = (verdict: Prove.Proof): string => {
  if (verdict._tag !== 'Unknown') return verdict._tag
  return Option.match(verdict.obligation, {
    onNone: () => 'Unknown',
    onSome: ({ kind }) => `Unknown, ${kind}`,
  })
}

const ask = async (when: When, apply: Apply): Promise<string> => {
  const step = Transition.make({ state: State, input: Input, when, apply })
  return told(await Effect.runPromise(Prove.transition(State, step, { timeoutMs: 10_000 })))
}

describe('a guard over arithmetic the solver does not read', () => {
  const under =
    (most: number): When =>
    ({ state }) =>
      Ord.lt(Num.add(state.n, 0.5), most)
  it('costs no proof that does not need it', async () => {
    expect(await ask(under(10), ({ state }) => [Transition.set(state.n, 1)])).toBe('True')
  })
  it('costs no counterexample that keeps it', async () => {
    expect(await ask(under(11), ({ state }) => [Transition.add(state.n, 1)])).toBe('False')
  })
  it('is what a counterexample it turns down is declined for', async () => {
    const declined = await ask(under(10), ({ state }) => [Transition.add(state.n, 1)])
    expect(declined).toBe('Unknown, unsupported')
  })
  it('refutes nothing with a counterexample that breaks it', async () => {
    const N = Schema.Struct({ n: Schema.Int })
    const { n } = Path.from(Schema.Struct({ row: N })).row
    const under3 = Prove.policy({ row: N }, Ord.lt(n, 3), {
      hypotheses: [Ord.lt(Num.add(n, 0.5), 3)],
    })
    expect(told(await Effect.runPromise(under3))).toBe('Unknown, unsupported')
  })
})

describe('a guard the solver holds as unknown', () => {
  const says =
    (answer: boolean): When =>
    ({ state }) =>
      Expr.opaque({ name: 'outside', reads: [state.n] }, () => answer)
  it('costs no proof that does not need it', async () => {
    expect(await ask(says(true), ({ state }) => [Transition.set(state.n, 1)])).toBe('True')
  })
  it('costs no counterexample that keeps it', async () => {
    expect(await ask(says(true), ({ state }) => [Transition.add(state.n, 1)])).toBe('False')
  })
  it('is what a counterexample it turns down is declined for', async () => {
    const declined = await ask(says(false), ({ state }) => [Transition.add(state.n, 1)])
    expect(declined).toBe('Unknown, opaque')
  })
})

describe('a guard over a number that may be NaN', () => {
  const when: When = ({ input }) => Ord.gt(input.x, 0)
  it('costs no proof that does not need it', async () => {
    expect(await ask(when, ({ state }) => [Transition.set(state.n, 1)])).toBe('True')
  })
  it('costs no counterexample that keeps it', async () => {
    expect(await ask(when, ({ state }) => [Transition.add(state.n, 1)])).toBe('False')
  })
  it('proves nothing by itself', async () => {
    const doubled: When = ({ input }) => Ord.gt(Num.mul(input.x, 2), 2)
    const positive = await ask(doubled, ({ state, input }) => [
      Transition.set(state.above, input.x),
    ])
    expect(positive).toBe('Unknown, refused')
  })
  it('proves nothing where only the guard reads the number', async () => {
    const none: When = ({ input }) => Ord.lt(Num.abs(input.x), 0)
    expect(await ask(none, ({ state }) => [Transition.add(state.n, 1)])).toBe('Unknown, refused')
  })
})

it('a value written to a number that may be NaN costs no proof (the sweeps lost six)', async () => {
  const always: When = ({ state }) => Ord.gte(state.n, 0)
  expect(
    await ask(always, ({ state, input }) => [
      Transition.set(state.free, Num.add(state.free, input.by)),
    ]),
  ).toBe('True')
})

describe('a value written that no reader shows is finite', () => {
  const Sized = Schema.Struct({ n: State.fields.n, size: Schema.Finite })
  const sizing = async (n: number): Promise<string> => {
    const step = Transition.make({
      state: Sized,
      input: Schema.Struct({ size: Schema.Number }),
      apply: ({ state, input }) => [
        Transition.set(state.size, input.size),
        Transition.set(state.n, n),
      ],
    })
    return told(await Effect.runPromise(Prove.transition(Sized, step, { timeoutMs: 10_000 })))
  }
  it('leaves the step undecided where the rest of it holds', async () => {
    expect(await sizing(1)).toMatch(/^Unknown/)
  })
  it('costs no refutation of another field', async () => {
    expect(await sizing(11)).toBe('False')
  })
})
