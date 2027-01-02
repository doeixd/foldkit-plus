/**
 * Two follow-ups of #709 and the outside review of row 79.
 *
 * - `AggregatesSql.toSql`'s `sum` over values its integer Schema rejects (a
 *   fraction, an integer past ±(2^53−1)): `evaluate` adds them as doubles in
 *   the order it holds the rows, so its total depends on that order, which SQL
 *   does not keep. On SQLite (`node:sqlite`) and Postgres (PGlite) the sum is
 *   refused there, as a related sum is (#709 item 11), and a sum of safe
 *   integers answers as `evaluate` does.
 * - A list read from a partial environment is known only where each element
 *   is (`ops/partial.ts`): `Expr.residualize` and `Expr.judge` over a list
 *   known in part agree with evaluation over every full environment that
 *   completes it.
 * `pnpm mutate packages/metakit/test/followups-709-partial.mutations.ts`
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Str, Verdict } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import { Settled, settleNode } from '../src/ops/judge.js'
import { residualSettled } from '../src/residualJudge.js'

const MAX = Number.MAX_SAFE_INTEGER

describe('AggregatesSql.toSql sum over values its Schema rejects', () => {
  const Row = Schema.Struct({ id: Schema.String, a: Schema.NullOr(Schema.Int) })
  type Row = typeof Row.Type
  const dialects = ['sqlite', 'postgres'] as const
  type Dialect = (typeof dialects)[number]

  let pg: PGlite
  let lite: DatabaseSync

  beforeAll(async () => {
    pg = await PGlite.create()
    lite = new DatabaseSync(':memory:')
    // Postgres's `BIGINT` holds no fraction, so a fraction there comes from a
    // `DOUBLE PRECISION` column; SQLite's `INTEGER` column keeps one as it is.
    await pg.exec(`CREATE TABLE "big" ("id" TEXT PRIMARY KEY, "a" BIGINT)`)
    await pg.exec(`CREATE TABLE "float" ("id" TEXT PRIMARY KEY, "a" DOUBLE PRECISION)`)
    lite.exec(`CREATE TABLE "big" ("id" TEXT PRIMARY KEY, "a" INTEGER)`)
    lite.exec(`CREATE TABLE "float" ("id" TEXT PRIMARY KEY, "a" INTEGER)`)
  }, 60_000)

  afterAll(async () => {
    await pg.close()
    lite.close()
  })

  const bound = (p: unknown): SQLInputValue =>
    typeof p === 'number' || typeof p === 'string' || p === null ? p : String(p)

  const run = async (
    dialect: Dialect,
    text: string,
    params: ReadonlyArray<unknown>,
  ): Promise<ReadonlyArray<Record<string, unknown>>> => {
    if (dialect === 'postgres')
      return (await pg.query<Record<string, unknown>>(text, [...params])).rows
    // An integer past the safe range reads as a bigint rather than throwing.
    const statement = lite.prepare(text)
    statement.setReadBigInts(true)
    return statement.all(...params.map(bound))
  }

  /** Stores `values` in `table` in this order and reads them back as rows, ordered by id. */
  const store = async (
    dialect: Dialect,
    table: 'big' | 'float',
    values: ReadonlyArray<number | null>,
  ): Promise<ReadonlyArray<Row>> => {
    await run(dialect, `DELETE FROM "${table}"`, [])
    for (const [index, a] of values.entries()) {
      await run(
        dialect,
        `INSERT INTO "${table}" VALUES (${dialect === 'postgres' ? '$1, $2' : '?, ?'})`,
        [String(index), a],
      )
    }
    return (await run(dialect, `SELECT * FROM "${table}" ORDER BY "id"`, [])).map(held => ({
      id: String(held['id']),
      a: held['a'] === null ? null : Number(held['a']),
    }))
  }

  const sqlSum = async (dialect: Dialect, table: string, aggregate: Rows.Aggregate<Row>) => {
    const { value, refused } = Result.getOrThrow(
      RowsSql.toSql(aggregate, { dialect, sqliteSum: { maxRows: 8, maxAbsContribution: MAX } }),
    )
    const flag = Option.getOrElse(refused, () => ({ text: 'FALSE', params: [] }))
    const [found] = await run(
      dialect,
      `SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "${table}"`,
      [...value.params, ...flag.params],
    )
    const v = found!['v']
    // Postgres answers a boolean, SQLite `0` or `1`.
    return { value: v === null ? null : Number(v), refused: Number(found!['r']) === 1 }
  }

  const sumA = Rows.sum(Row, r => r.a)
  const sumAPlusOne = Rows.sum(Row, r => Num.add(r.a, 1))

  it.each(dialects)(
    '%s refuses a sum whose evaluation depends on the order of the rows',
    async dialect => {
      // Fractions within the safe range whose evaluation depends on row order, and integers past
      // the safe range (refused by both evaluation and SQL).
      for (const [table, values, aggregates, orderDependent] of [
        ['float', [2 ** 52, 0.5, -(2 ** 52), 0.5], [sumA], true],
        ['float', [0.3, 0.2, 0.1], [sumA], true],
        ['float', [1e16, 1, -1e16, 0.5], [sumA, sumAPlusOne], false],
        ['big', [2 ** 60, 1, -(2 ** 60)], [sumA, sumAPlusOne], false],
      ] as const) {
        const rows = await store(dialect, table, values)
        if (orderDependent) {
          // The fixture holds what makes `evaluate` depend on order: its second and third rows swapped.
          const [first, second, third, ...after] = rows
          expect(Rows.evaluate(sumA, rows)).not.toBe(
            Rows.evaluate(sumA, [first!, third!, second!, ...after]),
          )
        } else {
          expect(() => Rows.evaluate(sumA, rows)).toThrow(/past ±\(2\^53−1\)/)
        }
        for (const aggregate of aggregates) {
          expect(await sqlSum(dialect, table, aggregate)).toEqual({ value: null, refused: true })
        }
      }
    },
    60_000,
  )

  it.each(dialects)(
    '%s answers a sum of safe integers as evaluate does',
    async dialect => {
      for (const values of [[7, -7, 2 ** 40, -1, null], [MAX - 2, 0, -3], []]) {
        const rows = await store(dialect, 'big', values)
        for (const aggregate of [sumA, sumAPlusOne]) {
          expect(await sqlSum(dialect, 'big', aggregate)).toEqual({
            value: Rows.evaluate(aggregate, rows),
            refused: false,
          })
        }
      }
    },
    60_000,
  )
})

describe('a list known in part', () => {
  /**
   * `partial` read as wire data (untyped), with full environments that agree
   * with it: residualizing over it and evaluating over each completion gives
   * evaluation's answer, and a True or False of `Expr.judge` holds of all.
   */
  const agrees = <Env>(
    expr: Expr.Expr<Env, boolean | null>,
    partialJson: string,
    completions: ReadonlyArray<Env>,
  ) => {
    const partial = JSON.parse(partialJson)
    const residual = Expr.residualize(expr, partial)
    for (const full of completions) {
      const reference = Expr.evalResult(expr, full)
      expect(
        sameAnswer(Result.merge(reference), Result.merge(Expr.evalResult(residual, full))),
        `${Expr.show(residual)} over ${JSON.stringify(full)}`,
      ).toBe(true)
    }
    const holds = completions.map(full => Result.getOrNull(Expr.evalResult(expr, full)))
    return Verdict.match(Expr.judge(expr, partial), {
      True: () => {
        expect(holds.every(each => each === true)).toBe(true)
        return 'True'
      },
      False: () => {
        expect(holds.every(each => each === false)).toBe(true)
        return 'False'
      },
      Unknown: () => 'Unknown',
    })
  }

  const Point = Schema.Struct({ n: Schema.Int })
  const { rows } = Path.forSchema(Schema.Struct({ rows: Schema.Array(Point) }))

  it("leaves open a list whose element lacks a key (the review's case)", () => {
    const expr = Eq.is(rows, [{ n: 1 }])
    expect(agrees(expr, '{ "rows": [{}] }', [{ rows: [{ n: 1 }] }, { rows: [{ n: 2 }] }])).toBe(
      'Unknown',
    )
  })

  it('folds a list every element of which is whole, and a list of numbers', () => {
    expect(Path.nodeOf(Expr.residualize(Eq.is(rows, [{ n: 1 }]), { rows: [{ n: 1 }] }))).toEqual(
      Path.nodeOf(Expr.lit(true)),
    )
    const { items } = Path.forSchema(Schema.Struct({ items: Schema.Array(Schema.Int) }))
    expect(Path.nodeOf(Expr.residualize(Arr.count(items), { items: [1, 2] }))).toEqual(
      Path.nodeOf(Expr.lit(2)),
    )
    expect(
      agrees(Eq.is(rows, [{ n: 1 }]), '{ "rows": [{ "n": 2 }] }', [{ rows: [{ n: 2 }] }]),
    ).toBe('False')
  })

  it('leaves open a list of lists whose inner element lacks a key', () => {
    const { grid } = Path.forSchema(Schema.Struct({ grid: Schema.Array(Schema.Array(Point)) }))
    const expr = Eq.is(grid, [[{ n: 1 }]])
    expect(
      agrees(expr, '{ "grid": [[{}]] }', [{ grid: [[{ n: 1 }]] }, { grid: [[{ n: 3 }]] }]),
    ).toBe('Unknown')
  })

  it('leaves open a list of records missing an optional key', () => {
    const Tagged = Schema.Struct({ n: Schema.Int, m: Schema.optionalKey(Schema.Int) })
    const { list } = Path.forSchema(Schema.Struct({ list: Schema.Array(Tagged) }))
    const expr = Eq.is(list, [{ n: 1 }])
    expect(
      agrees(expr, '{ "list": [{ "n": 1 }] }', [{ list: [{ n: 1 }] }, { list: [{ n: 1, m: 2 }] }]),
    ).toBe('Unknown')
  })

  // A list known in part leaves its fold open, where the lean judge (`settleNode`)
  // must read a choice in the body as the residual does (`lean-judge.differential`).
  describe('the lean judge reads an open choice as partial evaluation does', () => {
    const Env = Schema.Struct({
      flag: Schema.Boolean,
      status: Schema.Literals(['open', 'closed']),
      s: Text.schema,
      t: Text.schema,
    })
    const $ = Path.forSchema(Env)
    const choices = [
      ['an if', Expr.when($.flag, { then: $.s, else: $.t })],
      ['a match taking a case on every literal', Expr.match($.status, { open: $.s, closed: $.t })],
      ['a match with a fallback', Expr.matchOrElse($.s, { a: $.t }, $.s)],
    ] as const
    it.each(choices)('%s that cannot refuse, beside a null, is null', (_, choice) => {
      // `str.trim` cannot refuse text, so it asks the choice's kind as well.
      for (const node of [
        Path.nodeOf(Str.contains(null, choice)),
        Path.nodeOf(Str.contains(null, Str.trim(choice))),
      ]) {
        expect(settleNode(node, {})).toEqual(residualSettled(node, {}))
        expect(settleNode(node, {})).toEqual(Settled.Known({ value: null }))
      }
    })
  })

  it('leaves open a fold over a list known in part', () => {
    const expr = Arr.any(rows, row => Ord.gt(row.n, 0))
    expect(agrees(expr, '{ "rows": [{}] }', [{ rows: [{ n: 1 }] }, { rows: [{ n: -1 }] }])).toBe(
      'Unknown',
    )
  })
})
