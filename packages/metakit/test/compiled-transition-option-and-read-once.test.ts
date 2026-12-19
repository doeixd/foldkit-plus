/**
 * The compiled reader against the reference where the cross-reader review of
 * 2026-12-18 found them apart: an Effect `Option` in a compiled step's state,
 * which `Compile.Held` admits; a caller's value read more than once by an
 * expression reader; and a refusal whose reason differs where both refuse.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const AnyEnv = Schema.Struct({ a: Schema.Any, b: Schema.Any })
const Any = Path.from(AnyEnv)

/** The reason each reader refuses with, or `answered`. */
const reasons = (goal: Expr.Expr<typeof AnyEnv.Type, unknown>, env: typeof AnyEnv.Type) => {
  const evaluated = Expr.evalResult(goal, env)
  const compiled = Compile.expr(goal)(env)
  return {
    evaluated: Result.isFailure(evaluated) ? evaluated.failure.reason : 'answered',
    compiled: compiled.ok ? 'answered' : compiled.refusal.reason,
  }
}

describe('where both refuse, the compiled reader gives the reference reason', () => {
  it.each([
    ['Ord.lt(a, 2)', Ord.lt(Any.a, 2)],
    ['Num.add(a, 1)', Num.add(Any.a, 1)],
  ])('%s at an Any place holding Some(NaN): non-finite from both', (_, goal) => {
    expect(reasons(goal, { a: Option.some(NaN), b: 0 })).toEqual({
      evaluated: 'non-finite',
      compiled: 'non-finite',
    })
  })
})
