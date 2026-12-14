/**
 * `Sql.toCheck` and `Drizzle.toCheck` refuse a Schema with a check SQL cannot
 * state, naming each one, and `toCheckPartial` gives the weaker `CHECK` with
 * `omitted` listing them; a Schema whose every check SQL states gets its full
 * `CHECK`, which SQLite and PGlite hold every row to exactly as `Schema.is`
 * does (issue #779).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { doublePrecision, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text as sqText, real } from 'drizzle-orm/sqlite-core'
import type { SQL } from 'drizzle-orm'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Node, Path } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Sql from '@doeixd/metakit/sql'
import { divOp } from '../src/ops/divRem.js'

type Dialect = 'sqlite' | 'postgres'
const dialects: ReadonlyArray<Dialect> = ['sqlite', 'postgres']

/** A Drizzle `CHECK` expression as the text `Sql.toCheck` writes, its columns unqualified. */
const asText = (built: SQL, table: string): string =>
  `CHECK (${built
    .toQuery({
      escapeName: name => `"${name}"`,
      escapeParam: () => {
        throw new Error('a CHECK takes no parameter')
      },
      escapeString: value => `'${value.replaceAll("'", "''")}'`,
    })
    .sql.replaceAll(`"${table}".`, '')})`

const Pattern = Schema.Struct({ slug: Schema.String.check(Schema.isPattern(/^[a-z]+$/)) })

const refusedCases: ReadonlyArray<{
  readonly name: string
  readonly schema: Schema.Top
  readonly at: string
  readonly names: string
  readonly on: ReadonlyArray<Dialect>
}> = [
  {
    name: 'a text pattern',
    schema: Pattern,
    at: 'slug',
    names: 'effect/schema/isPattern',
    on: dialects,
  },
  {
    name: 'a text length',
    schema: Schema.Struct({ title: Schema.NonEmptyString }),
    at: 'title',
    names: 'effect/schema/isMinLength',
    on: dialects,
  },
  {
    name: 'a lone surrogate check',
    schema: Schema.Struct({ handle: Text.wellFormed }),
    at: 'handle',
    names: 'metakit/text/wellFormed',
    on: dialects,
  },
  {
    name: 'a literal holding a lone surrogate',
    schema: Schema.Struct({ mark: Schema.Literals(['a\ud800', 'b']) }),
    at: 'mark',
    names: 'lone surrogate',
    on: dialects,
  },
  {
    name: 'a check inside a union of structs',
    schema: Schema.Struct({
      shape: Schema.Union([
        Schema.TaggedStruct('Circle', { r: Schema.Number.check(Schema.isGreaterThan(0)) }),
        Schema.TaggedStruct('Square', { side: Schema.Number }),
      ]),
    }),
    at: 'shape',
    names: 'multi-branch union checks',
    on: dialects,
  },
  {
    name: 'a filter with no reading',
    schema: Schema.Struct({
      word: Schema.String.check(
        Schema.makeFilter(s => (s === 'forbidden' ? 'forbidden' : undefined), {
          expected: 'not forbidden',
        }),
      ),
    }),
    at: 'word',
    names: 'not forbidden',
    on: dialects,
  },
  {
    name: 'a text check on text that may hold a NUL',
    schema: Schema.Struct({ code: Schema.String.check(Schema.isStartingWith('a')) }),
    at: 'code',
    names: 'effect/schema/isStartingWith',
    on: ['sqlite'],
  },
]

describe('toCheck refuses a Schema with a check SQL cannot state, by name', () => {
  for (const { name, schema, at, names, on } of refusedCases) {
    for (const dialect of on) {
      it(`${name} on ${dialect}`, () => {
        const partial = Result.getOrThrow(Sql.toCheckPartial(schema, { dialect }))
        const left = partial.omitted.filter(
          each => Path.format(each.at) === at && each.describe.includes(names),
        )
        expect(left).toHaveLength(1)

        const refused = Sql.toCheck(schema, { dialect })
        if (Result.isSuccess(refused)) throw new Error(`stored ${refused.success}`)
        expect(refused.failure._tag).toBe('LowerUnsupportedError')
        expect(refused.failure.parts.map(part => [part.at, part.detail])).toEqual(
          partial.omitted.map(each => [
            [Path.format(each.at)],
            `${each.describe}: SQL does not state this check here, so a CHECK without it stores values the Schema refuses`,
          ]),
        )
        expect(refused.failure.message).toContain('toCheckPartial')
      })
    }
  }

  it('keeps a check a dialect states: a text check on Text.schema on SQLite, any text on Postgres', () => {
    const Code = Schema.Struct({ code: Schema.String.check(Schema.isStartingWith('a')) })
    const TextCode = Schema.Struct({ code: Text.schema.check(Schema.isStartingWith('a')) })
    expect(Result.isSuccess(Sql.toCheck(Code, { dialect: 'postgres' }))).toBe(true)
    expect(Result.isSuccess(Sql.toCheck(TextCode, { dialect: 'sqlite' }))).toBe(true)
  })

  it('Drizzle.toCheck refuses as Sql.toCheck does, and Drizzle.toCheckPartial gives the same clause and omitted', () => {
    const tables = {
      sqlite: sqliteTable('slugs', { slug: sqText('slug') }),
      postgres: pgTable('slugs', { slug: pgText('slug') }),
    }
    for (const dialect of dialects) {
      const refused = Drizzle.toCheck(Pattern, tables[dialect], { dialect })
      if (Result.isSuccess(refused)) throw new Error('Drizzle.toCheck stored a weaker CHECK')
      const sqlRefused = Sql.toCheck(Pattern, { dialect })
      if (Result.isSuccess(sqlRefused)) throw new Error('Sql.toCheck stored a weaker CHECK')
      expect(refused.failure.parts).toEqual(sqlRefused.failure.parts)

      const partial = Result.getOrThrow(
        Drizzle.toCheckPartial(Pattern, tables[dialect], { dialect }),
      )
      const sqlPartial = Result.getOrThrow(Sql.toCheckPartial(Pattern, { dialect }))
      expect(partial.omitted).toEqual(sqlPartial.omitted)
      expect(asText(partial.sql, 'slugs')).toBe(sqlPartial.sql)
    }
  })
})

describe('toCheck of a Schema whose every check SQL states', () => {
  const Account = Schema.Struct({
    balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    rate: Schema.Finite,
    ceiling: Schema.Number.check(Schema.isLessThan(10)),
    name: Text.schema,
    status: Schema.NullOr(Schema.Literals(['open', 'closed'])),
    count: Schema.NullOr(Schema.Int),
  })
  type Row = {
    readonly balance: number
    readonly rate: number
    readonly ceiling: number
    readonly name: string
    readonly status: string | null
    readonly count: number | null
  }
  const valid: Row = { balance: 5, rate: 1.5, ceiling: 9.5, name: 'ok', status: 'open', count: 3 }
  const variations: ReadonlyArray<readonly [keyof Row, ReadonlyArray<number | string | null>]> = [
    [
      'balance',
      [0, 5, -1, 2.5, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, Infinity, Number.NaN],
    ],
    ['rate', [1.5, -0, Infinity, -Infinity, Number.NaN, Number.MAX_VALUE]],
    ['ceiling', [9.5, 10, -Infinity, Number.NaN]],
    ['name', ['ok', 'a\u0000', '']],
    ['status', ['open', 'closed', 'other', null]],
    ['count', [3, null, 2.5, -7]],
  ]
  const columns = ['balance', 'rate', 'ceiling', 'name', 'status', 'count'] as const

  let pg: PGlite
  let seq = 0
  beforeAll(async () => {
    pg = await PGlite.create()
  }, 60_000)
  afterAll(async () => {
    await pg.close()
  })

  /** Whether a table holding `check` stores `row`. */
  const stores = async (dialect: Dialect, check: string, row: Row): Promise<boolean> => {
    const values = columns.map(column => row[column])
    const names = columns.map(column => `"${column}"`).join(', ')
    if (dialect === 'sqlite') {
      const db = new DatabaseSync(':memory:')
      try {
        db.exec(`CREATE TABLE "t" (${names}, ${check})`)
        db.prepare(`INSERT INTO "t" VALUES (${columns.map(() => '?').join(', ')})`).run(...values)
        return true
      } catch {
        return false
      } finally {
        db.close()
      }
    }
    const table = `account_${++seq}`
    const types = [
      'DOUBLE PRECISION',
      'DOUBLE PRECISION',
      'DOUBLE PRECISION',
      'TEXT',
      'TEXT',
      'DOUBLE PRECISION',
    ]
    await pg.exec(
      `CREATE TABLE "${table}" (${columns.map((column, i) => `"${column}" ${types[i]}`).join(', ')}, ${check})`,
    )
    return pg
      .query(
        `INSERT INTO "${table}" VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        values,
      )
      .then(
        () => true,
        () => false,
      )
  }

  for (const dialect of dialects) {
    it(`writes the whole CHECK on ${dialect}, the same through Drizzle, and leaves nothing out`, () => {
      const partial = Result.getOrThrow(Sql.toCheckPartial(Account, { dialect }))
      expect(partial.omitted).toEqual([])
      const check = Result.getOrThrow(Sql.toCheck(Account, { dialect }))
      expect(check).toBe(partial.sql)
      const table =
        dialect === 'sqlite'
          ? sqliteTable('account', {
              balance: real('balance'),
              rate: real('rate'),
              ceiling: real('ceiling'),
              name: sqText('name'),
              status: sqText('status'),
              count: real('count'),
            })
          : pgTable('account', {
              balance: doublePrecision('balance'),
              rate: doublePrecision('rate'),
              ceiling: doublePrecision('ceiling'),
              name: pgText('name'),
              status: pgText('status'),
              count: doublePrecision('count'),
            })
      expect(
        asText(Result.getOrThrow(Drizzle.toCheck(Account, table, { dialect })), 'account'),
      ).toBe(check)
    })

    it(`stores a row on ${dialect} exactly where Schema.is accepts it`, async () => {
      const check = Result.getOrThrow(Sql.toCheck(Account, { dialect }))
      const is = Schema.is(Account)
      for (const [column, samples] of variations) {
        for (const sample of samples) {
          // SQLite binds NaN as NULL, so it cannot hold one (the `toCheck` documentation says so).
          if (dialect === 'sqlite' && typeof sample === 'number' && Number.isNaN(sample)) continue
          const row = { ...valid, [column]: sample }
          expect([column, sample, await stores(dialect, check, row)]).toEqual([
            column,
            sample,
            is(row),
          ])
        }
      }
    })
  }
})

describe('num.div names what is wrong with its rounding mode', () => {
  const div = (mode: Node.Node) =>
    Sql.toValue(
      Expr.fromNode<unknown, number>(
        Node.Call({
          op: divOp,
          args: [Node.Lit({ value: 7 }), Node.Lit({ value: 2 }), mode, Node.Lit({ value: 'null' })],
        }),
      ),
    )
  const reason = (result: ReturnType<typeof div>): string =>
    Result.match(result, {
      onSuccess: text => `lowered ${text.text}`,
      onFailure: error => error.message,
    })

  it('a literal that is no rounding mode is named, apart from a mode that is not a literal', () => {
    expect(reason(div(Node.Lit({ value: 'trunc' })))).toContain(
      'num.div: "trunc" is not a rounding mode',
    )
    const unread = Node.Path({ segments: ['mode'], ast: Option.some(Schema.String.ast) })
    expect(reason(div(unread))).toContain('num.div: rounding mode is not a literal')
  })
})
