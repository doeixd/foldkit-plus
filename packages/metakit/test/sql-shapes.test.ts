/**
 * The SQL lowerings are held to evaluation over row 78's shapes that the
 * other SQL sweeps (`sql-parity-rows.test.ts`) do not draw: columns named
 * `p.q` and `$` (a key holding the characters a reader names fields with),
 * text holding a control character, integers past the safe range in a
 * column and as a literal, a list that is null given an element holding a
 * NUL, and a condition that is null choosing between branches that hold one.
 * Two columns are named as `json_each` names its own (`key`, `value`). Fixed
 * terms over further columns ask a literal union whose literals differ only in
 * case (in a SQLite column declared `COLLATE NOCASE`), a list holding a lone
 * surrogate, an infinite needle and a computed boolean needle (#709), and
 * further ones a product of tiny doubles, a literal past 32 bits beside an
 * `INTEGER` column, a conditional whose arms differ in kind, and a write under
 * a struct that holds null (#709). Each
 * generated term is selected by `Sql.toValue`; each predicate filters rows by
 * `Sql.toWhere` and `Drizzle.toWhere`; a step writing a term under a predicate
 * runs through `Sql.toUpdate` and `Drizzle.toUpdate`; each term is folded by
 * group by `RowsSql.toSql`; and custom operations are called over the shaped
 * columns. On SQLite and PGlite, every answer is evaluation's, a refusal is
 * `NULL` or an error the database raises where evaluation refuses a row.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
  bigint,
  boolean,
  doublePrecision,
  integer as pgInteger,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, real, sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Num, Ord, Path, Sets, Str, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import { fieldsRead, shapeCounts, shapes, type Shape } from './support/shapes.js'

const [dotted, , root] = shapes.delimiterKey.keys
const controls: ReadonlyArray<string> = shapes.controlText.values
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
/** The branch text of row 78's untaken branch that holds no NUL, which SQL cannot write. */
const untakenText = shapes.untakenBranch.branches[2]
const MAX = Number.MAX_SAFE_INTEGER

const Shp = Schema.Struct({
  id: Schema.String,
  grp: Schema.String,
  [dotted]: Schema.NullOr(Schema.Int),
  [root]: Schema.NullOr(Schema.Int),
  key: Schema.NullOr(Schema.String),
  // Finite, not Int: `Schema.Int` refuses the integers past the safe range the column holds.
  value: Schema.NullOr(Schema.Finite),
  m: Schema.NullOr(Schema.Int),
  nums: Schema.NullOr(Schema.Array(Schema.Int)),
  r: Schema.NullOr(Schema.Int),
  // Row 78's shapes of list membership and text equality (#709).
  tag: Schema.Literals(shapes.caseOnlyLiterals.literals),
  strs: Schema.NullOr(Schema.Array(Schema.String)),
  f: Schema.NullOr(Schema.Number),
  flag: Schema.NullOr(Schema.Boolean),
  flags: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Boolean))),
  // Row 78's shapes of a product, a narrow column and a nullable struct (#709).
  tiny: Schema.NullOr(Schema.Finite),
  narrow: Schema.NullOr(Schema.Int),
  edge: Schema.NullOr(Schema.Int),
  child: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
})
type Shp = typeof Shp.Type

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const seed = 20261306
const random = seeded(seed)
const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
// The membership columns draw from a source of their own, so the terms and rows above keep their seed.
const listed = seeded(seed + 1)
const pickListed = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(listed() * pool.length)]!
const [surrogate, surrogateInside] = shapes.loneSurrogate.values
const shaped = seeded(seed + 2)
const pickShaped = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(shaped() * pool.length)]!
const edged = seeded(seed + 3)
const pickEdge = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(edged() * pool.length)]!
const tinies: ReadonlyArray<number> = shapes.tinyFloat.values
const edges: ReadonlyArray<number> = shapes.negatedFactor.values
const [, wide] = shapes.narrowColumn.values

const shpRows: ReadonlyArray<Shp> = Array.from({ length: 24 }, (_, index) => ({
  id: `s${String(index).padStart(2, '0')}`,
  grp: `g${index % 6}`,
  [dotted]: pick([null, 0, 1, -3, 7]),
  [root]: pick([null, 0, 2, 7]),
  key: pick([null, '', 'ab', ...controls]),
  value: pick([null, 0, 1, -1, MAX, -MAX, ...pastSafe]),
  m: pick([null, null, 0, 1, -1]),
  nums: pick([null, null, [], [1], [0, 7]]),
  r: 7,
  tag: pickListed(shapes.caseOnlyLiterals.literals),
  strs: pickListed([null, [], [surrogate], [surrogateInside, 'x'], ['�'], ['x', '￾']]),
  f: pickListed([null, 0, 1, 7, ...shapes.nonFiniteNeedle.values]),
  flag: pickListed([null, true, false]),
  flags: pickListed([null, [], [null, true], [false], [true, false]]),
  tiny: pickShaped([null, 1.5, ...tinies]),
  narrow: pickShaped([null, 0, 1, -7]),
  edge: pickEdge([null, 0, 7, -3, ...shapes.negatedFactor.values]),
  child: pickShaped([null, { n: 3 }]),
}))
/** A row's cells by column: a struct's fields are columns of their own (`child_n`). */
const cells = (row: Shp): Readonly<Record<string, unknown>> => ({
  ...row,
  child_n: row.child?.n ?? null,
})
const groups = [...new Set(shpRows.map(each => each.grp))].sort()

// Custom operations over the shaped columns: one of an integer, one of text.
const twice = Operation.define({
  id: 'shp.twice',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const width = Operation.define({
  id: 'shp.width',
  version: 1,
  args: [Schema.String],
  returns: Schema.Int,
})
const { piece } = OperationSql
const foreign = OperationSql.lowerings(
  // NULL where the double leaves the safe range, as evaluation refuses the result there.
  OperationSql.lowering(twice, {
    postgres: x => piece`(CASE WHEN abs(${x}) > 4503599627370495 THEN NULL ELSE ${x} * 2 END)`,
    sqlite: x => piece`(CASE WHEN abs(${x}) > 4503599627370495 THEN NULL ELSE ${x} * 2 END)`,
  }),
  OperationSql.lowering(width, {
    postgres: x => piece`length(${x})`,
    sqlite: x => piece`length(${x})`,
  }),
)
const implementations = Operation.implementations(
  'sql-shapes',
  Operation.implement(twice, n => n * 2),
  Operation.implement(width, text => text.length),
)

type Int =
  | { readonly op: 'dotted' | 'root' | 'value' | 'keyLen' | 'untaken' | 'held' }
  | { readonly op: 'add'; readonly left: Int; readonly right: Int }
  | { readonly op: 'twice'; readonly of: Int }
  | { readonly op: 'width' }
type Bool =
  | { readonly op: 'control'; readonly text: string }
  | { readonly op: 'dottedGt' | 'nullHas' | 'untakenIs' }
  | { readonly op: 'valueLt'; readonly bound: number }
  | { readonly op: 'gt'; readonly left: Int }
  | { readonly op: 'and' | 'or'; readonly left: Bool; readonly right: Bool }
  | { readonly op: 'not'; readonly of: Bool }

const int = (depth: number, calls: boolean): Int => {
  if (depth === 0 || random() < 0.3) {
    return pick<Int>([
      { op: 'dotted' },
      { op: 'root' },
      { op: 'value' },
      { op: 'keyLen' },
      { op: 'untaken' },
      { op: 'held' },
    ])
  }
  const op = pick(calls ? (['add', 'twice', 'width'] as const) : (['add'] as const))
  if (op === 'add') return { op, left: int(depth - 1, false), right: int(depth - 1, false) }
  if (op === 'width') return { op }
  return { op, of: int(depth - 1, false) }
}
const bool = (depth: number): Bool => {
  const leaves: ReadonlyArray<() => Bool> = [
    () => ({ op: 'control', text: pick(controls) }),
    () => ({ op: 'dottedGt' }),
    () => ({ op: 'nullHas' }),
    () => ({ op: 'untakenIs' }),
    () => ({ op: 'valueLt', bound: pick([0, 1, -1, MAX]) }),
    () => ({ op: 'gt', left: int(1, false) }),
  ]
  if (depth === 0) return pick(leaves)()
  return pick<() => Bool>([
    ...leaves,
    () => ({ op: 'and', left: bool(depth - 1), right: bool(depth - 1) }),
    () => ({ op: 'or', left: bool(depth - 1), right: bool(depth - 1) }),
    () => ({ op: 'not', of: bool(depth - 1) }),
  ])()
}

interface Columns<E> {
  readonly dotted: Expr.Expr<E, number | null>
  readonly root: Expr.Expr<E, number | null>
  readonly key: Expr.Expr<E, string | null>
  readonly value: Expr.Expr<E, number | null>
  readonly m: Expr.Expr<E, number | null>
  readonly nums: Expr.Expr<E, ReadonlyArray<number> | null>
}
/**
 * SQL writes no literal holding a NUL or past the safe range, so those come
 * from the columns: the untaken branches read `value`, which may be past the
 * range, or hold a control character; the null list is asked for `value`.
 */
const buildInt = <E>(term: Int, $: Columns<E>): Expr.Expr<E, number | null> => {
  switch (term.op) {
    case 'dotted':
      return $.dotted
    case 'root':
      return $.root
    case 'value':
      return $.value
    case 'keyLen':
      return Str.len($.key)
    case 'untaken':
      return Opt.getOrElse(Expr.when(Ord.gt($.m, 0), { then: $.value, else: Num.neg($.value) }), 0)
    case 'held':
      return Expr.when(Arr.has($.nums, $.value), { then: 1, else: 0 })
    case 'add':
      return Num.add(buildInt(term.left, $), buildInt(term.right, $))
    case 'twice':
      return twice(buildInt(term.of, $))
    case 'width':
      return width(Opt.getOrElse($.key, 'x'))
  }
}
const buildBool = <E>(term: Bool, $: Columns<E>): Expr.Expr<E, boolean | null> => {
  switch (term.op) {
    case 'control':
      return Eq.is($.key, term.text)
    case 'dottedGt':
      return Ord.gt($.dotted, $.root)
    case 'nullHas':
      return Arr.has($.nums, $.value)
    case 'untakenIs':
      return Eq.is(
        Opt.getOrElse(Expr.when(Ord.gt($.m, 0), { then: untakenText, else: $.key }), 'ab'),
        $.key,
      )
    case 'valueLt':
      return Ord.lt($.value, term.bound)
    case 'gt':
      return Ord.gt(buildInt(term.left, $), 0)
    case 'and':
      return Bool.and(buildBool(term.left, $), buildBool(term.right, $))
    case 'or':
      return Bool.or(buildBool(term.left, $), buildBool(term.right, $))
    case 'not':
      return Bool.not(buildBool(term.of, $))
  }
}

const ints = Array.from({ length: 30 }, () => int(3, true))
const bools = Array.from({ length: 30 }, () => bool(2))
const { state: s } = Path.forEnv({ state: Shp })
const columnsOf = <E>(row: Path.PathAccessor<E, Shp>): Columns<E> => ({
  dotted: row[dotted],
  root: row[root],
  key: row.key,
  value: row.value,
  m: row.m,
  nums: row.nums,
})
type X<A> = Expr.Expr<{ readonly state: Shp }, A>
/**
 * Membership and text equality over the shapes #709 found: a literal union
 * folded by its column's collation, a lone surrogate in a list, an infinite
 * needle, and a boolean needle a call computes.
 */
const listedBools: ReadonlyArray<X<boolean | null>> = [
  Eq.in(s.tag, ['A']),
  Eq.among(s.tag, ['a']),
  Eq.is(s.tag, 'A'),
  Bool.not(Eq.in(s.tag, ['a'])),
  Arr.has(s.strs, '�'),
  Arr.has(s.strs, 'a�b'),
  Bool.not(Arr.has(s.strs, '￾')),
  Arr.has(s.nums, s.f),
  Bool.not(Arr.has(s.nums, s.f)),
  Arr.has(s.flags, Opt.getOrElse(s.flag, false)),
  Bool.not(Arr.has(s.flags, Opt.getOrElse(s.flag, true))),
]
/**
 * A negated literal beside an integer at the safe edge: evaluation refuses the
 * product there, and Postgres must answer NULL, not raise "bigint out of range".
 */
const negatedInts: ReadonlyArray<X<number | null>> = [
  Num.mul(s.edge, Num.neg(4000)),
  Num.mul(Num.mul(s.edge, Num.neg(1)), s.edge),
  Num.add(s.edge, Num.neg(1)),
  Num.sub(s.edge, Num.neg(5)),
]
const negatedBools: ReadonlyArray<X<boolean | null>> = [Ord.lt(Num.mul(s.edge, Num.neg(4000)), 0)]
const negatedTerms: ReadonlyArray<X<unknown>> = [...negatedInts, ...negatedBools]
/** A product of tiny doubles, a literal past 32 bits beside an `INTEGER` column, and a negated literal beside an integer at the safe edge. */
const shapedInts: ReadonlyArray<X<number | null>> = [
  Num.mul(s.tiny, s.tiny),
  Num.mul(s.tiny, 0.5),
  Num.rem(s.narrow, wide),
  ...negatedInts,
]
const shapedBools: ReadonlyArray<X<boolean | null>> = [
  Ord.gt(Num.mul(s.tiny, s.tiny), 0),
  Ord.lt(s.narrow, wide),
  Eq.in(s.narrow, [wide, 1]),
  ...negatedBools,
]
/** Conditionals whose arms differ in kind, which the lowerings refuse by name. */
const [seven, sevenText] = shapes.mixedArms.arms
const mixedTerms: ReadonlyArray<X<unknown>> = [
  Expr.when(s.flag, { then: seven, else: sevenText }),
  Expr.matchOrElse(s.tag, { a: seven }, sevenText),
]
/** A struct read whole, which a flattened table has no column for: refused by name (#710). */
const structTerms: ReadonlyArray<X<unknown>> = [
  s.child,
  Expr.when(s.flag, { then: s.child, else: s.child }),
]
const structBools: ReadonlyArray<X<boolean | null>> = [Opt.isNone(s.child), Opt.isSome(s.child)]
const intTerms: ReadonlyArray<X<number | null>> = [
  ...ints.map(term => buildInt(term, columnsOf(s))),
  Expr.match(s.tag, { A: 1, a: 2 }),
  ...shapedInts,
]
const boolTerms: ReadonlyArray<X<boolean | null>> = [
  ...bools.map(term => buildBool(term, columnsOf(s))),
  ...listedBools,
  ...shapedBools,
  ...structBools,
]
const selected: ReadonlyArray<X<unknown>> = [
  ...intTerms,
  ...boolTerms,
  ...mixedTerms,
  ...structTerms,
]
// A step writes an int term where a bool term holds; half have no guard. No custom call: SQL
// refuses one in a write, which must test it for refusal.
const plainInts = Array.from({ length: 20 }, () => int(3, false))
const transitions = [
  ...plainInts.map((term, index) =>
    Transition.make({
      state: Shp,
      input: Schema.Struct({}),
      when: ({ state }) =>
        index % 2 === 0 ? Expr.lit(true) : buildBool(bools[index]!, columnsOf(state)),
      apply: ({ state }) => [Transition.set(state.r, buildInt(term, columnsOf(state)))],
    }),
  ),
  // A write under `child`, which refuses the step where it holds null: `r` is left as it was.
  Transition.make({
    state: Shp,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.child.n, 5), Transition.set(state.r, 1)],
  }),
]
const aggregatesOf = (term: Int) => ({
  min: Rows.min(Shp, $ => buildInt(term, columnsOf($))),
  max: Rows.max(Shp, $ => buildInt(term, columnsOf($))),
  count: Rows.count(Shp, $ => Ord.gt(buildInt(term, columnsOf($)), 0)),
})
const folds = ['min', 'max', 'count'] as const

const pgShp = pgTable('shp', {
  id: pgText('id').primaryKey(),
  grp: pgText('grp'),
  [dotted]: bigint(dotted, { mode: 'number' }),
  [root]: bigint(root, { mode: 'number' }),
  key: pgText('key'),
  value: bigint('value', { mode: 'number' }),
  m: bigint('m', { mode: 'number' }),
  nums: bigint('nums', { mode: 'number' }).array(),
  r: bigint('r', { mode: 'number' }),
  tag: pgText('tag'),
  strs: pgText('strs').array(),
  f: doublePrecision('f'),
  flag: boolean('flag'),
  flags: boolean('flags').array(),
  tiny: doublePrecision('tiny'),
  narrow: pgInteger('narrow'),
  edge: bigint('edge', { mode: 'number' }),
  child_n: bigint('child_n', { mode: 'number' }),
})
const sqliteShp = sqliteTable('shp', {
  id: sqliteText('id').primaryKey(),
  grp: sqliteText('grp'),
  [dotted]: integer(dotted),
  [root]: integer(root),
  key: sqliteText('key'),
  value: integer('value'),
  m: integer('m'),
  nums: sqliteText('nums'),
  r: integer('r'),
  tag: sqliteText('tag'),
  strs: sqliteText('strs'),
  f: real('f'),
  flag: integer('flag', { mode: 'boolean' }),
  flags: sqliteText('flags'),
  tiny: real('tiny'),
  narrow: integer('narrow'),
  edge: integer('edge'),
  child_n: integer('child_n'),
})
const columns: ReadonlyArray<readonly [name: string, postgres: string, sqlite: string]> = [
  ['id', 'TEXT PRIMARY KEY', 'TEXT PRIMARY KEY'],
  ['grp', 'TEXT', 'TEXT'],
  [dotted, 'BIGINT', 'INTEGER'],
  [root, 'BIGINT', 'INTEGER'],
  ['key', 'TEXT', 'TEXT'],
  ['value', 'BIGINT', 'INTEGER'],
  ['m', 'BIGINT', 'INTEGER'],
  ['nums', 'BIGINT[]', 'TEXT'],
  ['r', 'BIGINT', 'INTEGER'],
  // A column may declare a collation that folds what evaluation tells apart.
  ['tag', 'TEXT', 'TEXT COLLATE NOCASE'],
  ['strs', 'TEXT[]', 'TEXT'],
  ['f', 'DOUBLE PRECISION', 'REAL'],
  ['flag', 'BOOLEAN', 'INTEGER'],
  ['flags', 'BOOLEAN[]', 'TEXT'],
  ['tiny', 'DOUBLE PRECISION', 'REAL'],
  // A 32-bit column on Postgres, which types a bare parameter beside it as `integer`.
  ['narrow', 'INTEGER', 'INTEGER'],
  ['edge', 'BIGINT', 'INTEGER'],
  ['child_n', 'BIGINT', 'INTEGER'],
]

let pg: PGlite
let db: DatabaseSync
const sqliteParameter = (value: unknown): SQLInputValue => {
  if (typeof value === 'object' && value !== null) return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`SQLite is bound ${typeof value}`)
}
const all = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : (() => {
        // An integer past the safe range comes back as a bigint, which `read` turns into a number.
        const statement = db.prepare(text)
        statement.setReadBigInts(true)
        return statement.all(...params.map(sqliteParameter))
      })()
beforeAll(async () => {
  pg = await PGlite.create()
  db = new DatabaseSync(':memory:')
  const create = (type: (column: (typeof columns)[number]) => string) =>
    `CREATE TABLE "shp" (${columns.map(column => `"${column[0]}" ${type(column)}`).join(', ')})`
  await pg.exec(create(([, postgres]) => postgres))
  db.exec(create(([, , sqlite]) => sqlite))
}, 60_000)
afterAll(async () => {
  await pg.close()
  db.close()
})
const reset = async (dialect: Sql.SqlDialect) => {
  await all(dialect, `DELETE FROM "shp"`, [])
  for (const each of shpRows) {
    const values = columns.map(([name]) => cells(each)[name])
    await all(
      dialect,
      `INSERT INTO "shp" VALUES (${values.map((_, index) => (dialect === 'postgres' ? `$${index + 1}` : '?')).join(', ')})`,
      values,
    )
  }
}
/** A selected value as evaluation's `like` reads: SQLite's 1 and 0 as booleans where it is one. */
const read = (raw: unknown, like: unknown) => {
  const value = typeof raw === 'bigint' || typeof raw === 'number' ? Number(raw) + 0 : raw
  return typeof like === 'boolean' && (value === 1 || value === 0) ? value === 1 : value
}
const options = { foreign: implementations }
const evaluated = (expr: X<unknown>, row: Shp) => Expr.evalResult(expr, { state: row }, options)
/**
 * Whether evaluation refuses `expr` on some row, so a database error is its
 * answer; not for the negated-literal terms, which must answer NULL.
 */
const refusedSomewhere = (expr: X<unknown>) =>
  !negatedTerms.includes(expr) && shpRows.some(row => Result.isFailure(evaluated(expr, row)))
/** The rows of `query`, or none where the database raised an error. */
const rowsOf = async (query: () => Promise<ReadonlyArray<Record<string, unknown>>>) => {
  try {
    return Option.some(await query())
  } catch {
    return Option.none()
  }
}

const dialects = ['postgres', 'sqlite'] as const

describe(`SQL over row 78's shapes (seed ${seed})`, { timeout: 60_000 }, () => {
  it.each(dialects.flatMap(dialect => selected.map((_, index) => [dialect, index] as const)))(
    '%s, Sql.toValue of term %i',
    async (dialect, index) => {
      const expr = selected[index]!
      const lowered = Sql.toValue(expr, { dialect, rowPrefix: s, foreign })
      if (Result.isFailure(lowered)) return
      await reset(dialect)
      const found = await rowsOf(() =>
        all(
          dialect,
          `SELECT ${lowered.success.text} AS "v" FROM "shp" ORDER BY "id"`,
          lowered.success.params,
        ),
      )
      Option.match(found, {
        onNone: () => expect(refusedSomewhere(expr), Expr.show(expr)).toBe(true),
        onSome: rows => {
          const expected = shpRows.map(row => Result.getOrNull(evaluated(expr, row)))
          expect(
            rows.map((each, at) => read(each['v'], expected[at])),
            Expr.show(expr),
          ).toEqual(expected)
        },
      })
    },
  )

  const held = (expr: X<boolean | null>) =>
    shpRows.filter(row => Result.getOrNull(evaluated(expr, row)) === true).map(row => row.id)
  it.each(
    dialects.flatMap(dialect =>
      (['text', 'drizzle'] as const).flatMap(how =>
        boolTerms.map((_, index) => [dialect, how, index] as const),
      ),
    ),
  )('%s, %s, the rows predicate %i keeps', async (dialect, how, index) => {
    const expr = boolTerms[index]!
    await reset(dialect)
    const query = (): Option.Option<() => Promise<ReadonlyArray<Record<string, unknown>>>> => {
      if (how === 'text') {
        return Option.map(
          Result.getSuccess(Sql.toWhere(expr, { dialect, rowPrefix: s, foreign })),
          where => () =>
            all(dialect, `SELECT "id" FROM "shp" WHERE ${where.text} ORDER BY "id"`, where.params),
        )
      }
      if (dialect === 'postgres') {
        return Option.map(
          Result.getSuccess(Drizzle.toWhere(expr, pgShp, { rowPrefix: s, foreign })),
          where => () =>
            drizzlePg({ client: pg })
              .select({ id: pgShp.id })
              .from(pgShp)
              .where(where)
              .orderBy(pgShp.id),
        )
      }
      return Option.map(
        Result.getSuccess(Drizzle.toWhere(expr, sqliteShp, { dialect, rowPrefix: s, foreign })),
        where => () =>
          drizzleSqlite({ client: db })
            .select({ id: sqliteShp.id })
            .from(sqliteShp)
            .where(where)
            .orderBy(sqliteShp.id),
      )
    }
    const run = query()
    if (Option.isNone(run)) return
    Option.match(await rowsOf(run.value), {
      onNone: () => expect(refusedSomewhere(expr), Expr.show(expr)).toBe(true),
      onSome: rows =>
        expect(
          rows.map(each => each['id']),
          Expr.show(expr),
        ).toEqual(held(expr)),
    })
  })

  it.each(
    dialects.flatMap(dialect =>
      (['text', 'drizzle'] as const).flatMap(how =>
        transitions.map((_, index) => [dialect, how, index] as const),
      ),
    ),
  )('%s, %s, step %i', async (dialect, how, index) => {
    const transition = transitions[index]!
    await reset(dialect)
    const run = async (): Promise<boolean> => {
      if (how === 'text') {
        const built = Sql.toUpdate('shp', transition, {}, { dialect })
        if (Result.isFailure(built)) return false
        await all(dialect, built.success.text, built.success.params)
        return true
      }
      if (dialect === 'postgres') {
        const built = Drizzle.toUpdate(transition, {}, pgShp)
        if (Result.isFailure(built)) return false
        await drizzlePg({ client: pg })
          .update(pgShp)
          .set(built.success.set)
          .where(built.success.where)
        return true
      }
      const built = Drizzle.toUpdate(transition, {}, sqliteShp, { dialect })
      if (Result.isFailure(built)) return false
      await drizzleSqlite({ client: db })
        .update(sqliteShp)
        .set(built.success.set)
        .where(built.success.where)
      return true
    }
    const outcomes = shpRows.map(row => Transition.run(transition, row, {}))
    let ran: boolean
    try {
      ran = await run()
    } catch {
      // An error the database raises stands for a refusal only where some row's step refuses.
      expect(outcomes.some(Result.isFailure)).toBe(true)
      return
    }
    if (!ran) return
    const found = await all(dialect, `SELECT "r" FROM "shp" ORDER BY "id"`, [])
    expect(found.map(each => read(each['r'], 0))).toEqual(
      outcomes.map((outcome, at) =>
        Result.match(outcome, { onSuccess: next => next.r, onFailure: () => shpRows[at]!.r }),
      ),
    )
  })

  it.each(dialects.flatMap(dialect => plainInts.map((_, index) => [dialect, index] as const)))(
    '%s, every aggregate of term %i, by group',
    async (dialect, index) => {
      const aggregates = aggregatesOf(plainInts[index]!)
      await reset(dialect)
      for (const fold of folds) {
        const lowered = RowsSql.toSql(aggregates[fold], { dialect })
        if (Result.isFailure(lowered)) continue
        const { value, refused } = lowered.success
        const flag = Option.getOrElse(refused, () => ({ text: 'FALSE', params: [] }))
        const expected = groups.map(group => {
          try {
            const answer = Rows.evaluate(
              aggregates[fold],
              shpRows.filter(each => each.grp === group),
            )
            return {
              group,
              value: Option.isOption(answer) ? Option.getOrNull(answer) : answer,
              refused: false,
            }
          } catch {
            return { group, value: null, refused: true }
          }
        })
        const found = await rowsOf(() =>
          all(
            dialect,
            `SELECT "grp", ${value.text} AS "v", ${flag.text} AS "r" FROM "shp" GROUP BY "grp" ORDER BY "grp"`,
            [...value.params, ...flag.params],
          ),
        )
        Option.match(found, {
          onNone: () =>
            expect(
              expected.some(each => each.refused),
              fold,
            ).toBe(true),
          onSome: rows =>
            expect(
              rows.map(each => ({
                group: each['grp'],
                value: read(each['v'], 0),
                refused: read(each['r'], true),
              })),
              fold,
            ).toEqual(expected),
        })
      }
    },
  )

  /**
   * Row 78's shapes this sweep draws, counted per lowered term and row it is
   * asked over; SQL writes no literal holding a NUL or past the safe range, so
   * those come from the rows. A list of lists and the calendar's ends are `sql-parity-rows`'s
   * json_each sweep; a list write lowers to no SQL, so a literal read back
   * does not apply; and SQL reads no Schema, so a broken rule does not either.
   */
  it("draws row 78's shapes into the terms and the rows they read", () => {
    const sqlShapes: ReadonlyArray<Shape> = [
      shapes.delimiterKey,
      shapes.targetColumn,
      shapes.controlText,
      shapes.pastSafeRange,
      shapes.nullContainer,
      shapes.untakenBranch,
    ]
    // The membership terms are selected and filter rows; no step or custom call reads them.
    const listShapes = [
      shapes.caseOnlyLiterals,
      shapes.loneSurrogate,
      shapes.nonFiniteNeedle,
      shapes.computedBooleanNeedle,
    ]
    const pastRange = (row: Shp) => row.value !== null && pastSafe.includes(row.value)
    const controlKey = (row: Shp) => row.key !== null && controls.includes(row.key)
    const loneSurrogates: ReadonlyArray<string> = shapes.loneSurrogate.values
    const nonFinite: ReadonlyArray<number> = shapes.nonFiniteNeedle.values
    /** `asked`: the fields each lowered term (or step, its guard and writes) reads. */
    const counted = (asked: ReadonlyArray<ReadonlyArray<string>>, applies = sqlShapes) => {
      const drawn = shapeCounts(applies)
      for (const reads of asked) {
        for (const row of shpRows) {
          if (reads.includes('tag')) drawn.drew(shapes.caseOnlyLiterals)
          if (reads.includes('strs') && row.strs?.some(each => loneSurrogates.includes(each))) {
            drawn.drew(shapes.loneSurrogate)
          }
          if (reads.includes('f') && row.f !== null && nonFinite.includes(row.f)) {
            drawn.drew(shapes.nonFiniteNeedle)
          }
          if (reads.includes('flags') && reads.includes('flag') && row.flag === null) {
            drawn.drew(shapes.computedBooleanNeedle)
          }
          if (reads.includes(dotted) || reads.includes(root)) drawn.drew(shapes.delimiterKey)
          if (reads.includes('key') || reads.includes('value')) drawn.drew(shapes.targetColumn)
          if (reads.includes('key') && controlKey(row)) drawn.drew(shapes.controlText)
          if (reads.includes('value') && pastRange(row)) drawn.drew(shapes.pastSafeRange)
          if (reads.includes('nums') && row.nums === null && pastRange(row)) {
            drawn.drew(shapes.nullContainer)
          }
          if (reads.includes('m') && row.m === null && (pastRange(row) || controlKey(row))) {
            drawn.drew(shapes.untakenBranch)
          }
          if (reads.includes('tiny') && row.tiny !== null && tinies.includes(row.tiny)) {
            drawn.drew(shapes.tinyFloat)
          }
          if (reads.includes('narrow')) drawn.drew(shapes.narrowColumn)
          if (reads.includes('edge') && row.edge !== null && edges.includes(row.edge)) {
            drawn.drew(shapes.negatedFactor)
          }
          if (reads.includes('child.n') && row.child === null) drawn.drew(shapes.nullParent)
        }
      }
      return drawn
    }
    const selects = (expr: X<unknown>) =>
      Result.isSuccess(Sql.toValue(expr, { dialect: 'sqlite', rowPrefix: s, foreign }))
    const readsOf = (expr: X<unknown>) => fieldsRead(expr.node)
    // Each kind of term counted where its reader lowers it.
    for (const [name, asked] of [
      ['selected', selected.filter(selects).map(readsOf)],
      [
        'predicates',
        boolTerms
          .filter(expr =>
            Result.isSuccess(
              Drizzle.toWhere(expr, sqliteShp, { dialect: 'sqlite', rowPrefix: s, foreign }),
            ),
          )
          .map(readsOf),
      ],
      [
        'written',
        transitions
          .filter(transition =>
            Result.isSuccess(Sql.toUpdate('shp', transition, {}, { dialect: 'sqlite' })),
          )
          .map(transition => [
            ...fieldsRead(transition.when.node),
            ...transition.writes.flatMap(write => fieldsRead(write.value.node)),
            // The field a write lands in, whose parent may hold null.
            ...transition.writes.map(write => write.target.join('.')),
          ]),
      ],
      [
        'called',
        selected.filter(expr => /shp\./.test(Expr.show(expr)) && selects(expr)).map(readsOf),
      ],
    ] as const) {
      const drawn = counted(
        asked,
        name === 'selected' || name === 'predicates'
          ? [
              ...sqlShapes,
              ...listShapes,
              shapes.tinyFloat,
              shapes.narrowColumn,
              shapes.negatedFactor,
            ]
          : name === 'written'
            ? [...sqlShapes, shapes.nullParent]
            : sqlShapes,
      )
      expect(drawn.missing(), `${name} ${JSON.stringify(drawn.report())}`).toEqual([])
    }
    // A conditional whose arms differ in kind is drawn among the selected terms, and refused.
    const mixed = shapeCounts([shapes.mixedArms])
    for (const expr of selected) {
      if (mixedTerms.includes(expr) && !selects(expr)) mixed.drew(shapes.mixedArms)
    }
    expect(mixed.missing()).toEqual([])
    // A struct read whole is drawn among them too, and refused by name.
    const whole = shapeCounts([shapes.structRead])
    for (const expr of selected) {
      if (structTerms.includes(expr) && !selects(expr)) whole.drew(shapes.structRead)
    }
    expect(whole.missing()).toEqual([])
  })

  it('lowers most terms, and generates refused, null and answered ones', () => {
    for (const dialect of dialects) {
      const lowered = selected.filter(expr =>
        Result.isSuccess(Sql.toValue(expr, { dialect, rowPrefix: s, foreign })),
      )
      expect(lowered.length, dialect).toBeGreaterThanOrEqual(40)
      const wheres = boolTerms.filter(expr =>
        Result.isSuccess(
          dialect === 'postgres'
            ? Drizzle.toWhere(expr, pgShp, { rowPrefix: s, foreign })
            : Drizzle.toWhere(expr, sqliteShp, { dialect, rowPrefix: s, foreign }),
        ),
      )
      expect(wheres.length, dialect).toBeGreaterThanOrEqual(15)
      const steps = transitions.filter(transition =>
        Result.isSuccess(Sql.toUpdate('shp', transition, {}, { dialect })),
      )
      expect(steps.length, dialect).toBeGreaterThanOrEqual(10)
    }
    const outcomes = selected.flatMap(expr =>
      shpRows.map(row =>
        Result.match(evaluated(expr, row), {
          onSuccess: answer => (answer === null ? 'null' : 'value'),
          onFailure: () => 'refused',
        }),
      ),
    )
    for (const outcome of ['null', 'value', 'refused']) {
      expect(outcomes.filter(each => each === outcome).length, outcome).toBeGreaterThan(30)
    }
  })
})
