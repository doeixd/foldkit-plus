/**
 * Stress: columns whose type compares otherwise than the text the driver
 * reads, and the keys rows are joined on, held to evaluation of the rows the
 * driver reads back.
 *
 * - Postgres `uuid` and enum columns: a `uuid` compares case-blind and the
 *   driver reads it lowercase; an enum orders by its declaration, not by
 *   code point. `Sql.toWhere` cannot see the type, and such a column is
 *   outside its contract (`targets.md`); `Drizzle.toWhere` sees it (`uuid`,
 *   `pgEnum`) and reads the column as its text.
 * - The key a related row is joined on (`Relation.count`, `Relation.any`):
 *   child keys under SQLite's `NOCASE` and `RTRIM` and Postgres's ICU
 *   collations, beside parents whose keys differ only in case or a trailing
 *   space.
 */
import { bigint, pgEnum, pgTable, text as pgText, uuid } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Ord, Path, Str } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { dialects, open, shown, type Database } from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'

type Lowered = Result.Result<
  { readonly text: string; readonly params: ReadonlyArray<unknown> },
  { readonly message: string }
>

describe('a Postgres uuid or enum column', () => {
  const Labels = ['open', 'closed', 'Open'] as const
  const R = Schema.Struct({ id: Schema.Int, u: Schema.String, k: Schema.Literals(Labels) })
  const r = Path.forEnv({ row: R }).row
  const ids = [
    '0a0ee0bc-9c0b-4ef8-bb6d-6bb9bd380a11',
    'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    'f0000000-0000-4000-8000-000000000000',
  ]
  let db: Database
  let rows: ReadonlyArray<typeof R.Type>
  beforeAll(async () => {
    db = await open('postgres')
    // Declared so the enum's order is not code-point order: open < closed < Open.
    await db.exec(`CREATE TYPE "mood" AS ENUM ('open', 'closed', 'Open');
      CREATE TABLE "typed" ("id" bigint, "u" uuid, "k" "mood")`)
    for (const [index, id] of ids.entries()) {
      await db.exec(`INSERT INTO "typed" VALUES (${index}, '${id}', '${Labels[index]!}')`)
    }
    const read = await db.run(`SELECT * FROM "typed" ORDER BY "id"`)
    rows = Result.getOrThrow(read).map(row => ({
      id: Number(row['id']),
      u: String(row['u']),
      k: Labels.find(label => label === row['k'])!,
    }))
  }, 60_000)
  afterAll(() => db.close())

  const mood = pgEnum('mood', Labels)
  const table = pgTable('typed', { id: pgText('id'), u: uuid('u'), k: mood('k') })
  const upper = ids[1]!.toUpperCase()
  const cases: ReadonlyArray<
    readonly [string, Expr.Expr<{ readonly row: typeof R.Type }, boolean | null>]
  > = [
    ['uuid equals itself', Eq.equals(r.u, ids[1]!)],
    ['uuid equals its upper case', Eq.equals(r.u, upper)],
    ['uuid among its upper case', Eq.among(r.u, [upper])],
    ['uuid is its upper case', Eq.is(r.u, upper)],
    ['uuid before an upper-case uuid', Str.lt(r.u, 'B0EEBC99-0000-4000-8000-000000000000')],
    ['uuid equals text that is no uuid', Eq.equals(r.u, 'x')],
    ['uuid starts with', Str.startsWith(r.u, 'b0')],
    ['uuid length', Eq.equals(Str.len(r.u), 36)],
    ['enum equals', Eq.equals(r.k, 'closed')],
    ['enum among', Eq.among(r.k, ['open', 'Open'])],
    ['enum before closed', Str.lt(r.k, 'closed')],
    ['enum after Open', Str.gt(r.k, 'Open')],
    ['enum before text it does not hold', Str.lt(r.k, 'm')],
    ['enum match', Eq.equals(Expr.matchOrElse(r.k, { Open: 1 }, 0), 1)],
  ]

  it('keeps the rows evaluation keeps of the rows the driver reads', async () => {
    const found: Array<string> = []
    for (const [label, term] of cases) {
      for (const door of ['Sql.toWhere', 'Drizzle.toWhere'] as const) {
        const lowered: Lowered =
          door === 'Sql.toWhere'
            ? Result.map(Sql.toWhere(term, { dialect: 'postgres' }), each => ({
                text: each.text,
                params: each.params,
              }))
            : Result.map(Drizzle.toWhere(term, table, { dialect: 'postgres' }), each =>
                drizzleQuery('postgres', each),
              )
        if (Result.isFailure(lowered)) {
          found.push(`${door} ${label}: refused ${lowered.failure.message.slice(0, 80)}`)
          continue
        }
        const got = await db.run(
          `SELECT "id" FROM "typed" WHERE ${lowered.success.text} ORDER BY "id"`,
          lowered.success.params,
        )
        const want = rows
          .filter(row => Result.getOrNull(Expr.evalResult(term, { row })) === true)
          .map(row => row.id)
        const ids = Result.map(got, each => each.map(row => Number(row['id'])))
        if (!Result.isSuccess(ids) || shown(ids.success) !== shown(want)) {
          found.push(
            `${door} ${label}: evaluation keeps ${shown(want)}, SQL ${Result.isSuccess(ids) ? shown(ids.success) : `raises ${ids.failure.slice(0, 80)}`}`,
          )
        }
      }
    }
    expect(found).toEqual(sqlOutsideContract)
  })

  it('finds a Drizzle equality on a uuid through an index of its text', async () => {
    await db.exec(`CREATE INDEX "typed_u_text" ON "typed" (("u"::text)); SET enable_seqscan = off;`)
    try {
      for (const term of [Eq.equals(r.u, ids[1]!), Eq.among(r.u, [ids[1]!, upper])]) {
        const where = Result.getOrThrow(Drizzle.toWhere(term, table, { dialect: 'postgres' }))
        const query = drizzleQuery('postgres', where)
        const plan = await db.run(`EXPLAIN SELECT * FROM "typed" WHERE ${query.text}`, query.params)
        expect(
          Result.map(plan, rows => rows.map(row => Object.values(row).join('')).join(' | ')),
          Expr.show(term),
        ).toEqual(Result.succeed(expect.stringContaining('typed_u_text')))
      }
    } finally {
      await db.exec(`SET enable_seqscan = on; DROP INDEX "typed_u_text";`)
    }
  })
})

/**
 * `Sql.toWhere` on a column outside its contract (`docs/targets.md`, "What
 * does SQL assume of a column?"): it sees the Schema, not the table, and a
 * Postgres column it compares as text is `text` or `varchar`. On a `uuid` or
 * an enum it answers as the column compares, or the database raises; these
 * lines are that sentence, and change when its answer does. `Drizzle.toWhere`
 * sees the column's type and reads it as its text, agreeing with evaluation
 * (SS-K1 to SS-K3, #855).
 */
const sqlOutsideContract: ReadonlyArray<string> = [
  // A uuid compares case-blind, and the driver reads it lowercase.
  'Sql.toWhere uuid equals its upper case: evaluation keeps [], SQL [1]',
  'Sql.toWhere uuid among its upper case: evaluation keeps [], SQL [1]',
  'Sql.toWhere uuid is its upper case: evaluation keeps [], SQL [1]',
  // Text a uuid or an enum cannot hold, and a text function of a uuid, raise.
  'Sql.toWhere uuid equals text that is no uuid: evaluation keeps [], SQL raises error: invalid input syntax for type uuid: "x"',
  'Sql.toWhere uuid starts with: evaluation keeps [1], SQL raises error: function left(uuid, integer) does not exist',
  'Sql.toWhere uuid length: evaluation keeps [0,1,2], SQL raises error: function char_length(uuid) does not exist',
  // An enum orders by its declaration, not by code point.
  'Sql.toWhere enum before closed: evaluation keeps [2], SQL [0]',
  'Sql.toWhere enum after Open: evaluation keeps [0,1], SQL []',
  'Sql.toWhere enum before text it does not hold: evaluation keeps [1,2], SQL raises error: invalid input value for enum mood: "m"',
]

describe.each(dialects)('the key a related row is joined on, %s', dialect => {
  const Owner = Schema.Struct({ id: Schema.String })
  const Line = Schema.Struct({ id: Schema.String, owner: Schema.String, n: Schema.Int })
  const Lines = Relation.make('Line.owner', Line)
  const { row } = Path.forEnv({ row: Owner })
  // Parents whose keys differ only in case, a trailing space, or composition.
  const owners = ['a', 'A', 'a ', 'é', 'é', 'b']
  const lines = owners.flatMap((owner, index) => [
    { id: `l${index}x`, owner, n: index },
    { id: `l${index}y`, owner, n: -index },
  ])
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
    const child = dialect === 'postgres' ? 'text COLLATE "und-x-icu"' : 'TEXT COLLATE NOCASE'
    const parent = dialect === 'postgres' ? 'text COLLATE "unicode"' : 'TEXT COLLATE RTRIM'
    // No key constraint on the parent: under RTRIM, `a` and `a ` would be one key.
    await db.exec(`CREATE TABLE "owners" ("id" ${parent} NOT NULL)`)
    await db.exec(
      `CREATE TABLE "lines" ("id" text PRIMARY KEY, "owner" ${child} NOT NULL, "n" bigint)`,
    )
    const mark = (index: number) => (dialect === 'postgres' ? `$${index}` : '?')
    for (const owner of owners) {
      expect(
        Result.isSuccess(await db.run(`INSERT INTO "owners" VALUES (${mark(1)})`, [owner])),
      ).toBe(true)
    }
    for (const line of lines) {
      const stored = await db.run(
        `INSERT INTO "lines" VALUES (${mark(1)}, ${mark(2)}, ${mark(3)})`,
        [line.id, line.owner, line.n],
      )
      expect(Result.isSuccess(stored)).toBe(true)
    }
  }, 60_000)
  afterAll(() => db.close())

  const predicates: ReadonlyArray<
    readonly [string, Expr.Expr<{ readonly row: typeof Owner.Type }, boolean | null>]
  > = [
    ['two lines', Eq.equals(Relation.count(row, Lines), 2)],
    ['a line below zero', Relation.any(row, Lines, line => Ord.lt(line.n, 0))],
    ['every line at most 2', Relation.every(row, Lines, line => Ord.lte(line.n, 2))],
    [
      'sum is zero',
      Bool.not(
        Eq.equals(
          Relation.sum(row, Lines, line => line.n),
          0,
        ),
      ),
    ],
  ]

  it('counts and tests the lines whose key evaluation reads as the parent’s', async () => {
    const drizzleOwners =
      dialect === 'postgres'
        ? pgTable('owners', { id: pgText('id') })
        : sqliteTable('owners', { id: text('id') })
    const drizzleLines =
      dialect === 'postgres'
        ? pgTable('lines', {
            id: pgText('id'),
            owner: pgText('owner'),
            n: bigint('n', { mode: 'number' }),
          })
        : sqliteTable('lines', { id: text('id'), owner: text('owner'), n: integer('n') })
    const found: Array<string> = []
    for (const [label, predicate] of predicates) {
      for (const door of ['Sql.toWhere', 'Drizzle.toWhere'] as const) {
        const lowered: Lowered =
          door === 'Sql.toWhere'
            ? Result.map(
                Sql.toWhere(predicate, {
                  dialect,
                  table: 'owners',
                  relations: [[Lines, { table: 'lines', foreignKey: 'owner' }]],
                }),
                each => ({ text: each.text, params: each.params }),
              )
            : Result.map(
                Drizzle.toWhere(predicate, drizzleOwners, {
                  dialect,
                  relations: [[Lines, { table: drizzleLines, foreignKey: drizzleLines.owner }]],
                }),
                each => drizzleQuery(dialect, each),
              )
        if (Result.isFailure(lowered)) {
          found.push(`${door} ${label}: refused ${lowered.failure.message.slice(0, 80)}`)
          continue
        }
        const got = await db.run(
          `SELECT "id" FROM "owners" WHERE ${lowered.success.text} ORDER BY "id"`,
          lowered.success.params,
        )
        const want = owners
          .filter(id => {
            const held = Relation.withRows(
              { id },
              Lines,
              lines.filter(line => line.owner === id),
              { whole: true },
            )
            return Result.getOrNull(Expr.evalResult(predicate, { row: held })) === true
          })
          .sort()
        const kept = Result.map(got, each => each.map(row => String(row['id'])).sort())
        if (!Result.isSuccess(kept) || shown(kept.success) !== shown(want)) {
          found.push(
            `${door} ${label}: evaluation keeps ${shown(want)}, SQL ${Result.isSuccess(kept) ? shown(kept.success) : `raises ${kept.failure.slice(0, 80)}`}`,
          )
        }
      }
    }
    // A text key is compared under SQLite's BINARY and Postgres's deterministic default
    // collation, so NOCASE, RTRIM and two different ICU key columns join as evaluation does
    // (SS-J1, #855: Postgres raised between two collations).
    expect(found).toEqual([])
  })
})
