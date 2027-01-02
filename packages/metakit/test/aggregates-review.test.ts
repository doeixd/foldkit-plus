import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Num } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { Decimal, Money } from '@doeixd/metakit/domain'

const Entry = Schema.Struct({
  id: Schema.String,
  amount: Schema.NullOr(Schema.Int),
  settled: Schema.NullOr(Schema.Boolean),
})
type Entry = typeof Entry.Type

const aggregates = {
  sum: Rows.sum(Entry, $ => $.amount),
  count: Rows.count(Entry),
  countSettled: Rows.count(Entry, $ => $.settled),
  min: Rows.min(Entry, $ => $.amount),
  max: Rows.max(Entry, $ => $.amount),
  every: Rows.every(Entry, $ => $.settled),
  any: Rows.any(Entry, $ => Eq.is($.settled, false)),
} as const
type Name = keyof typeof aggregates
const names: ReadonlyArray<Name> = ['sum', 'count', 'countSettled', 'min', 'max', 'every', 'any']

/** The in-memory value as SQL spells it: `null` for no extremum, `0`/`1` never (booleans stay). */
const inMemory = (rows: ReadonlyArray<Entry>): Record<Name, unknown> => ({
  sum: Rows.evaluate(aggregates.sum, rows),
  count: Rows.evaluate(aggregates.count, rows),
  countSettled: Rows.evaluate(aggregates.countSettled, rows),
  min: Option.getOrNull(Rows.evaluate(aggregates.min, rows)),
  max: Option.getOrNull(Rows.evaluate(aggregates.max, rows)),
  every: Rows.evaluate(aggregates.every, rows),
  any: Rows.evaluate(aggregates.any, rows),
})

const selectList = (dialect: 'postgres' | 'sqlite') => {
  const params: Array<unknown> = []
  const columns = names.map(name => {
    const fragment = Result.getOrThrow(
      RowsSql.toSql(aggregates[name], {
        dialect,
        sqliteSum: { maxRows: 4, maxAbsContribution: 4_000_000_000 },
      }),
    ).value
    // Each fragment numbers its own parameters from 1; renumber them in order.
    const text =
      dialect === 'postgres'
        ? fragment.text.replace(/\$(\d+)/g, (_, n: string) => `$${Number(n) + params.length}`)
        : fragment.text
    params.push(...fragment.params)
    return `${text} AS "${name}"`
  })
  return { text: columns.join(', '), params }
}

const sets: ReadonlyArray<readonly [string, ReadonlyArray<Entry>]> = [
  ['no rows', []],
  ['only nulls', [{ id: 'a', amount: null, settled: null }]],
  [
    'nulls among values',
    [
      { id: 'a', amount: 5, settled: true },
      { id: 'b', amount: null, settled: null },
      { id: 'c', amount: -7, settled: true },
      { id: 'd', amount: 40, settled: false },
    ],
  ],
  [
    'every settled, one unknown',
    [
      { id: 'a', amount: 1, settled: true },
      { id: 'b', amount: 2, settled: null },
    ],
  ],
  [
    'every settled',
    [
      { id: 'a', amount: 3_000_000_000, settled: true },
      { id: 'b', amount: 4_000_000_000, settled: true },
    ],
  ],
]

/** SQLite has no boolean: bind it as `0`/`1`. */
const toSqlite = (param: unknown): number | string | null => {
  if (typeof param === 'boolean') return Number(param)
  if (typeof param === 'number' || typeof param === 'string') return param
  if (param === null) return null
  throw new Error(`unexpected parameter ${String(param)}`)
}

let pg: PGlite
const sqlite = new DatabaseSync(':memory:')

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(
    `CREATE TABLE "entries" ("id" TEXT PRIMARY KEY, "amount" BIGINT, "settled" BOOLEAN)`,
  )
  sqlite.exec(`CREATE TABLE "entries" ("id" TEXT PRIMARY KEY, "amount" INTEGER, "settled" INTEGER)`)
})

afterAll(async () => {
  await pg.close()
  sqlite.close()
})

describe('metakit/aggregates/sql agrees with evaluate on Postgres and SQLite', () => {
  for (const [label, rows] of sets) {
    it(`${label}`, async () => {
      await pg.exec(`DELETE FROM "entries"`)
      sqlite.exec(`DELETE FROM "entries"`)
      for (const row of rows) {
        await pg.query(`INSERT INTO "entries" VALUES ($1, $2, $3)`, [
          row.id,
          row.amount,
          row.settled,
        ])
        sqlite
          .prepare(`INSERT INTO "entries" VALUES (?, ?, ?)`)
          .run(row.id, row.amount, row.settled === null ? null : Number(row.settled))
      }
      const expected = inMemory(rows)

      const pgQuery = selectList('postgres')
      const pgRow = (
        await pg.query<Record<Name, unknown>>(
          `SELECT ${pgQuery.text} FROM "entries"`,
          pgQuery.params,
        )
      ).rows[0]!
      // Postgres hands back numbers for every numeric column: `sum` is cast, so no bigint text.
      expect(pgRow).toEqual(expected)

      const liteQuery = selectList('sqlite')
      const liteRow = sqlite
        .prepare(`SELECT ${liteQuery.text} FROM "entries"`)
        .get(...liteQuery.params.map(toSqlite))!
      expect({
        ...liteRow,
        every: liteRow['every'] === 1,
        any: liteRow['any'] === 1,
      }).toEqual(expected)
    })
  }
})

describe('min and max follow SQL', () => {
  const Reading = Schema.Struct({ x: Schema.NullOr(Schema.Number) })
  const lowest = Rows.min(Reading, $ => $.x)
  const highest = Rows.max(Reading, $ => $.x)

  it('skip a null, as SQL MIN and MAX do', () => {
    expect(Rows.evaluate(lowest, [{ x: 5 }, { x: null }])).toEqual(Option.some(5))
    expect(Rows.evaluate(highest, [{ x: null }, { x: 5 }])).toEqual(Option.some(5))
    expect(Rows.evaluate(lowest, [{ x: null }])).toEqual(Option.none())
    expect(Rows.insertStep(lowest, Option.some(3), { x: null })).toEqual(Option.some(3))
  })

  it('refuse a NaN or an infinity whatever the order, as the kernel fold does (#706)', () => {
    for (const agg of [lowest, highest]) {
      for (const odd of [Number.NaN, Infinity, -Infinity]) {
        for (const rows of [
          [{ x: odd }, { x: 1 }],
          [{ x: 1 }, { x: odd }],
        ]) {
          expect(() => Rows.evaluate(agg, rows)).toThrow(
            expect.objectContaining({ reason: 'non-finite' }),
          )
        }
        expect(() => Rows.insertStep(agg, Option.some(1), { x: odd })).toThrow(
          expect.objectContaining({ reason: 'non-finite' }),
        )
      }
    }
  })
})

describe('every and any count an unknown predicate as false', () => {
  const Flag = Schema.Struct({ ok: Schema.NullOr(Schema.Boolean) })
  it('in evaluate and in insertStep', () => {
    const all = Rows.every(Flag, $ => $.ok)
    const some = Rows.any(Flag, $ => $.ok)
    expect(Rows.evaluate(all, [{ ok: true }, { ok: null }])).toBe(false)
    expect(Rows.insertStep(all, true, { ok: null })).toBe(false)
    expect(Rows.evaluate(some, [{ ok: null }])).toBe(false)
    expect(Rows.insertStep(some, false, { ok: null })).toBe(false)
    expect(Rows.evaluate(all, [])).toBe(true)
  })
})

describe('sum keeps exact deltas by reading only integers', () => {
  it('refuses a contribution that may not be an integer', () => {
    const Reading = Schema.Struct({ x: Schema.Number, n: Schema.Int })
    expect(() => Rows.sum(Reading, $ => $.x)).toThrow(/integer-valued.*, and x in it/)
    const Maybe = Schema.Struct({ x: Schema.NullOr(Schema.Number) })
    expect(() => Rows.sum(Maybe, $ => $.x)).toThrow(/integer-valued.*, and x in it/)
    expect(() => Rows.sum(Reading, $ => Num.add($.n, 0.5))).toThrow(
      /integer-valued.*, and 0\.5 in it/,
    )
    expect(() => Rows.sum(Reading, $ => Num.mul($.n, $.x))).toThrow(/integer-valued.*, and x in it/)
    expect(() =>
      Rows.sum(Reading, $ => Expr.opaque({ name: 'n' }, (row: typeof Reading.Type) => row.n)),
    ).toThrow(/integer-valued.*, and the opaque term n in it/)
  })

  it('accepts Int, Money and Decimal fields and integer arithmetic over them', () => {
    const Usd = Money.make('USD')
    const Line = Schema.Struct({
      qty: Schema.Int,
      net: Usd,
      weight: Decimal.make({ scale: 3 }),
      flag: Schema.Boolean,
      size: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    })
    const totalNet = Rows.sum(Line, $ => Money.mulInt($.net, $.qty))
    const row = {
      qty: 3,
      net: Money.minor(Usd, 250),
      weight: Decimal.units(1500, 3),
      flag: true,
      size: null,
    }
    expect(Rows.evaluate(totalNet, [row, row])).toBe(1500)
    expect(
      Rows.evaluate(
        Rows.sum(Line, $ => Decimal.neg($.weight)),
        [row],
      ),
    ).toBe(-1500)
    expect(
      Rows.evaluate(
        Rows.sum(Line, $ => Expr.when($.flag, { then: $.qty, else: 0 })),
        [row],
      ),
    ).toBe(3)
    expect(
      Rows.evaluate(
        Rows.sum(Line, $ => $.size),
        [row, { ...row, size: 4 }],
      ),
    ).toBe(4)
  })

  it('moves by its deltas to what a rescan gives', () => {
    const Line = Schema.Struct({ cents: Schema.NullOr(Schema.Int) })
    const total = Rows.sum(Line, $ => $.cents)
    const rows = [{ cents: 10 }, { cents: 20 }, { cents: null }, { cents: 30 }]
    let value = Rows.evaluate(total, rows)
    value += Rows.deleteDelta(total, { cents: 20 })
    value += Rows.updateDelta(total, { cents: null }, { cents: 7 })
    value += Rows.insertDelta(total, { cents: null })
    expect(value).toBe(Rows.evaluate(total, [{ cents: 10 }, { cents: 7 }, { cents: 30 }]))
    expect(Rows.insertDelta(total, { cents: null })).toBe(0)
    expect(Rows.updateDelta(total, { cents: 5 }, { cents: null })).toBe(-5)
  })

  it('replaces two totals whose difference is not a safe integer', () => {
    const Line = Schema.Struct({ cents: Schema.Int })
    const total = Rows.sum(Line, $ => $.cents)
    const min = Number.MIN_SAFE_INTEGER
    const max = Number.MAX_SAFE_INTEGER
    const before = { cents: min }
    const after = { cents: max - 1 }

    expect(Rows.replaceTotal(total, Rows.evaluate(total, [before]), before, after)).toBe(
      Rows.evaluate(total, [after]),
    )
    expect(Rows.replaceTotal(total, Rows.evaluate(total, [after]), after, before)).toBe(
      Rows.evaluate(total, [before]),
    )
    expect(Rows.replaceTotal(total, 0, { cents: 0 }, { cents: 0 })).toBe(0)
    expect(() => Rows.updateDelta(total, before, after)).toThrow(/update delta is past/)
    expect(() => Rows.replaceTotal(total, max, { cents: 0 }, { cents: 1 })).toThrow(/total is past/)
  })

  it('gives a symbolic delta the identity for a missing contribution', () => {
    const Line = Schema.Struct({ cents: Schema.NullOr(Schema.Int) })
    const total = Rows.sum(Line, $ => $.cents)
    const pairs = [
      [{ cents: null }, { cents: 7 }],
      [{ cents: 7 }, { cents: null }],
      [{ cents: null }, { cents: null }],
      [{ cents: 3 }, { cents: 9 }],
    ] as const

    for (const [before, after] of pairs) {
      expect(Expr.eval(total.symbolicUpdateDelta, { before, after })).toBe(
        Rows.updateDelta(total, before, after),
      )
      expect(Expr.eval(total.symbolicInsertDelta, { row: before })).toBe(
        Rows.insertDelta(total, before),
      )
      expect(Expr.eval(total.symbolicInsertDelta, { row: after })).toBe(
        Rows.insertDelta(total, after),
      )
    }

    const tally = Rows.count(Entry, $ => $.settled)
    const unknown = { id: 'a', amount: null, settled: null }
    expect(Expr.eval(tally.symbolicInsertDelta, { row: unknown })).toBe(
      Rows.insertDelta(tally, unknown),
    )
  })
})

describe('metakit/aggregates imports no SQL', () => {
  it('reaches no SQL module through its static imports', () => {
    const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
    const seen = new Set<string>()
    const visit = (file: string): void => {
      if (seen.has(file)) return
      seen.add(file)
      const text = readFileSync(file, 'utf8')
      // `from` before the quote: an apostrophe in a comment after `export interface` is no specifier.
      const specifiers = text.matchAll(
        /^(?:import|export)\b[^'"]*?\bfrom\s*'(\.[^']+)'|^import\s*'(\.[^']+)'/gm,
      )
      for (const [, from, bare] of specifiers) {
        visit(resolve(dirname(file), (from ?? bare)!.replace(/\.js$/, '.ts')))
      }
    }
    visit(resolve(src, 'aggregates.ts'))
    const reached = [...seen].map(file => file.slice(src.length + 1).replaceAll('\\', '/'))
    expect(reached).toContain('expr.ts')
    expect(reached.filter(file => /sql|drizzle|prove/i.test(file))).toEqual([])
  })
})
