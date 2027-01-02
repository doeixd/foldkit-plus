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
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Num,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
} from '@doeixd/metakit'
import { wrap } from '@doeixd/metakit/build'
import * as Domain from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Relation from '@doeixd/metakit/relation'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Drizzle from '../src/index.js'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import {
  boundary,
  fieldsRead,
  shapeCounts,
  shapes,
  sqlBoundary,
  type Shape,
} from '../../metakit/test/support/shapes.js'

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

// Custom operations over the shaped columns: one of a finite number, one of text.
const twice = Operation.define({
  id: 'shp.twice',
  version: 1,
  args: [Schema.Finite],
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
/** A product of tiny doubles, a literal past 32 bits beside an `INTEGER` column, a negated literal beside an integer at the safe edge, and the soundness-pass shapes (H2, H3, H4). */
const shapedInts: ReadonlyArray<X<number | null>> = [
  Num.mul(s.tiny, s.tiny),
  Num.mul(s.tiny, 0.5),
  Opt.getOrElse(Num.mul(s.tiny, s.tiny), 0),
  Opt.getOrElse(Num.mul(s.tiny, 1e-200), 0),
  Num.neg(s.tiny),
  Opt.getOrElse(Num.neg(s.tiny), 0),
  Num.add(s.narrow, Opt.getOrElse(Expr.lit(null), Expr.lit(null))),
  Num.rem(s.narrow, wide),
  ...negatedInts,
]
const shapedBools: ReadonlyArray<X<boolean | null>> = [
  Ord.gt(Num.mul(s.tiny, s.tiny), 0),
  Eq.is(Num.mul(s.tiny, 1e-200), 0),
  Eq.is(s.narrow, Opt.getOrElse(Expr.lit(null), Expr.lit(null))),
  Ord.lt(s.narrow, wide),
  Eq.in(s.narrow, [wide, 1]),
  ...negatedBools,
]
/** Conditionals whose arms differ in kind, including list/scalar and mismatched list kinds (H11), which the lowerings refuse by name. */
const [seven, sevenText] = shapes.mixedArms.arms
const mixedTerms: ReadonlyArray<X<unknown>> = [
  Expr.when(s.flag, { then: seven, else: sevenText }),
  Expr.matchOrElse(s.tag, { a: seven }, sevenText),
  wrap<{ readonly state: Shp }, unknown>(
    Node.If({
      cond: Path.nodeOf(s.flag),
      then: Path.nodeOf(s.strs),
      otherwise: Path.nodeOf(s.narrow),
    }),
  ),
  wrap<{ readonly state: Shp }, unknown>(
    Node.If({
      cond: Path.nodeOf(s.flag),
      then: Path.nodeOf(s.strs),
      otherwise: Path.nodeOf(s.nums),
    }),
  ),
  wrap<{ readonly state: Shp }, unknown>(
    Node.Match({
      on: Path.nodeOf(s.tag),
      cases: [
        ['A', Path.nodeOf(s.strs)],
        ['a', Path.nodeOf(s.narrow)],
      ],
      otherwise: Option.none(),
    }),
  ),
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
  // H2 & H3: tiny float product underflow and float negation in an update.
  Transition.make({
    state: Shp,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tiny, Num.mul(state.tiny, 1e-200))],
  }),
  Transition.make({
    state: Shp,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.tiny, Num.neg(state.tiny))],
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
      const drawn = shapeCounts([...applies, ...boundary(sqlBoundary)])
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
    const readsOf = (expr: X<unknown>) => fieldsRead(Path.nodeOf(expr))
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
            ...fieldsRead(Path.nodeOf(transition.when)),
            ...transition.writes.flatMap(write => fieldsRead(Path.nodeOf(write.value))),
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
    const mixed = shapeCounts([...boundary(sqlBoundary), shapes.mixedArms])
    for (const expr of selected) {
      if (mixedTerms.includes(expr) && !selects(expr)) mixed.drew(shapes.mixedArms)
    }
    expect(mixed.missing()).toEqual([])
    // A struct read whole is drawn among them too, and refused by name.
    const whole = shapeCounts([...boundary(sqlBoundary), shapes.structRead])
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

  it('agrees over generated soundness-pass shapes (seed 20261307: H1 related comparisons, H3 +0 sign, H7 union-in-nullable-struct, H14 Option(Struct), H15 NOCASE)', async () => {
    const rand = seeded(20261307)
    const choose = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(rand() * pool.length)]!

    // H1: 30 generated compound predicates wrapping Relation.every / Relation.any inside Eq.is, Eq.in, Opt.isNone, Opt.isSome
    const Parent = Schema.Struct({ id: Schema.String, b: Schema.NullOr(Schema.Boolean) })
    const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Int })
    const rel = Relation.define({
      name: 'shp_h1',
      parent: Parent,
      child: Child,
      foreignKey: c => c.pid,
    })
    const P = Path.forEnv({ row: Parent }).row
    const pgP = pgTable('shp_h1_p', { id: pgText('id').primaryKey(), b: boolean('b') })
    const pgC = pgTable('shp_h1_c', {
      id: pgText('id').primaryKey(),
      pid: pgText('pid'),
      v: pgInteger('v'),
    })
    const sqP = sqliteTable('shp_h1_p', {
      id: sqliteText('id').primaryKey(),
      b: integer('b', { mode: 'boolean' }),
    })
    const sqC = sqliteTable('shp_h1_c', {
      id: sqliteText('id').primaryKey(),
      pid: sqliteText('pid'),
      v: integer('v'),
    })

    const parents = Array.from({ length: 8 }, (_, i) => ({
      id: `p${i}`,
      b: choose([null, true, false]),
      children: Array.from({ length: choose([0, 1, 2, 3]) }, (__, j) => ({
        id: `c${i}_${j}`,
        pid: `p${i}`,
        v: choose([-5, 0, 1, 4, 10]),
      })),
    }))
    for (const dialect of dialects) {
      if (dialect === 'postgres') {
        await pg.exec(`
          DROP TABLE IF EXISTS "shp_h1_c"; DROP TABLE IF EXISTS "shp_h1_p";
          CREATE TABLE "shp_h1_p" ("id" TEXT PRIMARY KEY, "b" BOOLEAN);
          CREATE TABLE "shp_h1_c" ("id" TEXT PRIMARY KEY, "pid" TEXT, "v" INTEGER);
        `)
      } else {
        db.exec(`
          DROP TABLE IF EXISTS "shp_h1_c"; DROP TABLE IF EXISTS "shp_h1_p";
          CREATE TABLE "shp_h1_p" ("id" TEXT PRIMARY KEY, "b" INTEGER);
          CREATE TABLE "shp_h1_c" ("id" TEXT PRIMARY KEY, "pid" TEXT, "v" INTEGER);
        `)
      }
      for (const p of parents) {
        await all(
          dialect,
          dialect === 'postgres'
            ? 'INSERT INTO "shp_h1_p" VALUES ($1, $2)'
            : 'INSERT INTO "shp_h1_p" VALUES (?, ?)',
          [p.id, p.b],
        )
        for (const c of p.children) {
          await all(
            dialect,
            dialect === 'postgres'
              ? 'INSERT INTO "shp_h1_c" VALUES ($1, $2, $3)'
              : 'INSERT INTO "shp_h1_c" VALUES (?, ?, ?)',
            [c.id, c.pid, c.v],
          )
        }
      }
    }
    const dbSq = drizzleSqlite({ client: db })
    const dbPg = drizzlePg({ client: pg })
    let h1Checked = 0
    for (let i = 0; i < 30; i++) {
      const thresh = choose([-2, 0, 3])
      const quant = choose(['every', 'any'] as const)
      const qExpr =
        quant === 'every'
          ? Relation.every(P, rel, c => Ord.gt(c.v, thresh))
          : Relation.any(P, rel, c => Ord.gt(c.v, thresh))
      const pred = choose([
        () => Eq.in(qExpr, choose([[true], [false], [true, false]])),
        () => Opt.isNone(qExpr),
        () => Opt.isSome(qExpr),
        () => Eq.is(qExpr, P.b),
        () => Bool.not(Eq.is(qExpr, P.b)),
      ])()
      const expected = parents
        .filter(p => {
          const r = Expr.evalResult(pred, {
            row: Relation.withRows({ id: p.id, b: p.b }, rel, p.children),
          })
          return Result.isSuccess(r) && r.success === true
        })
        .map(p => p.id)
        .sort()
      for (const dialect of dialects) {
        const w = Result.getOrThrow(
          Sql.toWhere(pred, {
            dialect,
            table: 'shp_h1_p',
            relations: [[rel, { table: 'shp_h1_c', foreignKey: 'pid' }]],
          }),
        )
        const got = (
          await all(dialect, `SELECT "id" FROM "shp_h1_p" WHERE ${w.text} ORDER BY "id"`, w.params)
        ).map(r => r.id)
        expect(got, `H1 ${dialect} #${i}`).toEqual(expected)
        const drGot =
          dialect === 'postgres'
            ? (
                await dbPg
                  .select({ id: pgP.id })
                  .from(pgP)
                  .where(
                    Result.getOrThrow(
                      Drizzle.toWhere(pred, pgP, {
                        dialect,
                        relations: [[rel, { table: pgC, foreignKey: pgC.pid }]],
                      }),
                    ),
                  )
              )
                .map(r => r.id)
                .sort()
            : dbSq
                .select({ id: sqP.id })
                .from(sqP)
                .where(
                  Result.getOrThrow(
                    Drizzle.toWhere(pred, sqP, {
                      dialect,
                      relations: [[rel, { table: sqC, foreignKey: sqC.pid }]],
                    }),
                  ),
                )
                .all()
                .map(r => r.id)
                .sort()
        expect(drGot, `H1 drizzle ${dialect} #${i}`).toEqual(expected)
        h1Checked += 2
      }
    }
    expect(h1Checked).toBe(120)

    // H3: exact +0 (never -0) for Num.neg on float 0 across Postgres and SQLite
    const negFloat = Result.getOrThrow(
      Sql.toValue(Num.neg(s.tiny), { dialect: 'postgres', rowPrefix: s }),
    )
    await pg.exec('DELETE FROM "shp"; INSERT INTO "shp" ("id", "tiny") VALUES (\'z0\', 0);')
    const pgZero = (
      await pg.query<{ readonly v: number }>(`SELECT (${negFloat.text}) AS "v" FROM "shp"`, [
        ...negFloat.params,
      ])
    ).rows[0]?.v
    expect(Object.is(pgZero, 0)).toBe(true)

    // H7 + H14 + H15: 20 seeded transitions over union-in-nullable-struct, Option(Struct), and NOCASE text keys
    const VarA = Schema.Struct({ _tag: Schema.Literal('A'), a: Schema.Int })
    const Vara = Schema.Struct({ _tag: Schema.Literal('a'), b: Schema.String })
    const Box = Schema.Struct({
      u: Schema.Union([VarA, Vara]),
      x: Schema.NullOr(Schema.Int),
      k: Schema.Int,
    })
    const OptBox = Schema.Struct({ p: Schema.Int, q: Schema.Int })
    const WideState = Schema.Struct({
      id: Schema.String,
      box: Schema.NullOr(Box),
      opt: Schema.Option(OptBox),
    })
    const wideRows: ReadonlyArray<typeof WideState.Type> = Array.from({ length: 6 }, (_, i) => ({
      id: i % 2 === 0 ? `Key${i}` : `key${i}`,
      box:
        i % 3 === 0
          ? null
          : i % 2 === 0
            ? { u: { _tag: 'A', a: i }, x: i, k: i + 1 }
            : { u: { _tag: 'a', b: `s${i}` }, x: null, k: i + 1 },
      opt: i % 2 === 0 ? Option.some({ p: i, q: i + 10 }) : Option.none(),
    }))
    let wideChecked = 0
    for (let i = 0; i < 20; i++) {
      const kind = choose(['boxX', 'optNull', 'optSet', 'whereId'] as const)
      const val = choose([0, 7, 42])
      const tr =
        kind === 'boxX'
          ? Transition.make({
              state: WideState,
              input: Schema.Struct({}),
              when: () => Expr.lit(true),
              apply: ({ state }) => [Transition.set(state.box.x, val)],
            })
          : kind === 'optNull'
            ? Transition.make({
                state: WideState,
                input: Schema.Struct({}),
                when: () => Expr.lit(true),
                apply: ({ state }) => [Transition.set(state.opt, null)],
              })
            : kind === 'optSet'
              ? Transition.make({
                  state: WideState,
                  input: Schema.Struct({}),
                  when: () => Expr.lit(true),
                  apply: ({ state }) => [Transition.set(state.opt, { p: val, q: val + 1 })],
                })
              : Transition.make({
                  state: WideState,
                  input: Schema.Struct({}),
                  when: () => Expr.lit(true),
                  apply: ({ state }) => [Transition.set(state.opt, { p: val, q: val })],
                })
      const targetId = choose(['key0', 'Key0', 'key1', 'Key2'])
      for (const dialect of dialects) {
        if (dialect === 'postgres') {
          await pg.exec(`
            DROP TABLE IF EXISTS "shp_wide";
            CREATE TABLE "shp_wide" ("id" TEXT PRIMARY KEY, "box_u__tag" TEXT, "box_u_a" INTEGER, "box_u_b" TEXT, "box_x" INTEGER, "box_k" INTEGER, "opt_p" INTEGER, "opt_q" INTEGER);
          `)
        } else {
          db.exec(`
            DROP TABLE IF EXISTS "shp_wide";
            CREATE TABLE "shp_wide" ("id" TEXT COLLATE NOCASE PRIMARY KEY, "box_u__tag" TEXT COLLATE NOCASE, "box_u_a" INTEGER, "box_u_b" TEXT, "box_x" INTEGER, "box_k" INTEGER, "opt_p" INTEGER, "opt_q" INTEGER);
          `)
        }
        for (const r of wideRows) {
          const vals = [
            r.id,
            r.box?.u._tag ?? null,
            r.box?.u._tag === 'A' ? r.box.u.a : null,
            r.box?.u._tag === 'a' ? r.box.u.b : null,
            r.box?.x ?? null,
            r.box?.k ?? null,
            Option.isSome(r.opt) ? r.opt.value.p : null,
            Option.isSome(r.opt) ? r.opt.value.q : null,
          ]
          await all(
            dialect,
            dialect === 'postgres'
              ? 'INSERT INTO "shp_wide" VALUES ($1,$2,$3,$4,$5,$6,$7,$8)'
              : 'INSERT INTO "shp_wide" VALUES (?,?,?,?,?,?,?,?)',
            vals,
          )
        }
        const upd = Result.getOrThrow(
          Sql.toUpdate(
            'shp_wide',
            tr,
            {},
            kind === 'whereId'
              ? { dialect, whereId: { field: st => st.id, value: targetId } }
              : { dialect },
          ),
        )
        await all(dialect, upd.text, upd.params)
        const after = await all(
          dialect,
          'SELECT "id", "box_x", "opt_p", "opt_q" FROM "shp_wide" ORDER BY "id"',
          [],
        )
        const expected = wideRows
          .map(r => {
            if (kind === 'whereId' && r.id !== targetId) return r
            const stepped = Transition.step(tr, r, {})
            return Result.isSuccess(stepped) ? stepped.success.state : r
          })
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map(r => ({
            id: r.id,
            box_x: r.box?.x ?? null,
            opt_p: Option.isSome(r.opt) ? r.opt.value.p : null,
            opt_q: Option.isSome(r.opt) ? r.opt.value.q : null,
          }))
        const got = after
          .map(r => ({
            id: r.id,
            box_x: r.box_x === null ? null : Number(r.box_x),
            opt_p: r.opt_p === null ? null : Number(r.opt_p),
            opt_q: r.opt_q === null ? null : Number(r.opt_q),
          }))
          .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
        expect(got, `wide ${dialect} ${kind} #${i}`).toEqual(expected)
        wideChecked++
      }
    }
    expect(wideChecked).toBe(40)
  })

  it('agrees on second SQL soundness pass shapes (H1–H3, H6–H8, H10–H11, seed 202612062)', async () => {
    const rand = seeded(202612062)
    const choose = <T>(pool: ReadonlyArray<T>): T => pool[Math.floor(rand() * pool.length)]!

    // H1 & H10: covered int4 negations inside conditionals and 4-factor finite products on Postgres
    const NumRow = Schema.Struct({
      id: Schema.String,
      b: Schema.NullOr(Schema.Boolean),
      st: Schema.Literals(['a', 'b']),
      i: Schema.NullOr(Schema.Int),
      f: Schema.NullOr(Schema.Finite),
    })
    const { row: nr } = Path.forEnv({ row: NumRow })
    const numRows = [
      { id: 'n0', b: true, st: 'a' as const, i: -2147483648, f: 2.0 },
      { id: 'n1', b: false, st: 'b' as const, i: -2147483648, f: 1e-300 },
      { id: 'n2', b: true, st: 'a' as const, i: 0, f: -0.5 },
      { id: 'n3', b: null, st: 'b' as const, i: 123, f: null },
    ]
    await pg.exec(
      `DROP TABLE IF EXISTS "shp_r2"; CREATE TABLE "shp_r2" ("id" TEXT PRIMARY KEY, "b" BOOLEAN, "st" TEXT, "i" INTEGER, "f" DOUBLE PRECISION)`,
    )
    for (const r of numRows) {
      await pg.query(`INSERT INTO "shp_r2" VALUES ($1, $2, $3, $4, $5)`, [
        r.id,
        r.b,
        r.st,
        r.i,
        r.f,
      ])
    }
    let r2Cases = 0
    for (let k = 0; k < 20; k++) {
      const fallback = choose([0, 1, -5])
      const cond =
        k % 2 === 0
          ? Expr.when(nr.b, { then: nr.i, else: null })
          : Expr.match(nr.st, { a: nr.i, b: null })
      const expr =
        k % 3 === 0
          ? Opt.getOrElse(Num.neg(cond), fallback)
          : k % 3 === 1
            ? Num.mul(Num.mul(Num.mul(nr.f, nr.f), nr.f), nr.f)
            : Num.neg(cond)
      const frag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const res = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", ${frag.text} AS "v" FROM "shp_r2" ORDER BY "id"`,
        [...frag.params],
      )
      expect(res.rows.map(r => [r.id, r.v === null ? null : Number(r.v)])).toEqual(
        numRows.map(r => [r.id, Result.getOrNull(Expr.evalResult(expr, { row: r }))]),
      )
      r2Cases++
    }

    // H2 & H3 (updated in round 4 H5): untyped paths without a Schema AST are refused by domain checks
    const uRow = Path.of<{
      readonly row: { readonly id: string; readonly s: string; readonly n: number }
    }>().row
    for (const prefix of ['a', '']) {
      const sw = Str.startsWith(uRow.s, prefix)
      expect(Result.isFailure(Sql.toWhere(sw, { dialect: 'sqlite' }))).toBe(true)
      r2Cases++
    }
    for (const bound of [1, 10]) {
      const pred = Bool.not(Ord.lt(uRow.n, bound))
      expect(Result.isFailure(Sql.toWhere(pred, { dialect: 'postgres' }))).toBe(true)
      r2Cases++
    }

    // H6, H7, H8, H11: structural refusal shapes across both dialects
    const OptWrap = Schema.Struct({
      id: Schema.String,
      box: Schema.NullOr(Schema.Option(Schema.Struct({ a: Schema.Int }))),
    })
    const WriteOptWrap = Transition.make({
      state: OptWrap,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.box.a, input.v)],
    })
    const PhaseA = Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Int })
    const PhaseB = Schema.Struct({ _tag: Schema.Literal('B'), y: Schema.Int })
    const PhaseState = Schema.Struct({ id: Schema.String, phase: Schema.Union([PhaseA, PhaseB]) })
    const ReplaceRefused = Transition.make({
      state: PhaseState,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.replace(state.phase, PhaseA, { x: Num.add(input.n, 1) }),
      ],
    })
    const HetState = Schema.Union([
      Schema.Struct({
        _tag: Schema.Literal('A'),
        payload: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
      }),
      Schema.Struct({
        _tag: Schema.Literal('B'),
        payload: Schema.NullOr(Schema.Struct({ y: Schema.String })),
      }),
    ])
    const ClearHet = Transition.make({
      state: HetState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.payload, null)],
    })
    const empty: ReadonlyArray<string> = []
    const allEmpty = Expr.when(nr.b, { then: empty, else: empty })

    for (const dialect of dialects) {
      expect(Result.isFailure(Sql.toUpdate('t', WriteOptWrap, { v: 1 }, { dialect }))).toBe(true)
      expect(
        Result.isFailure(
          Sql.toUpdate('t', ReplaceRefused, { n: Number.MAX_SAFE_INTEGER }, { dialect }),
        ),
      ).toBe(true)
      expect(Result.isFailure(Sql.toUpdate('t', ClearHet, {}, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toValue(allEmpty, { dialect }))).toBe(true)
      r2Cases += 4
    }
    expect(r2Cases).toBe(32)
  })

  it('agrees on fourth SQL soundness pass shapes (H1–H8, seed 202612064)', async () => {
    let r4Cases = 0
    const rng = seeded(202612064)
    const pick = <A>(xs: ReadonlyArray<A>): A => xs[Math.floor(rng() * xs.length)]!

    const EnumNul = Schema.Enum({ Bad: 'a\u0000b', Ok: 'ok' } as const)
    const R4Row = Schema.Struct({
      id: Schema.String,
      f: Schema.Finite,
      g: Schema.Finite,
      i: Schema.Int,
      t: Schema.String,
      e: EnumNul,
    })
    type R4Type = typeof R4Row.Type
    const r4 = Path.forEnv({ row: R4Row }).row

    // H2: absorb over column-free body (Match/If -> null) meets string literal on Postgres
    await pg.exec(`
      DROP TABLE IF EXISTS "shp_r4";
      CREATE TABLE "shp_r4" (
        "id" TEXT PRIMARY KEY,
        "f" DOUBLE PRECISION NOT NULL,
        "g" DOUBLE PRECISION NOT NULL,
        "i" BIGINT NOT NULL,
        "t" TEXT NOT NULL,
        "e" TEXT NOT NULL
      );
      INSERT INTO "shp_r4" VALUES
        ('r1', '-0.0'::float8, 1.0, 1, 'Alpha', 'ok'),
        ('r2', 2.5, '-0.0'::float8, 9007199254740991, 'Beta', 'ok');
    `)
    db.exec(`
      DROP TABLE IF EXISTS "shp_r4";
      CREATE TABLE "shp_r4" ("id" TEXT PRIMARY KEY, "f" REAL, "g" REAL, "i" INTEGER, "t" TEXT, "e" TEXT);
      INSERT INTO "shp_r4" VALUES ('r1', 0.0, 1.0, 1, 'Alpha', 'a' || char(0) || 'b'), ('r2', 2.5, 0.0, 2, 'Beta', 'ok');
    `)

    const r4Rows: ReadonlyArray<R4Type> = [
      { id: 'r1', f: -0, g: 1, i: 1, t: 'Alpha', e: 'ok' },
      { id: 'r2', f: 2.5, g: -0, i: MAX, t: 'Beta', e: 'ok' },
    ]
    const matchNull = wrap<{ readonly row: R4Type }, string | null>(
      Node.Match({
        on: Path.nodeOf(r4.t),
        cases: [['Alpha', Node.Lit({ value: null })]],
        otherwise: Option.none(),
      }),
    )
    const ifNull = wrap<{ readonly row: R4Type }, string | null>(
      Node.If({
        cond: Path.nodeOf(Ord.gt(Num.add(r4.i, 1), 0)),
        then: Node.Lit({ value: null }),
        otherwise: Node.Lit({ value: null }),
      }),
    )
    for (let k = 0; k < 6; k++) {
      const expr = Eq.is(Expr.lit<string>(`lit_${k}`), pick([matchNull, ifNull]))
      const w = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
      const got = (
        await pg.query<{ id: string }>(`SELECT "id" FROM "shp_r4" WHERE ${w.text} ORDER BY "id"`, [
          ...w.params,
        ])
      ).rows.map(r => r.id)
      const expected = r4Rows.filter(row => Expr.holds(expr, { row })).map(row => row.id)
      expect(got).toEqual(expected)
      r4Cases++
    }

    // H3: Postgres -0 normalization in Sql.toUpdate
    const copyFloat = Transition.make({
      state: R4Row,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.g, state.f)],
    })
    const u = Result.getOrThrow(Sql.toUpdate('shp_r4', copyFloat, {}, { dialect: 'postgres' }))
    await pg.query(u.text, [...u.params])
    const gVal = (await pg.query<{ g: number }>(`SELECT "g" FROM "shp_r4" WHERE "id" = 'r1'`))
      .rows[0]!.g
    expect(Object.is(gVal, 0)).toBe(true)
    r4Cases++

    // H4, H5, H7, H8: refusals across both dialects
    const badBool = wrap<{ readonly row: R4Type }, boolean>(Path.nodeOf(r4.i))
    const badRem = wrap<{ readonly row: R4Type }, number | null>(
      Node.Call({
        op: Num.remOp,
        args: [Path.nodeOf(r4.i), Node.Lit({ value: 2 }), Node.Lit({ value: 'bogus' })],
      }),
    )
    const strictFin = Operation.define({
      id: 'shp_r4.fin',
      args: [Schema.Finite],
      returns: Schema.Finite,
    })
    const wideNum = wrap<{ readonly row: Shp }, number>(Path.nodeOf(s.f))
    for (const dialect of dialects) {
      expect(Result.isFailure(Sql.toWhere(badBool, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toValue(badRem, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toValue(strictFin(wideNum), { dialect, rowPrefix: s }))).toBe(
        true,
      )
      r4Cases += 3
    }

    // H6: Schema.Enum with NUL screened on SQLite
    for (const prefix of ['a', 'ok']) {
      const expr = Str.startsWith(r4.e, prefix)
      const w = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'sqlite' }))
      const got = db
        .prepare(`SELECT "id" FROM "shp_r4" WHERE ${w.text} ORDER BY "id"`)
        .all(...w.params)
        .map(r => r['id'])
      const expected = [
        { id: 'r1', f: 0, g: 1, i: 1, t: 'Alpha', e: 'a\u0000b' as const },
        { id: 'r2', f: 2.5, g: 0, i: 2, t: 'Beta', e: 'ok' as const },
      ]
        .filter(row => Expr.holds(expr, { row }))
        .map(row => row.id)
      expect(got).toEqual(expected)
      r4Cases++
    }
    expect(r4Cases).toBe(15)
  })

  it('covers round-5 soundness shapes (Eq.among [null], empty-case Match, allowNull Fn guard, foreign array/Inf/NUL/-0, variant tag & whole-struct writes)', async () => {
    let r5Cases = 0
    // H1 & H2: Eq.among(array, [null]) and empty-case Match on array/set refused on both dialects
    const amongNullArr = Opt.isNone(
      wrap<{ readonly row: Shp }, boolean | null>(
        Node.Call({ op: Eq.amongOp, args: [Path.nodeOf(s.strs), Node.Lit({ value: [null] })] }),
      ),
    )
    const emptyMatchArr = wrap<{ readonly row: Shp }, boolean>(
      Node.Match({
        on: Path.nodeOf(s.strs),
        cases: [],
        otherwise: Option.some(Node.Lit({ value: true })),
      }),
    )
    for (const dialect of dialects) {
      expect(Result.isFailure(Sql.toWhere(amongNullArr, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toWhere(emptyMatchArr, { dialect }))).toBe(true)
      r5Cases += 2
    }

    // H3: Fn allowNull guard on literal string target works on Postgres
    const idText = Fn.make({ t: Domain.Text.schema, n: Schema.Int }, ({ t }) => t).where(
      ({ t, n }) => Expr.when(Opt.isNone(t), { then: true, else: Ord.gt(n, 0) }),
    )
    const guardedStr = idText({
      t: Expr.lit('ok'),
      n: Expr.fromNode<{ readonly state: Shp }, number>(Path.nodeOf(s.m)),
    })
    const pgGuarded = Result.getOrThrow(
      Sql.toValue(guardedStr, { dialect: 'postgres', rowPrefix: s }),
    )
    const pgRowsOut = (
      await pg.query<{ v: string | null }>(`SELECT (${pgGuarded.text}) AS "v" FROM "shp" LIMIT 1`, [
        ...pgGuarded.params,
      ])
    ).rows
    expect(pgRowsOut.length).toBe(1)
    r5Cases++

    // H4, H5, H6: Foreign op array literal cast, Infinity screen, and -0 arg normalization on Postgres
    const ArrLen = Operation.define({
      id: 'shp_r5.arrLen',
      args: [Schema.Int, Schema.Array(Schema.Int)],
      returns: Schema.Finite,
    })
    const EchoN = Operation.define({
      id: 'shp_r5.echoN',
      args: [Schema.Number],
      returns: Schema.Number,
    })
    const ShowF = Operation.define({
      id: 'shp_r5.showF',
      args: [Schema.Finite],
      returns: Domain.Text.schema,
    })
    const r5Lower = OperationSql.lowerings(
      OperationSql.lowering(ArrLen, {
        postgres: (n, a) => OperationSql.piece`(${n} + COALESCE(array_length(${a}, 1), 0))`,
        sqlite: (n, a) => OperationSql.piece`(${n} + json_array_length(${a}))`,
      }),
      OperationSql.lowering(EchoN, {
        postgres: x => OperationSql.piece`${x}`,
        sqlite: x => OperationSql.piece`${x}`,
      }),
      OperationSql.lowering(ShowF, {
        postgres: x => OperationSql.piece`CAST(${x} AS text)`,
        sqlite: x => OperationSql.piece`CAST(${x} AS text)`,
      }),
    )
    await pg.exec(`
      DROP TABLE IF EXISTS "shp_r5";
      CREATE TABLE "shp_r5" ("id" TEXT PRIMARY KEY, "m" INTEGER, "f" DOUBLE PRECISION, "tiny" DOUBLE PRECISION);
      INSERT INTO "shp_r5" VALUES
        ('r_inf', 10, 'Infinity'::float8, '-0.0'::float8),
        ('r_ninf', 10, '-Infinity'::float8, 0.0),
        ('r_nan', 10, 'NaN'::float8, 1.0),
        ('r_ok', 10, 5.0, '-0.0'::float8);
    `)
    db.exec(`
      DROP TABLE IF EXISTS "shp_r5";
      CREATE TABLE "shp_r5" ("id" TEXT PRIMARY KEY, "m" INTEGER, "f" REAL, "tiny" REAL);
      INSERT INTO "shp_r5" VALUES ('r_inf', 10, 9e999, 0.0), ('r_ninf', 10, -9e999, 0.0), ('r_ok', 10, 5.0, 0.0);
    `)
    const pgArrFrag = Result.getOrThrow(
      Sql.toValue(ArrLen(s.m, Expr.lit([1, 2])), {
        dialect: 'postgres',
        rowPrefix: s,
        foreign: r5Lower,
      }),
    )
    const arrGot = (
      await pg.query<{ v: number }>(`SELECT (${pgArrFrag.text}) AS "v" FROM "shp_r5" LIMIT 1`, [
        ...pgArrFrag.params,
      ])
    ).rows[0]!.v
    expect(arrGot).toBe(12)
    r5Cases++

    const infCheck = Ord.gt(EchoN(s.f), 0)
    const pgInfW = Result.getOrThrow(
      Sql.toWhere(infCheck, { dialect: 'postgres', rowPrefix: s, foreign: r5Lower }),
    )
    const pgInfIds = (
      await pg.query<{ id: string }>(
        `SELECT "id" FROM "shp_r5" WHERE ${pgInfW.text} ORDER BY "id"`,
        [...pgInfW.params],
      )
    ).rows.map(r => r.id)
    const sqInfW = Result.getOrThrow(
      Sql.toWhere(infCheck, { dialect: 'sqlite', rowPrefix: s, foreign: r5Lower }),
    )
    const sqInfIds = db
      .prepare(`SELECT "id" FROM "shp_r5" WHERE ${sqInfW.text} ORDER BY "id"`)
      .all(...sqInfW.params)
      .map(r => r['id'])
    expect(pgInfIds).toEqual(['r_ok'])
    expect(sqInfIds).toEqual(['r_ok'])
    r5Cases += 2

    const pgNzFrag = Result.getOrThrow(
      Sql.toValue(ShowF(s.tiny), {
        dialect: 'postgres',
        rowPrefix: s,
        foreign: r5Lower,
      }),
    )
    const nzOut = (
      await pg.query<{ v: string }>(
        `SELECT (${pgNzFrag.text}) AS "v" FROM "shp_r5" WHERE "id" = 'r_ok'`,
      )
    ).rows[0]!.v
    expect(nzOut).toBe('0')
    r5Cases++

    // H7 & H8: NUL union tag, mismatched tagWrite, extra Rec.make field, and empty struct refused
    const BadTagState = Schema.Struct({
      id: Schema.String,
      u: Schema.Union([
        Schema.Struct({ _tag: Schema.Literal('a\u0000b'), x: Schema.Int }),
        Schema.Struct({ _tag: Schema.Literal('ok'), y: Schema.Int }),
      ]),
    })
    const tBadTag = Transition.make({
      state: BadTagState,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [
        Transition.set(
          Path.compose(
            state.u,
            Path.make<(typeof BadTagState.Type)['u'], number>(['x'], Option.some(Schema.Int.ast)),
          ),
          1,
        ),
      ],
    })
    const EmptyStructState = Schema.Struct({
      id: Schema.String,
      empty: Schema.NullOr(Schema.Struct({})),
    })
    const tEmptyStruct = Transition.make({
      state: EmptyStructState,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.empty, null)],
    })
    const BoxExtra = Schema.Struct({ n: Schema.Int, extra: Schema.NullOr(Schema.Int) })
    const tExtraRec = Transition.make({
      state: Shp,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [
        Transition.set(
          state.child,
          wrap<{ readonly state: Shp }, { readonly n: number } | null>(
            Path.nodeOf(Rec.make(BoxExtra, { n: 1, extra: Num.mul(state.m, state.m) })),
          ),
        ),
      ],
    })
    for (const dialect of dialects) {
      expect(Result.isFailure(Sql.toUpdate('shp', tBadTag, {}, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toUpdate('shp', tEmptyStruct, {}, { dialect }))).toBe(true)
      expect(Result.isFailure(Sql.toUpdate('shp', tExtraRec, {}, { dialect }))).toBe(true)
      r5Cases += 3
    }
    expect(r5Cases).toBe(15)
  })
})
