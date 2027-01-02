/**
 * L1 of the reader review of `Sql.toWhere` (2026-12-14): a statement binding
 * more values than the dialect takes is refused by name, where SQLite raised
 * "too many SQL variables" and Postgres's protocol cannot count them.
 * `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const { row } = Path.forEnv({
  row: Schema.Struct({ n: Schema.NullOr(Schema.Int), s: Schema.String }),
})

/** Binds a label and an answer for each arm, and one answer more. */
const matching = (arms: number) =>
  Expr.matchOrElse(
    row.s,
    Object.fromEntries(Array.from({ length: arms }, (_, i) => [`s${i}`, true])),
    false,
  )

describe('values past the dialect bound are refused by name', () => {
  it.each([
    ['sqlite', 32_766, 16_382],
    ['postgres', 65_535, 32_767],
  ] as const)(
    'on %s, %d bound values lower and more are refused',
    (dialect, limit, arms) => {
      const within = Result.getOrThrow(Sql.toWhere(matching(arms), { dialect }))
      expect(limit - within.params.length).toBeLessThan(2)
      const past = Sql.toWhere(matching(arms + 1), { dialect })
      expect(Result.isFailure(past) ? past.failure.message : '').toContain(`${limit} parameters`)
    },
    30_000,
  )

  it('SQLite answers a list longer than the statement could bind one by one', () => {
    const { text, params } = Result.getOrThrow(
      Sql.toWhere(
        Eq.oneOf(
          row.n,
          Array.from({ length: 40_000 }, (_, i) => i),
        ),
        { dialect: 'sqlite' },
      ),
    )
    const lite = new DatabaseSync(':memory:')
    lite.exec('CREATE TABLE "t" ("n" INTEGER); INSERT INTO "t" VALUES (7), (39999), (40000)')
    expect(lite.prepare(`SELECT "n" FROM "t" WHERE ${text}`).all(...params.map(String))).toEqual([
      { n: 7 },
      { n: 39_999 },
    ])
    lite.close()
  })
})
