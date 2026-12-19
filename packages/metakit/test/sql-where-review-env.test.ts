/**
 * M2 of the reader review of `Sql.toWhere` (2026-12-14): a symbol in `env` is
 * refused by both doors, as `toValue` always did, where `toWhere` threw.
 * `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const e = Path.forEnv({
  row: Schema.Struct({ n: Schema.NullOr(Schema.Int) }),
  p: Schema.NullOr(Schema.Int),
})
const where = (p: unknown, dialect: Sql.SqlDialect = 'postgres') =>
  Sql.toWhere(Eq.is(e.row.n, e.p), { dialect, env: { p } })

describe('a symbol in env is refused by both doors, naming the parameter', () => {
  it.each(['sqlite', 'postgres'] as const)('on %s', dialect => {
    const refusals = [
      where(Symbol('x'), dialect),
      Sql.toValue(e.p, { dialect, env: { p: Symbol('x') } }),
    ]
    for (const refused of refusals) {
      expect(Result.isFailure(refused)).toBe(true)
      expect(Result.isFailure(refused) ? refused.failure.message : '').toContain('"p"')
    }
  })

  it('refuses a symbol held inside a list or an object too', () => {
    for (const held of [[1, Symbol('x')], { a: Symbol('x') }]) {
      const refused = where(held)
      expect(Result.isFailure(refused) ? refused.failure.message : '').toContain('holds a symbol')
    }
  })

  it('keeps a plain value', () => {
    expect(Result.isSuccess(where(7))).toBe(true)
  })
})
