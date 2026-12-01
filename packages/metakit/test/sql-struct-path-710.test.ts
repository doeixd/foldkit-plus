/**
 * A struct-valued path in SQL (#710). A flattened table keeps a column for each
 * field of a struct and none for the struct, so only a field, or whether the
 * struct is null, can be read: anything else that reads the struct is refused by
 * name at translation time rather than failing in the database. Each shape on
 * Postgres (PGlite) and SQLite (`node:sqlite`), against `Expr.evalResult`.
 * `pnpm mutate packages/metakit/test/sql-struct-path-710.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Null, Path } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({
  id: Schema.Int,
  tag: Schema.Literals(['a', 'b']),
  child: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
  other: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
  outer: Schema.Struct({ inner: Schema.Struct({ n: Schema.Int }) }),
})
type Row = typeof Row.Type
const { row } = Path.forEnv({ row: Row })

const rows: ReadonlyArray<Row> = [
  { id: 1, tag: 'a', child: null, other: null, outer: { inner: { n: 1 } } },
  { id: 2, tag: 'a', child: { n: 1 }, other: { n: 1 }, outer: { inner: { n: 2 } } },
  { id: 3, tag: 'a', child: { n: 1 }, other: { n: 2 }, outer: { inner: { n: 3 } } },
  { id: 4, tag: 'a', child: { n: 3 }, other: null, outer: { inner: { n: 4 } } },
]

let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
  const ddl = `CREATE TABLE "t" ("id" INTEGER, "tag" TEXT, "child_n" INTEGER, "other_n" INTEGER, "outer_inner_n" INTEGER)`
  await pg.exec(ddl)
  lite.exec(ddl)
  for (const each of rows) {
    const cells = [
      each.id,
      each.tag,
      each.child?.n ?? null,
      each.other?.n ?? null,
      each.outer.inner.n,
    ]
    await pg.query(`INSERT INTO "t" VALUES ($1, $2, $3, $4, $5)`, cells)
    lite.prepare(`INSERT INTO "t" VALUES (?, ?, ?, ?, ?)`).run(...cells)
  }
}, 60_000)
afterAll(async () => {
  await pg.close()
  lite.close()
})

const dialects = ['postgres', 'sqlite'] as const

const idsWhere = async (
  dialect: Sql.SqlDialect,
  lowered: { readonly text: string; readonly params: ReadonlyArray<unknown> },
): Promise<ReadonlyArray<number>> => {
  const text = `SELECT "id" FROM "t" WHERE ${lowered.text} ORDER BY "id"`
  const found =
    dialect === 'postgres'
      ? (await pg.query<{ id: number }>(text, [...lowered.params])).rows
      : (lite.prepare(text).all(...(lowered.params as Array<never>)) as Array<{ id: number }>)
  return found.map(each => each.id)
}

const reasonOf = (lowered: Result.Result<unknown, { readonly reason: string }>): string =>
  Result.isFailure(lowered) ? lowered.failure.reason : ''

describe('a struct-valued path in SQL (#710)', () => {
  describe.each(dialects)('%s', dialect => {
    it.each([
      ['isNull of a struct', Null.isNull(row.child)],
      ['isNotNull of a struct', Null.isNotNull(row.child)],
      ['isNotNull of a nested struct', Null.isNotNull(row.outer.inner)],
      ['a field of a struct that may be null', Eq.is(row.child.n, 1)],
    ])('answers %s as evaluation does', async (_name, expr) => {
      const lowered = Result.getOrThrow(Sql.toWhere(expr, { dialect }))
      const expected = rows
        .filter(each => Result.getOrElse(Expr.evalResult(expr, { row: each }), () => null) === true)
        .map(each => each.id)
      expect(await idsWhere(dialect, lowered)).toEqual(expected)
    })

    it.each([
      ['the issue: equality of two structs', Eq.is(row.child, row.other)],
      ['Eq.isNot of two structs', Eq.isNot(row.child, row.other)],
      ['equality of a struct and a record literal', Eq.is(row.child, { n: 1 })],
      ['equality of nested structs', Eq.is(row.outer.inner, row.outer.inner)],
      ['a struct as a coalesce operand', Null.isNull(Null.coalesce(row.child, row.other))],
      [
        'a struct as an arm',
        Null.isNull(Expr.when(Eq.is(row.id, 1), { then: row.child, else: row.other })),
      ],
    ])('refuses %s by name', (_name, expr) => {
      const lowered = Sql.toWhere(expr, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      expect(reasonOf(lowered)).toMatch(/"row\.(child|outer\.inner|other)"/)
    })

    it.each([
      ['a struct selected', row.child],
      ['a nested struct selected', row.outer.inner],
      [
        'a struct as the answer of a conditional',
        Expr.when(Eq.is(row.id, 1), { then: row.child, else: row.other }),
      ],
      ['a struct as a match arm', Expr.matchOrElse(row.tag, { a: row.child }, row.other)],
    ])('refuses %s by naming the struct', (_name, expr) => {
      const lowered = Sql.toValue(expr, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      expect(reasonOf(lowered)).toMatch(/the struct "row\.(child|outer\.inner|other)"/)
    })
  })
})

describe('a struct of a related row (#710)', () => {
  const Owner = Schema.Struct({ id: Schema.String })
  const Part = Schema.Struct({
    owner: Schema.String,
    box: Schema.Struct({ w: Schema.Int }),
  })
  const Parts = Relation.make('Part.owner', Part)
  const { row: owner } = Path.forEnv({ row: Owner })
  const options = {
    table: 'owners',
    relations: [[Parts, { table: 'parts', foreignKey: 'owner' }]] as const,
  }
  it.each(dialects)('%s: a struct read in a body refuses, a field of it lowers', dialect => {
    const whole = Sql.toValue(
      Relation.count(owner, Parts, each =>
        Null.isNull(Expr.when(Eq.is(each.box.w, 1), { then: each.box, else: each.box })),
      ),
      { dialect, ...options },
    )
    expect(reasonOf(whole)).toMatch(/the struct "[^"]*box"/)
    const field = Sql.toValue(
      Relation.count(owner, Parts, each => Eq.is(each.box.w, 1)),
      { dialect, ...options },
    )
    expect(Result.isSuccess(field)).toBe(true)
  })
})
