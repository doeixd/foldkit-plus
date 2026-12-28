/** A function witness names admitted parameters. Fn.runChecked takes their encoding. */
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Opt, Verdict } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { shapes } from './support/shapes.js'
import { under } from './support/witness.js'

it.each([true, false])(
  'Prove.fn replays the failed postcondition with Option.isSome = %s',
  async present => {
    expect.hasAssertions()
    for (const o of shapes.optionField.schemas) {
      const fn = Fn.make({ o }, ({ o }) => Opt.isSome(o)).ensures(({ result }) =>
        Eq.is(result, !present),
      )
      const proof = await Effect.runPromise(Prove.fn(fn, { timeoutMs: 20_000 }))
      if (!Verdict.isFalse(proof)) throw new Error(`expected False, got ${proof._tag}`)
      const params = under(Option.getOrThrow(proof.witness), 'params')
      if (!Schema.is(fn.paramsSchema)(params)) throw new Error('the function refuses its witness')
      expect(params.o).toSatisfy(present ? Option.isSome : Option.isNone)
      const replay = Fn.runChecked(fn, Schema.encodeSync(fn.paramsSchema)(params))
      expect(Result.isFailure(replay) && replay.failure.phase).toBe('ensures')
    }
  },
  30_000,
)
