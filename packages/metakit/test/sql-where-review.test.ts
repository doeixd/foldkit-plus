/**
 * The reader review of `Sql.toWhere`, `Sql.toValue` and `Sql.lowerNode`
 * (docs/design/metakit/probes/reader-review-sql-where-2026-12-14.md).
 * `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import type { Expr } from '@doeixd/metakit'
import { Num, Ord, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { bound } from '../src/sqlRender.js'
import { Sql as Rope } from '../src/sqlRope.js'

it('binds each text in a list before handing it to a driver', () => {
  const texts = ['a\uD800', '😀', '\uDC00b']
  const expected = ['a\uFFFD', '😀', '\uFFFDb']
  expect(bound(texts, 'postgres')).toEqual(expected)
  expect(bound(texts, 'sqlite')).toEqual(JSON.stringify(expected))
})

it('a renderer can traverse a flat list wider than a function argument list', () => {
  const item = Sql.SqlPiece.Text({ text: 'x' })
  const comma = Sql.SqlPiece.Text({ text: ',' })
  const parts = Array.from({ length: 131_071 }, (_, index) => (index % 2 === 0 ? item : comma))
  const printed = Sql.pieces(Rope.of(parts))
  expect(printed.length).toBe(parts.length)
  expect(printed.every((part, index) => part === parts[index])).toBe(true)
})

const Row = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
const column = Path.forEnv({ row: Row }).row.n
const DEPTH = 100
type Sum = Expr.Expr<{ readonly row: typeof Row.Type }, number | null>

/** `column + 1 + 1 …`, what is asked of the column's Schema counted: a lowering that revisits a child asks it again. */
const chain = (depth: number): { readonly term: Sum; readonly reads: () => number } => {
  let reads = 0
  // A path holds its Schema's AST as it was given, so a proxy of one sees each read of it.
  const ast = new Proxy(Option.getOrThrow(Path.astOf(column)), {
    get: (held, name, self) => {
      if (name === '_tag') reads++
      return Reflect.get(held, name, self)
    },
  })
  let term: Sum = Path.make(Path.segmentsOf(column), Option.some(ast))
  for (let i = 0; i < depth; i++) term = Num.add(term, 1)
  return { term, reads: () => reads }
}

describe('M1: lowering a nested sum is linear in its size', () => {
  it.each(['sqlite', 'postgres'] as const)(
    'reads the column a bounded number of times on %s',
    dialect => {
      // 120 deep: a sum nests about five parentheses a level, and SQLite's limit is 750 (#865).
      for (const depth of [10, 120]) {
        const value = chain(depth)
        expect(Result.isSuccess(Sql.toValue(value.term, { dialect }))).toBe(true)
        expect(value.reads()).toBeLessThan(depth * 4)
        const where = chain(depth)
        expect(Result.isSuccess(Sql.toWhere(Ord.gt(where.term, 0), { dialect }))).toBe(true)
        expect(where.reads()).toBeLessThan(depth * 4)
      }
    },
  )

  it('answers a nested sum as evaluation does, on SQLite and Postgres', async () => {
    // A lowering that doubles per level would never return at 200: fail on a short one first.
    const short = chain(10)
    Sql.toValue(short.term)
    expect(short.reads()).toBeLessThan(40)
    const { term } = chain(DEPTH)
    // SQLite refuses an expression nested past 1000 levels, so the answer is read at DEPTH, not 200.
    const sqlite = Result.getOrThrow(Sql.toValue(term, { dialect: 'sqlite' }))
    const lite = new DatabaseSync(':memory:')
    lite.exec('CREATE TABLE "t" ("n" INTEGER); INSERT INTO "t" VALUES (5)')
    expect(
      lite.prepare(`SELECT ${sqlite.text} AS "v" FROM "t"`).get(...(sqlite.params as Array<never>)),
    ).toMatchObject({ v: 5 + DEPTH })
    lite.close()

    const postgres = Result.getOrThrow(Sql.toValue(term, { dialect: 'postgres' }))
    const pg = await PGlite.create()
    await pg.exec('CREATE TABLE "t" ("n" BIGINT); INSERT INTO "t" VALUES (5)')
    const { rows } = await pg.query<{ v: unknown }>(`SELECT ${postgres.text} AS "v" FROM "t"`, [
      ...postgres.params,
    ])
    expect(Number(rows[0]!.v)).toBe(5 + DEPTH)
    await pg.close()
  }, 60_000)
})
