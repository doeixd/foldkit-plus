import { Eq, Expr, Num, Path, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

// Unlike Schema.Int, integer literals can admit a value past the safe range.
// Multiplication by zero makes both products safe, isolating the operand checks.
const safe = Number.MAX_SAFE_INTEGER
const past = safe + 1
const Row = Schema.Struct({ n: Schema.Literals([safe, past]) })
const { n } = Path.forSchema(Row)

it.each([
  ['left', Num.mul(n, 0)],
  ['right', Num.mul(0, n)],
] as const)(
  'refutes the zero product on the unsafe %s operand',
  async (_, product) => {
    const goal = Eq.is(product, 0)
    expect(Result.getOrThrow(Expr.evalResult(goal, { n: safe }))).toBe(true)
    const proof = await Effect.runPromise(Prove.invariant(Row, goal))
    if (!Verdict.isFalse(proof)) throw Error('expected a replayable counterexample')
    const witness = Option.getOrThrow(proof.witness)
    expect(witness).toEqual({ n: past })
    if (!Schema.is(Row)(witness)) throw Error('invalid counterexample')
    expect(Expr.evalResult(goal, witness)).toMatchObject({ failure: { reason: 'unsafe-integer' } })
  },
  30_000,
)
