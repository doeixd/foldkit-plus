/**
 * SQL's `Written` screen judges a write by what the reference stores for it
 * (row 288's hold, `#909`), on SQLite and on Postgres (PGlite): a null onto a
 * place that holds an absence stores that absence, a column's NULL; a value
 * into an `Option` under another absence form stores its `Some`, the column's
 * value. Each row an update leaves is the reference's state read as a column,
 * or the start where the reference refuses.
 * `pnpm mutate packages/metakit/test/sql-written-hold.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Opt, Rec, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)
afterAll(async () => {
  await pg.close()
  lite.close()
})

const NoInput = Schema.Struct({})

/** A value as a column holds it: every absence as NULL, an `Option` by what it holds. */
const columnOf = (value: unknown): unknown => {
  if (value === undefined || value === null) return null
  if (Option.isOption(value)) return Option.match(value, { onNone: () => null, onSome: columnOf })
  return value
}

/** A column read back: SQLite's 1 and 0 as booleans where the Schema holds one. */
const readBack = (raw: unknown, boolean: boolean): unknown =>
  boolean && (raw === 1 || raw === 0) ? raw === 1 : raw

const sqliteParameter = (value: unknown): SQLInputValue => {
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`SQLite is bound ${typeof value}`)
}

type Columns = ReadonlyArray<readonly [string, 'INTEGER' | 'BOOLEAN']>
type Rows = ReadonlyArray<ReadonlyArray<unknown>>

interface Case {
  readonly name: string
  /** The table's columns, named as SQL names a path, with their Postgres type. */
  readonly columns: Columns
  /** Each start as columns. */
  readonly rows: Rows
  /** Each start's committed state as columns, or the start where the reference refuses. */
  readonly expected: Rows
  readonly update: (dialect: 'sqlite' | 'postgres') => ReturnType<typeof Sql.toUpdate>
}

const caseOf = <S, I, E>(each: {
  readonly name: string
  readonly columns: Columns
  /** Each column's value in a state. */
  readonly read: (state: S) => ReadonlyArray<unknown>
  readonly starts: ReadonlyArray<S>
  readonly input: I
  readonly transition: Transition.Transition<S, I, E>
}): Case => ({
  name: each.name,
  columns: each.columns,
  rows: each.starts.map(start => each.read(start).map(columnOf)),
  expected: each.starts.map(start => {
    const stepped = Transition.step(each.transition, start, each.input)
    return each.read(Result.isSuccess(stepped) ? stepped.success.state : start).map(columnOf)
  }),
  update: dialect => Sql.toUpdate('t', each.transition, each.input, { dialect }),
})

const OptionalKeyInt = Schema.Struct({ a: Schema.optionalKey(Schema.Int) })
const UndefinedOrBoolean = Schema.Struct({ a: Schema.UndefinedOr(Schema.Boolean) })
const NullOrOptionInt = Schema.Struct({ a: Schema.NullOr(Schema.Option(Schema.Int)) })
const OptionalOptionInt = Schema.Struct({ a: Schema.optional(Schema.Option(Schema.Int)) })
const FromNullable = Schema.Struct({
  a: Schema.optionalKey(Schema.Int),
  b: Schema.NullOr(Schema.Int),
})
const Nested = Schema.Struct({ p: Schema.Struct({ a: Schema.optionalKey(Schema.Boolean) }) })

const Parts = Schema.Struct({
  k: Schema.optionalKey(Schema.Int),
  o: Schema.Option(Schema.Int),
  n: Schema.Int,
})
const Whole = Schema.Struct({ p: Parts, from: Schema.NullOr(Schema.Int) })
const wholeColumns = [
  ['p_k', 'INTEGER'],
  ['p_o', 'INTEGER'],
  ['p_n', 'INTEGER'],
  ['from', 'INTEGER'],
] as const
const wholeRead = ({ p, from }: typeof Whole.Type) => [p.k, p.o, p.n, from]
const wholeStarts: ReadonlyArray<typeof Whole.Type> = [
  { p: { k: 1, o: Option.some(1), n: 1 }, from: 5 },
  { p: { k: 1, o: Option.some(1), n: 1 }, from: null },
  { p: { o: Option.none(), n: 1 }, from: null },
]

const cases: ReadonlyArray<Case> = [
  caseOf({
    name: 'a record written whole, whose fields left out are null',
    columns: wholeColumns,
    read: wholeRead,
    starts: wholeStarts,
    input: {},
    transition: Transition.make({
      state: Whole,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.p, Rec.make(Parts, { o: null, n: 2 }))],
    }),
  }),
  caseOf({
    name: 'a record written whole, with a column that may be null in each field',
    columns: wholeColumns,
    read: wholeRead,
    starts: wholeStarts,
    input: {},
    transition: Transition.make({
      state: Whole,
      input: NoInput,
      apply: ({ state }) => [
        Transition.set(state.p, Rec.make(Parts, { k: state.from, o: state.from, n: 2 })),
      ],
    }),
  }),
  caseOf({
    name: 'a null literal onto optionalKey(Int) leaves the key out',
    columns: [['a', 'INTEGER']],
    read: state => [state.a],
    starts: [{ a: 0 }, {}],
    input: {},
    transition: Transition.make({
      state: OptionalKeyInt,
      input: NoInput,
      apply: $ => [Transition.set($.state.a, null)],
    }),
  }),
  caseOf({
    name: 'a null literal onto UndefinedOr(Boolean) stores undefined',
    columns: [['a', 'BOOLEAN']],
    read: state => [state.a],
    starts: [{ a: true }, { a: undefined }],
    input: {},
    transition: Transition.make({
      state: UndefinedOrBoolean,
      input: NoInput,
      apply: $ => [Transition.set($.state.a, null)],
    }),
  }),
  caseOf({
    name: 'a value into NullOr(Option(Int)) is held as Some',
    columns: [['a', 'INTEGER']],
    read: state => [state.a],
    starts: [{ a: Option.some(0) }, { a: Option.none() }, { a: null }],
    input: {},
    transition: Transition.make({
      state: NullOrOptionInt,
      input: NoInput,
      apply: $ => [Transition.set($.state.a, 1)],
    }),
  }),
  caseOf({
    name: 'a value into optional(Option(Int)) under isNone is held as Some',
    columns: [['a', 'INTEGER']],
    read: state => [state.a],
    starts: [{ a: Option.some(0) }, { a: Option.none() }, {}],
    input: {},
    transition: Transition.make({
      state: OptionalOptionInt,
      input: NoInput,
      when: $ => Opt.isNone($.state.a),
      apply: $ => [Transition.set($.state.a, 1)],
    }),
  }),
  caseOf({
    name: 'a null read from another column onto optionalKey(Int) leaves the key out',
    columns: [
      ['a', 'INTEGER'],
      ['b', 'INTEGER'],
    ],
    read: state => [state.a, state.b],
    starts: [{ a: 0, b: null }, { a: 0, b: 2 }, { b: null }],
    input: {},
    transition: Transition.make({
      state: FromNullable,
      input: NoInput,
      apply: $ => [Transition.set($.state.a, $.state.b)],
    }),
  }),
  caseOf({
    name: 'a null literal onto a nested optionalKey(Boolean) leaves the key out',
    columns: [['p_a', 'BOOLEAN']],
    read: state => [state.p.a],
    starts: [{ p: { a: false } }, { p: {} }],
    input: {},
    transition: Transition.make({
      state: Nested,
      input: NoInput,
      apply: $ => [Transition.set($.state.p.a, null)],
    }),
  }),
]

/** The rows an update of `each` leaves on `dialect`, one per start, each column read back. */
const run = async (each: Case, dialect: 'sqlite' | 'postgres'): Promise<Rows> => {
  const lowered = each.update(dialect)
  if (Result.isFailure(lowered)) throw lowered.failure
  const { text, params } = lowered.success
  const names = each.columns.map(([name]) => `"${name}"`).join(', ')
  const { rows } = each
  const booleans = each.columns.map(([, type]) => type === 'BOOLEAN')
  if (dialect === 'postgres') {
    await pg.exec('DROP TABLE IF EXISTS t')
    await pg.exec(
      `CREATE TABLE t (id INTEGER PRIMARY KEY, ${each.columns.map(([name, type]) => `"${name}" ${type}`).join(', ')})`,
    )
    for (const [id, row] of rows.entries())
      await pg.query(
        `INSERT INTO t (id, ${names}) VALUES (${[id, ...row].map((_, at) => `$${at + 1}`).join(', ')})`,
        [id, ...row],
      )
    await pg.query(text, [...params])
    const after = await pg.query<Record<string, unknown>>(`SELECT ${names} FROM t ORDER BY id`)
    return after.rows.map(row => each.columns.map(([name]) => row[name]))
  }
  lite.exec('DROP TABLE IF EXISTS t')
  lite.exec(
    `CREATE TABLE t (id INTEGER PRIMARY KEY, ${each.columns.map(([name]) => `"${name}" ANY`).join(', ')})`,
  )
  const insert = lite.prepare(
    `INSERT INTO t (id, ${names}) VALUES (${[0, ...each.columns].map(() => '?').join(', ')})`,
  )
  rows.forEach((row, id) => insert.run(id, ...row.map(sqliteParameter)))
  lite.prepare(text).run(...params.map(sqliteParameter))
  return lite
    .prepare(`SELECT ${names} FROM t ORDER BY id`)
    .all()
    .map(row => each.columns.map(([name], at) => readBack(row[name], booleans[at]!)))
}

describe('SQL judges a write by what the reference stores for it (#909)', () => {
  for (const dialect of ['sqlite', 'postgres'] as const)
    describe(dialect, () => {
      it.each(cases.map(each => [each.name, each] as const))('%s', async (_, each) => {
        expect(await run(each, dialect)).toEqual(each.expected)
      })
    })
})
