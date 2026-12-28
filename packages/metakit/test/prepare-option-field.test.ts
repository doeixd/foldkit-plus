import { Expr, Opt, Path } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { optionFields } from './support/optionFields.js'

it.each(optionFields)(
  'fresh, prepared and residual reads open both stored Options (shape %#)',
  async ({ o, some }) => {
    const State = Schema.Struct({ o })
    const field = Path.from(State).o
    const present = Opt.isSome(field)
    const prepared = await Effect.runPromise(Interpreter.prepare(field))
    const predicate = await Effect.runPromise(Interpreter.prepare(present))
    for (const { state, value } of [
      { state: State.make({ o: Option.none<never>() }), value: null },
      { state: State.make({ o: some }), value: Option.getOrThrow<number | { x: number }>(some) },
    ]) {
      const enabled = value !== null
      expect(Expr.evalResult(field, state)).toEqual(Result.succeed(value))
      expect(prepared.evaluateSync(state)).toEqual(value)
      expect(Expr.evalResult(present, state)).toEqual(Result.succeed(enabled))
      expect(predicate.evaluateSync(state)).toBe(enabled)
      expect(Expr.evalResult(Expr.residualize(field, state), state)).toEqual(Result.succeed(value))
      expect(Expr.evalResult(Expr.residualize(present, state), state)).toEqual(
        Result.succeed(enabled),
      )
    }
  },
)
