/**
 * Stress: the SQL lowerings at their limits, on Postgres (PGlite) and SQLite
 * (`node:sqlite`). A membership list at each dialect's binding limit lowers
 * and runs, and one past it is refused by name; a term deeper than the
 * lowering takes or nested deeper than the dialect parses is refused by name
 * (SS-L1, SS-L2), a deep sum lowers in time linear in its depth (SS-L3), and a
 * term whose SQL grows exponentially (`Num.mul(x, x)` chained) is refused by
 * name in bounded time; long
 * text, many columns, reserved and quote-heavy names, and the terms SQL must
 * refuse by name (row 78's `mixedArms`, `structRead`, `listOfLists`,
 * `delimiterKey`, `calendarEnds`). With `SQL_STRESS_BIG=1`, generated
 * predicates also run over 100,000 rows (about two minutes; off by default).
 */
import { pgTable, bigint, text as pgText } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Str, Time } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Sql from '@doeixd/metakit/sql'
import {
  bool,
  createTable,
  dialects,
  drawRows,
  evaluate,
  insertRows,
  open,
  readBack,
  rowMatches,
  rowPath,
  terms,
  type Database,
  type Dialect,
  type Row,
} from '../../metakit/test/support/sqlStress.js'
import { drizzleQuery } from './support/drizzleQuery.js'
import { shapeCounts, shapes } from '../../metakit/test/support/shapes.js'

const LIMIT: Readonly<Record<Dialect, number>> = { sqlite: 32_766, postgres: 65_535 }
const BIG = process.env['SQL_STRESS_BIG'] !== undefined

const N = Schema.Struct({ id: Schema.Int, n: Schema.Int, s: Schema.String })
const n = Path.forEnv({ row: N }).row

type Lowered = Result.Result<
  { readonly text: string; readonly params: ReadonlyArray<unknown> },
  { readonly message: string }
>

/** The ids `where` keeps of `table`, or the database's error. */
const kept = async (
  db: Database,
  table: string,
  where: { readonly text: string; readonly params: ReadonlyArray<unknown> },
) =>
  Result.map(
    await db.run(`SELECT "id" FROM "${table}" WHERE ${where.text} ORDER BY "id"`, where.params),
    rows => rows.map(row => Number(row['id'])),
  )

describe.each(dialects)('%s', dialect => {
  let db: Database
  const rows = Array.from({ length: 40 }, (_, id) => ({
    id,
    n: id * 3 - 20,
    s: id % 2 === 0 ? 'a' : 'A',
  }))
  beforeAll(async () => {
    db = await open(dialect)
    await db.exec(`CREATE TABLE "t" ("id" bigint, "n" bigint, "s" text)`)
    for (const row of rows) await db.run(`INSERT INTO "t" VALUES (${row.id}, ${row.n}, '${row.s}')`)
  }, 60_000)
  afterAll(() => db.close())

  const want = (predicate: Expr.Expr<{ readonly row: typeof N.Type }, boolean | null>) =>
    rows
      .filter(row => Result.getOrNull(Expr.evalResult(predicate, { row })) === true)
      .map(row => row.id)

  it('binds a membership list up to the binding limit, and refuses one past it by name', async () => {
    const limit = LIMIT[dialect]
    const lists = {
      numbers: (size: number) =>
        Eq.among(
          n.n,
          Array.from({ length: size }, (_, index) => index - 20),
        ),
      texts: (size: number) =>
        Eq.among(
          n.s,
          Array.from({ length: size }, (_, index) => (index === 0 ? 'a' : `t${index}`)),
        ),
    }
    for (const list of Object.values(lists)) {
      // How many parameters a candidate binds (a text may be bound twice: once for an index of the
      // column's collation, once pinned), so the list is sized to the limit exactly.
      const per = Result.getOrThrow(Sql.toWhere(list(8), { dialect })).params.length / 8
      const fits = Math.floor(limit / per)
      for (const size of [fits, fits + 1]) {
        const predicate = list(size)
        for (const door of ['Sql.toWhere', 'Drizzle.toWhere'] as const) {
          const lowered: Lowered =
            door === 'Sql.toWhere'
              ? Result.map(Sql.toWhere(predicate, { dialect }), each => ({
                  text: each.text,
                  params: each.params,
                }))
              : Result.map(Drizzle.toWhere(predicate, table(dialect), { dialect }), each =>
                  drizzleQuery(dialect, each),
                )
          if (size > fits) {
            expect(Result.isFailure(lowered), `${door} ${size}`).toBe(true)
            if (Result.isFailure(lowered))
              expect(lowered.failure.message).toMatch(/binds at most \d+ parameters/)
            continue
          }
          expect(Result.isSuccess(lowered), `${door} ${size}`).toBe(true)
          if (Result.isFailure(lowered)) continue
          expect(lowered.success.params.length).toBe(size * per)
          expect(await kept(db, 't', lowered.success)).toEqual(Result.succeed(want(predicate)))
        }
      }
    }
  }, 120_000)

  /** `Bool.and` nested `depth` deep on its left, each a comparison of the row. */
  const deep = (depth: number) => {
    let term: Expr.Expr<{ readonly row: typeof N.Type }, boolean | null> = Ord.gt(n.n, -1000)
    for (let level = 0; level < depth; level++) term = Bool.and(term, Ord.lt(n.n, 1000 + level))
    return term
  }

  /** `Num.add` of 1 nested `depth` deep, compared with 0. */
  const deepSum = (depth: number) => {
    let term: Expr.Expr<{ readonly row: typeof N.Type }, number | null> = n.n
    for (let level = 0; level < depth; level++) term = Num.add(term, 1)
    return Ord.gt(term, 0)
  }
  /** `Bool.and` of `size` comparisons as a balanced tree. */
  const balanced = (size: number) => {
    const tree = (
      from: number,
      to: number,
    ): Expr.Expr<{ readonly row: typeof N.Type }, boolean | null> =>
      to - from === 1
        ? Ord.lt(n.n, from)
        : Bool.and(tree(from, (from + to) >> 1), tree((from + to) >> 1, to))
    return tree(0, size)
  }
  /**
   * The fastest of three lowerings of `term`, in milliseconds: each lowers, or
   * is refused once lowered as nested deeper than the dialect parses.
   */
  const fastest = (term: Expr.Expr<{ readonly row: typeof N.Type }, boolean | null>) =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now()
        const lowered = Sql.toWhere(term, { dialect })
        const took = performance.now() - started
        if (Result.isFailure(lowered)) {
          expect(lowered.failure.message).toMatch(/parses an expression nested at most/)
        }
        return took
      }),
    )

  it('lowers a wide term in time near linear in its size', () => {
    fastest(balanced(100))
    const [small, large] = [fastest(balanced(250)), fastest(balanced(1000))]
    // Four times the size within ten times the time; a quadratic lowering takes sixteen.
    expect(large, `${small.toFixed(1)}ms at 250, ${large.toFixed(1)}ms at 1000`).toBeLessThan(
      Math.max(10 * small, 40),
    )
  }, 120_000)

  // SS-L3 (#865): each level of a sum wraps the SQL of the one below it. Copied, as a flat list of
  // pieces was, eight times the depth took 17 (SQLite) and 24 (Postgres) times the time; held by
  // reference in a rope (`sqlRope.ts`), about eight.
  it('lowers a deep sum in time linear in its depth', () => {
    fastest(deepSum(98))
    const [small, large] = [fastest(deepSum(49)), fastest(deepSum(392))]
    expect(large, `${small.toFixed(1)}ms at 49, ${large.toFixed(1)}ms at 392`).toBeLessThan(
      Math.max(12 * small, 15),
    )
  }, 120_000)

  /** `Num.mul(x, x)` nested `depth` deep: the term shares `x`, and its SQL writes `x` twice. */
  const squares = (depth: number) => {
    let term: Expr.Expr<{ readonly row: typeof N.Type }, number | null> = n.n
    for (let level = 0; level < depth; level++) term = Num.mul(term, term)
    return Ord.gt(term, 0)
  }

  // #865: a subterm read twice is written twice, so the SQL of a chain of squares doubles at each
  // level, and 250 deep ran the worker out of memory. Its size is counted as it is lowered, and
  // past the bound both doors refuse by name after bounded work.
  it('refuses by name, in bounded time, a term whose SQL grows exponentially', async () => {
    const lowered = Result.getOrThrow(Sql.toWhere(squares(8), { dialect }))
    const twice = Result.getOrThrow(Sql.toWhere(squares(9), { dialect }))
    expect(twice.text.length).toBeGreaterThan(1.9 * lowered.text.length)
    // 17 deep first: written out it is about 20 MB, so a lowering that does not refuse it still ends.
    for (const depth of [17, 250]) {
      const started = performance.now()
      for (const got of await throughDoors(squares(depth))) {
        expect(Result.isFailure(got) && got.failure).toMatch(/SQL writes at most 500000/)
      }
      expect(performance.now() - started, `${depth} deep`).toBeLessThan(10_000)
    }
  }, 120_000)

  /** `Bool.and` nested `depth` deep on its right, which SQLite's parser nests deeper than the left. */
  const deepRight = (depth: number) => {
    let term: Expr.Expr<{ readonly row: typeof N.Type }, boolean | null> = Ord.gt(n.n, -1000)
    for (let level = 0; level < depth; level++) term = Bool.and(Ord.lt(n.n, 1000 + level), term)
    return term
  }

  /** `term` through both `WHERE` doors: the rows each keeps, or its refusal's message. */
  const throughDoors = async (
    term: Expr.Expr<{ readonly row: typeof N.Type }, boolean | null>,
  ): Promise<ReadonlyArray<Result.Result<ReadonlyArray<number>, string>>> => {
    const doors: ReadonlyArray<Lowered> = [
      Result.map(Sql.toWhere(term, { dialect }), each => ({
        text: each.text,
        params: each.params,
      })),
      Result.map(Drizzle.toWhere(term, table(dialect), { dialect }), each =>
        drizzleQuery(dialect, each),
      ),
    ]
    return Promise.all(
      doors.map(lowered =>
        Result.isFailure(lowered)
          ? Promise.resolve(Result.fail(lowered.failure.message))
          : kept(db, 't', lowered.success),
      ),
    )
  }

  // SS-L1, SS-L2 (#865): past the depth the lowering takes (400) or the nesting the dialect parses
  // (SQLite 750, Postgres 1,500), both doors refuse by name; they neither throw nor hand the
  // database a statement it raises on.
  it('refuses by name a term deeper than it lowers or the database parses', async () => {
    for (const term of [deep(1_000), deep(2_500), deepRight(2_500), deepSum(1_000)]) {
      for (const got of await throughDoors(term)) {
        expect(Result.isFailure(got) && got.failure).toMatch(
          /SQL lowers a term at most 400 deep|parses an expression nested at most/,
        )
      }
    }
  }, 120_000)

  it('runs each term within both limits as evaluation does, or refuses it by name', async () => {
    let ran = 0
    for (const term of [deep(390), deepRight(390), ...[50, 100, 150, 200, 250, 390].map(deepSum)]) {
      for (const got of await throughDoors(term)) {
        if (Result.isSuccess(got)) {
          ran++
          expect(got.success).toEqual(want(term))
        } else expect(got.failure).toMatch(/parses an expression nested at most/)
      }
    }
    expect(ran).toBeGreaterThan(6)
  }, 120_000)

  it('names each term it cannot lower, and agrees where it lowers', async () => {
    const Wide = Schema.Struct({
      id: Schema.Int,
      // Row 78's delimiterKey: names a reader joins segments with, beside the nested field they collide with.
      'p.q': Schema.Int,
      p_q: Schema.Int,
      p: Schema.Struct({ q: Schema.Int }),
      $: Schema.Int,
      // Reserved and quote-heavy names.
      select: Schema.Int,
      'a"b': Schema.String,
      "a'b": Schema.String,
      'order by': Schema.Int,
      grid: Schema.Array(Schema.Array(Schema.Int)),
      day: Schema.Int,
      addr: Schema.NullOr(Schema.Struct({ city: Schema.String })),
      long: Schema.String,
    })
    const w = Path.forEnv({ row: Wide }).row
    const long = 'x'.repeat(1_000_000)
    await db.exec(
      `CREATE TABLE "wide" ("id" bigint, "p.q" bigint, "p_q" bigint, "$" bigint, "select" bigint, "a""b" text, "a'b" text,
        "order by" bigint, "grid" text, "day" bigint, "addr_city" text, "long" text)`,
    )
    const stored = {
      id: 1,
      'p.q': 1,
      p_q: 2,
      p: { q: 2 },
      $: 3,
      select: 4,
      'a"b': 'q"',
      "a'b": "q'",
      'order by': 5,
      grid: [[1], []],
      day: shapes.calendarEnds.days[2]!,
      addr: null,
      long,
    }
    const marks = Array.from({ length: 12 }, (_, index) =>
      dialect === 'postgres' ? `$${index + 1}` : '?',
    ).join(', ')
    const inserted = await db.run(`INSERT INTO "wide" VALUES (${marks})`, [
      1,
      1,
      2,
      3,
      4,
      'q"',
      "q'",
      5,
      JSON.stringify(stored.grid),
      stored.day,
      null,
      long,
    ])
    expect(Result.isSuccess(inserted)).toBe(true)
    const counts = shapeCounts([
      shapes.delimiterKey,
      shapes.mixedArms,
      shapes.structRead,
      shapes.listOfLists,
      shapes.calendarEnds,
    ])
    const cases: ReadonlyArray<
      readonly [
        Expr.Expr<{ readonly row: typeof Wide.Type }, boolean | null>,
        ReadonlyArray<{ readonly label: string }>,
      ]
    > = [
      [Eq.equals(w['p.q'], 1), [shapes.delimiterKey]],
      [Eq.equals(w.p_q, 2), [shapes.delimiterKey]],
      [Eq.equals(w.p.q, 2), [shapes.delimiterKey]],
      [Eq.equals(w.$, 3), [shapes.delimiterKey]],
      [Eq.equals(w.select, 4), []],
      [Eq.equals(w['a"b'], 'q"'), []],
      [Eq.equals(w["a'b"], "q'"), []],
      [Eq.equals(w['order by'], 5), []],
      [Eq.is(w.addr, null), [shapes.structRead]],
      [Opt.isNone(w.addr), [shapes.structRead]],
      [Eq.equals(Arr.at(Arr.at(w.grid, 0), 0), 1), [shapes.listOfLists]],
      [Ord.gt(Time.addDays(w.day, 1), 0), [shapes.calendarEnds]],
      [Eq.equals(Str.len(w.long), 1_000_000), []],
      [Str.startsWith(w.long, 'xx'), []],
    ]
    const notNamed: Array<string> = []
    for (const [term, drew] of cases) {
      for (const door of ['Sql.toWhere', 'Drizzle.toWhere'] as const) {
        counts.drew(...drew)
        let lowered: Lowered
        try {
          lowered =
            door === 'Sql.toWhere'
              ? Result.map(Sql.toWhere(term, { dialect }), each => ({
                  text: each.text,
                  params: each.params,
                }))
              : Result.map(Drizzle.toWhere(term, wideTable(dialect), { dialect }), each =>
                  drizzleQuery(dialect, each),
                )
        } catch (error) {
          notNamed.push(`${door} ${Expr.show(term)} threw ${String(error)}`)
          continue
        }
        if (Result.isFailure(lowered)) {
          if (lowered.failure.message.trim() === '')
            notNamed.push(`${door} ${Expr.show(term)}: an empty refusal`)
          continue
        }
        const got = await kept(db, 'wide', lowered.success)
        const expected =
          Result.getOrNull(Expr.evalResult(term, { row: stored })) === true ? [1] : []
        if (!Result.isSuccess(got) || got.success.join() !== expected.join()) {
          notNamed.push(
            `${door} ${Expr.show(term)}: evaluation keeps ${expected.join() || 'nothing'}, SQL ${Result.isSuccess(got) ? got.success.join() || 'nothing' : got.failure}`,
          )
        }
      }
    }
    // A conditional whose arms are different kinds is refused as a value (row 78's mixedArms).
    for (const arm of shapes.mixedArms.arms) {
      counts.drew(shapes.mixedArms)
      const mixed = Sql.toValue(
        Expr.when(Ord.gt(w.select, 0), { then: arm, else: arm === 7 ? 'seven' : 7 }),
        { dialect },
      )
      expect(Result.isFailure(mixed)).toBe(true)
      if (Result.isFailure(mixed)) expect(mixed.failure.message).toMatch(/different kinds of value/)
    }
    expect(notNamed).toEqual(knownWide[dialect])
    expect(counts.missing()).toEqual([])
  }, 120_000)

  it('reads a table of 600 columns, every one a term reads', async () => {
    const width = 600
    const fields = Object.fromEntries(
      Array.from({ length: width }, (_, index) => [`c${index}`, Schema.Int]),
    )
    const Many = Schema.Struct(fields)
    const m = Path.forEnv({ row: Many }).row
    let term: Expr.Expr<{ readonly row: typeof Many.Type }, boolean | null> = Expr.lit(true)
    for (let index = 0; index < width; index++) term = Bool.and(term, Ord.gte(m[`c${index}`]!, 0))
    // A balanced tree of ands, so SQLite's depth limit is not what this asks.
    const balanced = (
      from: number,
      to: number,
    ): Expr.Expr<{ readonly row: typeof Many.Type }, boolean | null> =>
      to - from === 1
        ? Ord.gte(m[`c${from}`]!, 0)
        : Bool.and(balanced(from, (from + to) >> 1), balanced((from + to) >> 1, to))
    const lowered = Sql.toWhere(balanced(0, width), { dialect })
    expect(Result.isSuccess(lowered)).toBe(true)
    if (Result.isFailure(lowered)) return
    await db.exec(
      `CREATE TABLE "many" ("id" bigint, ${Array.from({ length: width }, (_, index) => `"c${index}" bigint`).join(', ')})`,
    )
    await db.exec(
      `INSERT INTO "many" VALUES (1, ${Array.from({ length: width }, () => '0').join(', ')})`,
    )
    await db.exec(
      `INSERT INTO "many" VALUES (2, ${Array.from({ length: width }, (_, index) => (index === width - 1 ? '-1' : '0')).join(', ')})`,
    )
    expect(await kept(db, 'many', lowered.success)).toEqual(Result.succeed([1]))
    // The same 600 tests as a chain are 601 deep: refused by name, not lowered (#865).
    const chain = Sql.toWhere(term, { dialect })
    expect(Result.isFailure(chain) && chain.failure.message).toMatch(/at most 400 deep/)
  }, 120_000)

  it.runIf(BIG)(
    'agrees with evaluation over 100,000 rows',
    async () => {
      const count = 100_000
      const drawn = drawRows(20261219, count, dialect)
      await db.exec(createTable(dialect, 'big'))
      if (dialect === 'postgres') await db.exec('BEGIN')
      await insertRows(db, 'big', drawn)
      if (dialect === 'postgres') await db.exec('COMMIT')
      const read: ReadonlyArray<Row> = await readBack(db, 'big')
      const generate = terms(20261219, dialect)
      let lowered = 0
      for (let index = 0; index < 40; index++) {
        const predicate = bool(generate.predicate().spec, rowPath, rowMatches)
        const where = Sql.toWhere(predicate, { dialect })
        if (Result.isFailure(where)) continue
        lowered++
        const got = await kept(db, 'big', where.success)
        const expected = read.filter(row => {
          const outcome = evaluate(predicate, row)
          return !outcome.refused && outcome.value === true
        })
        expect(got, Expr.show(predicate)).toEqual(Result.succeed(expected.map(row => row.id)))
      }
      expect(lowered).toBeGreaterThan(10)
    },
    600_000,
  )
})

/** The disagreements the wide table's terms are known to show: findings of the probes report. */
const knownWide: Readonly<Record<Dialect, ReadonlyArray<string>>> = { postgres: [], sqlite: [] }

const table = (dialect: Dialect) =>
  dialect === 'postgres'
    ? pgTable('t', {
        id: bigint('id', { mode: 'number' }),
        n: bigint('n', { mode: 'number' }),
        s: pgText('s'),
      })
    : sqliteTable('t', { id: integer('id'), n: integer('n'), s: text('s') })

const wideTable = (dialect: Dialect) => {
  const names = [
    'id',
    'p.q',
    'p_q',
    '$',
    'select',
    'a"b',
    "a'b",
    'order by',
    'grid',
    'day',
    'addr_city',
    'long',
  ]
  return dialect === 'postgres'
    ? pgTable('wide', Object.fromEntries(names.map(name => [name, pgText(name)])))
    : sqliteTable('wide', Object.fromEntries(names.map(name => [name, text(name)])))
}
