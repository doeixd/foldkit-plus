/**
 * L1 of the reader review of `Sql.toWhere` (2026-12-14): a statement binding
 * more values than the dialect takes is refused by name, where SQLite raised
 * "too many SQL variables" and Postgres's protocol cannot count them.
 * `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const { row } = Path.forEnv({ row: Schema.Struct({ n: Schema.NullOr(Schema.Int) }) })
const candidates = (count: number) => Array.from({ length: count }, (_, i) => i)

describe('candidates past the dialect bound are refused by name', () => {
  it.each([
    ['sqlite', 32_766],
    ['postgres', 65_535],
  ] as const)('on %s, %d bound values lower and one more is refused', (dialect, limit) => {
    const within = Sql.toWhere(Eq.oneOf(row.n, candidates(limit)), { dialect })
    expect(Result.isSuccess(within)).toBe(true)
    const past = Sql.toWhere(Eq.oneOf(row.n, candidates(limit + 1)), { dialect })
    expect(Result.isFailure(past) ? past.failure.message : '').toContain(`${limit} parameters`)
  })

  it('SQLite answers the largest statement it admits', () => {
    const fragment = Result.getOrThrow(
      Sql.toWhere(Eq.oneOf(row.n, candidates(32_766)), { dialect: 'sqlite' }),
    )
    const lite = new DatabaseSync(':memory:')
    lite.exec('CREATE TABLE "t" ("n" INTEGER); INSERT INTO "t" VALUES (7)')
    expect(
      lite
        .prepare(`SELECT COUNT(*) AS c FROM "t" WHERE ${fragment.text}`)
        .get(...(fragment.params as Array<never>)),
    ).toMatchObject({ c: 1 })
    lite.close()
  })
})
