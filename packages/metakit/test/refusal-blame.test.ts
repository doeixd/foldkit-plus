/**
 * Whether an `Evaluation` refusal counts against what a prover claims (#898's
 * candidate, W12 item 79 F). The two provers answer it differently, each as
 * its own claim says: `Prove.migration` claims a migration never refuses an
 * admitted value, so a refusal is a counterexample; `Prove.transition` claims
 * a step that runs keeps the Schema, so a step that refuses has no next state
 * and is none. Item 75 (d)'s refusal table gives each reason its blame; this
 * test holds both readers to their claims until they read it.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Transition, Verdict } from '@doeixd/metakit'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'

const N = Schema.Struct({ n: Schema.Int })
const big = { n: 2 ** 40 }

describe('an Evaluation refusal against a prover`s claim', () => {
  it('is a counterexample to a migration, which claims never to refuse', async () => {
    const square = Migration.make({
      from: N,
      to: N,
      transform: ({ from }) => Migration.carry(from, N, { n: Num.mul(from.n, from.n) }),
    })
    const ran = Migration.run(square, big)
    expect(Result.isFailure(ran) && ran.failure.why._tag).toBe('Evaluation')
    const verdict = await Effect.runPromise(Prove.migration(square))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict) && Option.isSome(verdict.witness)) {
      const from = { n: verdict.witness.value['from.n'] as number }
      expect(Result.isFailure(Migration.run(square, from))).toBe(true)
    }
  })

  it('is no counterexample to a transition, which claims only that a step that runs keeps the Schema', async () => {
    const square = Transition.make({
      state: N,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.mul(state.n, state.n))],
    })
    const stepped = Transition.step(square, big, {})
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Evaluation')
    expect(Verdict.isTrue(await Effect.runPromise(Prove.transition(N, square)))).toBe(true)
  })
})
