// @vitest-environment node
/**
 * A number past ±(2^53−1) written in a term is refused by name where the term
 * is lowered to SQL: a database compares it exactly, evaluation as a double.
 * `pnpm mutate packages/metakit/test/phase1-gate.mutations.ts`.
 */
import { Eq, Num, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { row } = Path.forEnv({ row: Schema.Struct({ size: Schema.Finite, count: Schema.Int }) })
const past = Number.MAX_SAFE_INTEGER + 1

describe.each(['sqlite', 'postgres'] as const)('a number past the safe range, on %s', dialect => {
  it.each([
    ['equal to a number', Eq.equals(row.size, past)],
    ['equal to an integer', Eq.equals(row.count, -past)],
    ['an ordered comparison', Num.gt(row.size, past)],
  ])('is refused by name: %s', (_, term) => {
    const lowered = Sql.toWhere(term, { dialect })
    expect(Result.isFailure(lowered) ? String(lowered.failure) : 'lowered').toContain(
      'number literal past ±(2^53−1)',
    )
  })

  it('is written where it is the last safe one', () => {
    expect(
      Result.isSuccess(Sql.toWhere(Eq.equals(row.size, Number.MAX_SAFE_INTEGER), { dialect })),
    ).toBe(true)
  })
})
