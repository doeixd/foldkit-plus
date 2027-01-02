/**
 * A SQL `CHECK` is held to the reference (plan rule 24): the `CHECK` that
 * `Sql.toCheck` writes, and the one `Drizzle.toCheck` builds, accept on
 * SQLite (`node:sqlite`) exactly the rows every rule of the Schema
 * (`Expr.rulesOf`) is true of when evaluated. The Schemas carry generated
 * `Expr.refine` rules and numeric bounds; the rows hold values of each
 * column's type drawn without regard to the rules, so many break one. Each
 * failure names `seed`.
 *
 * NaN is not drawn: SQLite stores it as NULL, so a row holding it is not the
 * row the database checks.
 */
import { inspect } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import {
  doublePrecision as pgDouble,
  integer as pgInt,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { integer as sqInt, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Num, Ord, Str, Time, Path } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Sql from '@doeixd/metakit/sql'
import {
  awkwardNumbers,
  randomOf,
  texts,
  type Random,
} from '../../metakit/test/support/generateTransitions.js'
import {
  boundary,
  fieldsRead,
  shapeCounts,
  shapes,
  sqlBoundary,
} from '../../metakit/test/support/shapes.js'

/** Row 78's shapes: a key holding a dot, and a column named as json_each names its own. */
const dotted = shapes.delimiterKey.keys[0]
const [named] = shapes.targetColumn.names
const controls: ReadonlyArray<string> = shapes.controlText.values
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const days: ReadonlyArray<number> = shapes.calendarEnds.days
const months: ReadonlyArray<number> = shapes.calendarEnds.months
const grids: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>> = shapes.listOfLists.values

const seed = 20261202
const count = 400
const rowsPerSchema = 40

interface Row {
  readonly a: number
  readonly b: number
  readonly t: string
  readonly nn: number | null
  readonly o?: number
  readonly [dotted]: number
  readonly [named]: number
  // Row 78's shapes a rule reads: a day and a list of lists.
  readonly day: number
  readonly grid: ReadonlyArray<ReadonlyArray<number>>
}

type Numeric = Expr.Expr<Row, number>
type Predicate = Expr.Expr<Row, boolean | null>

const show = (value: unknown): string => inspect(value, { depth: 4 })

const predicatesOf = ({ pick }: Random, $: Path.PathAccessor<Row, Row>) => {
  const constant = (): number => pick([0, 1, 3, 10, -1, 0.5])
  const leaf = (): Numeric =>
    pick<() => Numeric>([
      () => $.a,
      () => $.b,
      () => Opt.getOrElse($.nn, 0),
      () => Opt.getOrElse($.o, 1),
      () => $[dotted],
      () => $[named],
      () => Expr.lit(constant()),
    ])()
  const numeric = (depth: number): Numeric => {
    if (depth <= 0) return leaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      leaf,
      () => Num.add(child(), child()),
      () => Num.sub(child(), child()),
      () => Num.neg(child()),
      () => Num.mul(child(), pick([0, 2, -1])),
    ])()
  }
  const predicate = (depth: number): Predicate => {
    const number = () => numeric(depth - 1)
    const atoms: ReadonlyArray<() => Predicate> = [
      () => Ord.gt(number(), constant()),
      () => Ord.gte(number(), number()),
      () => Ord.lt(number(), constant()),
      () => Eq.equals(number(), number()),
      () => Ord.gt($.nn, constant()),
      () => Opt.isNone($.nn),
      () => Eq.is($.t, pick(['', 'ab', 'abc'])),
      () => Ord.lte(Str.len($.t), pick([0, 2, 3])),
      () => Eq.equals(Str.trim($.t), pick(['', 'ab'])),
    ]
    if (depth <= 0) return pick(atoms)()
    const child = () => predicate(depth - 1)
    return pick<() => Predicate>([
      ...atoms,
      () => Bool.not(child()),
      () => Bool.and(child(), child()),
      () => Bool.or(child(), child()),
    ])()
  }
  return predicate
}

/** A rule built round one of row 78's shapes: a month step from a day at the calendar's ends, a list of lists, a branch under a condition that may be null. */
const shapedRuleOf = ({ pick }: Random, $: Path.PathAccessor<Row, Row>): Predicate =>
  pick<() => Predicate>([
    () => Ord.gt(Time.addMonths($.day, pick(months)), pick([0, 1, -1])),
    () => Ord.lte(Time.startOfMonth($.day), $.day),
    () => pick([Arr.isEmpty($.grid), Ord.lte(Arr.count($.grid), 1)]),
    // SQL writes no text holding a NUL, so the branches hold control characters.
    () =>
      Eq.is(
        Opt.getOrElse(
          Expr.when(Ord.gt($.nn, 0), { then: pick(controls), else: pick(controls) }),
          'ab',
        ),
        $.t,
      ),
  ])()

/**
 * A Schema of one number column, and the values of its type: a bound is a
 * rule the `CHECK` enforces, while the lowering takes the type (an `Int`
 * column holds safe integers) from the Schema, as the column's own type would.
 */
interface Column {
  readonly label: string
  readonly schema: Schema.Codec<number>
  readonly values: ReadonlyArray<number>
}

const numbers = [...awkwardNumbers.filter(n => !Number.isNaN(n)), ...pastSafe]
const ofType = (type: Schema.Codec<number>) => numbers.filter(Schema.is(type))
const column = (label: string, type: Schema.Codec<number>, schema = type): Column => ({
  label,
  schema,
  values: ofType(type),
})

const columns: ReadonlyArray<Column> = [
  column('Int', Schema.Int),
  column('Int 0..10', Schema.Int, Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
  column('Int <= 5', Schema.Int, Schema.Int.check(Schema.isLessThanOrEqualTo(5))),
  column('Finite', Schema.Finite),
  column('Finite >= -1', Schema.Finite, Schema.Finite.check(Schema.isGreaterThanOrEqualTo(-1))),
  column('Number', Schema.Number),
  column('Number > 0', Schema.Number, Schema.Number.check(Schema.isGreaterThan(0))),
  ...shapes.pastSafeRange.schemas
    .slice(2)
    .map(({ schema }) => column('Finite past the safe range', Schema.Finite, schema)),
]

interface GeneratedCheck {
  readonly schema: Schema.Codec<Row>
  readonly label: string
  readonly rows: ReadonlyArray<Row>
}

const generateChecks = (): ReadonlyArray<GeneratedCheck> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const a = pick(columns)
    const b = pick(columns)
    const nn = pick(columns)
    const o = pick(columns)
    const depth = pick([0, 1, 2])
    const struct = Schema.Struct({
      a: a.schema,
      b: b.schema,
      t: Schema.String,
      nn: Schema.NullOr(nn.schema),
      o: Schema.optionalKey(o.schema),
      [dotted]: Schema.Int,
      [named]: Schema.Int,
      day: Schema.Int,
      grid: Schema.Array(Schema.Array(Schema.Number)),
    })
    const once = struct.pipe(Expr.refine($ => predicatesOf(random, $)(depth)))
    const twice: Schema.Codec<Row> =
      random.random() < 0.4 ? once.pipe(Expr.refine($ => predicatesOf(random, $)(depth))) : once
    const schema: Schema.Codec<Row> =
      random.random() < 0.4 ? twice.pipe(Expr.refine($ => shapedRuleOf(random, $))) : twice
    const label = [
      `#${index}`,
      `{ a: ${a.label}, b: ${b.label}, nn: NullOr(${nn.label}), o?: ${o.label} }`,
      ...Expr.rulesOf(schema).map(rule => `rule ${Expr.show(rule.expr)}`),
    ].join('\n')
    const rows = Array.from({ length: rowsPerSchema }, (): Row => {
      const row = {
        a: pick(a.values),
        b: pick(b.values),
        t: pick([...texts, ...controls]),
        nn: random.random() < 0.25 ? null : pick(nn.values),
        [dotted]: pick([0, 3, -1]),
        [named]: pick([0, 3, -1]),
        day: pick([...days, 0, 31]),
        grid: pick(grids),
      }
      return random.random() < 0.3 ? row : { ...row, o: pick(o.values) }
    })
    return { schema, label, rows }
  })
}

/** Whether a rule holds a control character, which only `shapedRuleOf`'s branches do. */
const isUntaken = (expr: Expr.Expr<Row, unknown>): boolean =>
  controls.some(text => Expr.show(expr).includes(JSON.stringify(text)))

/** Whether every rule of `schema` is true of `row`: not null, and not refused. */
const rulesHold = (schema: Schema.Codec<Row>, row: Row): boolean =>
  Expr.rulesOf(schema).every(rule =>
    Result.match(Expr.evalResult(rule.expr, row), {
      onSuccess: holds => holds === true,
      onFailure: () => false,
    }),
  )

const table = sqliteTable('t', {
  a: real('a'),
  b: real('b'),
  t: text('t'),
  nn: real('nn'),
  o: real('o'),
  [dotted]: real(dotted),
  [named]: real(named),
  day: real('day'),
  grid: text('grid'),
})

/** The `CHECK (...)` clause Drizzle's `SQL` renders to, with the table's name left off its columns. */
const rendered = (built: SQL): string => {
  const { sql } = built.toQuery({
    escapeName: name => `"${name}"`,
    escapeParam: () => {
      throw new Error('a CHECK takes no parameter')
    },
    escapeString: value => `'${value.replaceAll("'", "''")}'`,
  })
  return `CHECK (${sql.replaceAll('"t".', '')})`
}
const drizzleCheck = (schema: Schema.Codec<Row>) =>
  Result.map(Drizzle.toCheck(schema, table, { dialect: 'sqlite' }), rendered)

/** Whether SQLite stores `row` in a table holding `check`. */
const storesOf = (check: string) => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    `CREATE TABLE "t" ("a", "b", "t", "nn", "o", "${dotted}", "${named}", "day", "grid", ${check})`,
  )
  const insert = db.prepare('INSERT INTO "t" VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  return (row: Row): boolean => {
    try {
      insert.run(
        row.a,
        row.b,
        row.t,
        row.nn,
        row.o ?? null,
        row[dotted],
        row[named],
        row.day,
        JSON.stringify(row.grid),
      )
      return true
    } catch {
      return false
    }
  }
}

describe('CHECK conformance on SQLite', () => {
  const checks = generateChecks()
  for (const [reader, lower] of [
    ['Sql.toCheck', (schema: Schema.Codec<Row>) => Sql.toCheck(schema, { dialect: 'sqlite' })],
    ['Drizzle.toCheck', drizzleCheck],
  ] as const) {
    it(`${reader} accepts exactly the rows the Schema's rules accept (seed ${seed}, ${count} Schemas)`, () => {
      const failures: Array<string> = []
      let lowered = 0
      let accepted = 0
      let refused = 0
      // Row 78's shapes, each counted over a lowered CHECK; a CHECK writes nothing, so a
      // literal read back does not apply. SQL lowers no term of a null container (it refuses a
      // NUL, an element that may refuse and one past the safe range), so it does not either.
      const drawn = shapeCounts([
        ...boundary(sqlBoundary),
        shapes.delimiterKey,
        shapes.targetColumn,
        shapes.controlText,
        shapes.pastSafeRange,
        shapes.listOfLists,
        shapes.calendarEnds,
        shapes.untakenBranch,
        shapes.schemaRule,
      ])
      for (const g of checks) {
        const check = lower(g.schema)
        if (Result.isFailure(check)) continue
        lowered++
        const read = Expr.rulesOf(g.schema).flatMap(rule => fieldsRead(Path.nodeOf(rule.expr)))
        if (read.includes(dotted)) drawn.drew(shapes.delimiterKey)
        if (read.includes(named)) drawn.drew(shapes.targetColumn)
        const stores = storesOf(check.success)
        for (const row of g.rows) {
          if (controls.includes(row.t)) drawn.drew(shapes.controlText)
          if ([row.a, row.b, row.nn, row.o].some(value => pastSafe.includes(value ?? 0))) {
            drawn.drew(shapes.pastSafeRange)
          }
          if (read.includes('grid') && row.grid.length > 0) drawn.drew(shapes.listOfLists)
          if (read.includes('day') && days.includes(row.day)) drawn.drew(shapes.calendarEnds)
          if (
            read.includes('nn') &&
            row.nn === null &&
            Expr.rulesOf(g.schema).some(rule => isUntaken(rule.expr))
          ) {
            drawn.drew(shapes.untakenBranch)
          }
          const expected = rulesHold(g.schema, row)
          if (!expected) drawn.drew(shapes.schemaRule)
          const stored = stores(row)
          if (expected) accepted++
          else refused++
          if (stored !== expected) {
            failures.push(
              `${g.label}\n${check.success}\n${show(row)}: the rules ${expected ? 'accept' : 'refuse'} it, SQLite ${stored ? 'stores' : 'refuses'} it`,
            )
            break
          }
        }
      }
      expect(
        failures,
        `seed ${seed}: ${failures.length} disagreements of ${reader}\n\n${failures.slice(0, 5).join('\n\n')}`,
      ).toEqual([])
      // The sweep shows something only where the reader lowered, and over rows on both sides.
      expect(lowered).toBeGreaterThan(count / 2)
      expect(accepted).toBeGreaterThan(lowered * 2)
      expect(refused).toBeGreaterThan(lowered * 2)
      expect(drawn.missing(), show(drawn.report())).toEqual([])
      // 400 tables made and filled: 2 to 3 s in CI, past the default 5 s on a slow runner.
    }, 30_000)
  }

  // Evaluation reads a lone surrogate as U+FFFD, and SQL text, which is UTF-8, can hold no other.
  interface Tag {
    readonly tag: string
  }
  type TagRule = ($: Path.PathAccessor<Tag, Tag>) => Expr.Expr<Tag, boolean | null>
  const loneText: ReadonlyArray<readonly [string, TagRule]> = [
    ['equal to', $ => Eq.is($.tag, 'a\ud800')],
    ['starting with', $ => Str.startsWith($.tag, 'a\ud800')],
    // A case label reaches the SQL writer without passing through scalar literal construction.
    ['matching a case named by', $ => Expr.matchOrElse($.tag, { 'a\ud800': true }, false)],
  ]
  it.each(loneText)(
    'writes the literal of text %s a lone surrogate as evaluation reads it',
    async (_, rule) => {
      const Tagged = Schema.Struct({ tag: Schema.String }).pipe(Expr.refine($ => rule($)))
      const agrees = (tag: string) =>
        Expr.rulesOf(Tagged).every(({ expr }) => Result.getOrThrow(Expr.evalResult(expr, { tag })))
      const sq = sqliteTable('t', { tag: text('tag') })
      const pgTagged = pgTable('t', { tag: pgText('tag') })
      const checks = {
        sqlite: [
          Result.getOrThrow(Sql.toCheck(Tagged, { dialect: 'sqlite' })),
          rendered(Result.getOrThrow(Drizzle.toCheck(Tagged, sq, { dialect: 'sqlite' }))),
        ],
        postgres: [
          Result.getOrThrow(Sql.toCheck(Tagged, { dialect: 'postgres' })),
          rendered(Result.getOrThrow(Drizzle.toCheck(Tagged, pgTagged, { dialect: 'postgres' }))),
        ],
      }
      const tags = ['a\ufffd', 'a', 'a?', 'b\ufffd']
      expect(tags.map(agrees)).toEqual([true, false, false, false])
      for (const check of [...checks.sqlite, ...checks.postgres]) {
        expect(check).toContain('a\ufffd')
        expect(check).not.toMatch(/\p{Surrogate}/u)
      }
      for (const check of checks.sqlite) {
        const db = new DatabaseSync(':memory:')
        db.exec(`CREATE TABLE "t" ("tag" TEXT, ${check})`)
        for (const tag of tags) {
          const stored = Result.try(() => db.prepare('INSERT INTO "t" VALUES (?)').run(tag))
          expect(Result.isSuccess(stored), `${check} ${show(tag)}`).toBe(agrees(tag))
        }
        db.close()
      }
      const pg = new PGlite()
      try {
        for (const check of checks.postgres) {
          await pg.exec(`DROP TABLE IF EXISTS "t"; CREATE TABLE "t" ("tag" TEXT, ${check})`)
          for (const tag of tags) {
            const stored = await pg.query('INSERT INTO "t" VALUES ($1)', [tag]).then(
              () => true,
              () => false,
            )
            expect(stored, `${check} ${show(tag)}`).toBe(agrees(tag))
          }
        }
      } finally {
        await pg.close()
      }
    },
    30_000,
  )

  it('widens CHECK conformance over nullable/Option/optionalKey nested structs (H5) and Arr.has (H6) on SQLite and Postgres (seed 20261203)', async () => {
    const pg = await PGlite.create()
    try {
      const rand = randomOf(20261203)
      const { pick } = rand
      const sqNested = sqliteTable('t_nested', {
        addr_zip: sqInt('addr_zip'),
        addr_code: text('addr_code'),
      })
      const pgNested = pgTable('t_nested', {
        addr_zip: pgInt('addr_zip'),
        addr_code: pgText('addr_code'),
      })
      let nestedCases = 0
      for (let i = 0; i < 30; i++) {
        const minZip = pick([0, 1, 10])
        const maxZip = pick([50, 100, 999])
        const wrapper = pick(['NullOr', 'Option', 'optionalKey'] as const)
        const Inner = Schema.Struct({
          zip: Schema.Int.check(Schema.isBetween({ minimum: minZip, maximum: maxZip })),
          code: Domain.Text.schema.check(Schema.isBetweenCodePoints(1, 10)),
        })
        const Outer =
          wrapper === 'NullOr'
            ? Schema.Struct({ addr: Schema.NullOr(Inner) })
            : wrapper === 'Option'
              ? Schema.Struct({ addr: Schema.Option(Inner) })
              : Schema.Struct({ addr: Schema.optionalKey(Inner) })

        const sqCheck = Result.getOrThrow(Sql.toCheck(Outer, { dialect: 'sqlite' }))
        const pgCheck = Result.getOrThrow(Sql.toCheck(Outer, { dialect: 'postgres' }))
        expect(Result.isSuccess(Drizzle.toCheck(Outer, sqNested, { dialect: 'sqlite' }))).toBe(true)
        expect(Result.isSuccess(Drizzle.toCheck(Outer, pgNested, { dialect: 'postgres' }))).toBe(
          true,
        )

        const db = new DatabaseSync(':memory:')
        db.exec(`CREATE TABLE "t_nested" ("addr_zip" INTEGER, "addr_code" TEXT, ${sqCheck})`)
        const sqIns = db.prepare('INSERT INTO "t_nested" VALUES (?, ?)')
        await pg.exec(
          `DROP TABLE IF EXISTS "t_nested"; CREATE TABLE "t_nested" ("addr_zip" INTEGER, "addr_code" TEXT, ${pgCheck});`,
        )

        const samples: ReadonlyArray<readonly [number | null, string | null]> = [
          [null, null],
          [minZip, 'a'],
          [maxZip, 'ok'],
          [minZip - 1, 'a'],
          [maxZip + 1, 'a'],
          [minZip, ''],
        ]
        for (const [zip, code] of samples) {
          const obj =
            zip === null && code === null
              ? wrapper === 'NullOr'
                ? { addr: null }
                : wrapper === 'Option'
                  ? { addr: Option.none() }
                  : {}
              : {
                  addr:
                    wrapper === 'Option'
                      ? Option.some({ zip: zip ?? 0, code: code ?? '' })
                      : { zip: zip ?? 0, code: code ?? '' },
                }
          const expected = Schema.is(Outer)(obj)
          let sqOk = true
          try {
            sqIns.run(zip, code)
          } catch {
            sqOk = false
          }
          expect(sqOk, `H5 sqlite #${i} (${wrapper}) [${zip},${code}]`).toBe(expected)

          let pgOk = true
          try {
            await pg.query('INSERT INTO "t_nested" VALUES ($1, $2)', [zip, code])
          } catch {
            pgOk = false
          }
          expect(pgOk, `H5 postgres #${i} (${wrapper}) [${zip},${code}]`).toBe(expected)
          nestedCases += 2
        }
        db.close()
      }
      expect(nestedCases).toBe(360)

      // H6: Arr.has in CHECK refused on SQLite (always) and Postgres (Schema.Number), accepted on Postgres (Schema.String / Schema.Int)
      const sqStrTbl = sqliteTable('t_h6_s', { tags: text('tags') })
      const pgNumTbl = pgTable('t_h6_n', { nums: pgDouble('nums').array() })
      const sStr = Schema.Struct({ tags: Schema.Array(Schema.String) }).pipe(
        Expr.refine(p => Arr.has(p.tags, 'ok')),
      )
      const sNum = Schema.Struct({ nums: Schema.Array(Schema.Number) }).pipe(
        Expr.refine(p => Arr.has(p.nums, 1)),
      )
      expect(Result.isFailure(Sql.toCheck(sStr, { dialect: 'sqlite' }))).toBe(true)
      expect(Result.isFailure(Drizzle.toCheck(sStr, sqStrTbl, { dialect: 'sqlite' }))).toBe(true)
      expect(Result.isFailure(Sql.toCheck(sNum, { dialect: 'postgres' }))).toBe(true)
      expect(Result.isFailure(Drizzle.toCheck(sNum, pgNumTbl, { dialect: 'postgres' }))).toBe(true)
      const pgStrCheck = Result.getOrThrow(Sql.toCheck(sStr, { dialect: 'postgres' }))
      await pg.exec(
        `DROP TABLE IF EXISTS "t_h6_s"; CREATE TABLE "t_h6_s" ("tags" TEXT[], ${pgStrCheck});`,
      )
      await pg.query('INSERT INTO "t_h6_s" VALUES ($1)', [['ok', 'x']])
      await expect(pg.query('INSERT INTO "t_h6_s" VALUES ($1)', [['no']])).rejects.toThrow()

      // H9 (second pass, seed 202612069): Schema.Number upper bounds accept NaN on Postgres, while
      // NUL-admitting Schema.String string checks are omitted on SQLite and Text.schema is enforced.
      const h9Rand = randomOf(202612069)
      let h9Cases = 0
      for (let i = 0; i < 10; i++) {
        const bound = h9Rand.pick([-10, 0, 5, 100])
        const inclusive = i % 2 === 0
        const NumS = Schema.Struct({
          x: Schema.Number.check(
            inclusive ? Schema.isLessThanOrEqualTo(bound) : Schema.isLessThan(bound),
          ),
        })
        const pgChk = Result.getOrThrow(Sql.toCheckPartial(NumS, { dialect: 'postgres' }))
        expect(pgChk.omitted).toEqual([])
        await pg.exec(
          `DROP TABLE IF EXISTS "t_h9"; CREATE TABLE "t_h9" ("x" DOUBLE PRECISION, ${pgChk.sql});`,
        )
        for (const v of [Number.NaN, -Infinity, Infinity, bound - 1, bound, bound + 1, null]) {
          const accepted = await pg.query('INSERT INTO "t_h9" VALUES ($1)', [v]).then(
            () => true,
            () => false,
          )
          expect(accepted, `H9 pg #${i} v=${v}`).toBe(Schema.is(NumS)({ x: v }))
          h9Cases++
        }
        const prefix = h9Rand.pick(['a', 'pre_', 'x'])
        const StrS = Schema.Struct({ s: Schema.String.check(Schema.isStartingWith(prefix)) })
        const sqStrChk = Result.getOrThrow(Sql.toCheckPartial(StrS, { dialect: 'sqlite' }))
        expect(sqStrChk.omitted.map(o => Option.getOrUndefined(o.id))).toEqual([
          'effect/schema/isStartingWith',
        ])
        const TxtS = Schema.Struct({ s: Domain.Text.schema.check(Schema.isStartingWith(prefix)) })
        const sqTxtChk = Result.getOrThrow(Sql.toCheckPartial(TxtS, { dialect: 'sqlite' }))
        const dbTxt = new DatabaseSync(':memory:')
        dbTxt.exec(`CREATE TABLE "t_h9s" ("s" TEXT, ${sqTxtChk.sql})`)
        expect(() =>
          dbTxt.prepare('INSERT INTO "t_h9s" VALUES (?)').run(`${prefix}ok`),
        ).not.toThrow()
        expect(() => dbTxt.prepare('INSERT INTO "t_h9s" VALUES (?)').run('nope')).toThrow()
        dbTxt.close()
        h9Cases += 2
      }
      expect(h9Cases).toBe(90)
    } finally {
      await pg.close()
    }
  }, 60_000)
})
