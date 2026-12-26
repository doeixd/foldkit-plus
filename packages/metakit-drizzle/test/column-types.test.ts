/**
 * Whether a column of a declared type holds every value of a field's Schema,
 * and only as itself (`metakit/src/sqlColumns.ts`), held to PGlite and
 * node:sqlite. Each pair of a column and a kind of value has its answer in
 * `answers`; where a statement is given, the values it writes come back as
 * they were and what it reads is what evaluation gives of the row the driver
 * reads.
 */
import { PGlite } from '@electric-sql/pglite'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle as drizzleLite } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Relation from '@doeixd/metakit/relation'
import * as SqlWriter from '@doeixd/metakit/sql/writer'
import * as Drizzle from '../src/index.js'

type Term = Expr.Expr<any, unknown>
type Table = Parameters<typeof Drizzle.toCheck>[1]
type Update = Result.Result<Drizzle.DrizzleUpdate, unknown>

/** A kind of value: a row that holds one, values of it, terms over it, and the write of one. */
interface Kind {
  readonly row: Schema.Top
  readonly values: ReadonlyArray<unknown>
  readonly terms: ReadonlyArray<Term>
  readonly writes: (table: Table, dialect: 'postgres' | 'sqlite') => ReadonlyArray<Update>
}

const numeric = <E>(n: Expr.Expr<E, number>): ReadonlyArray<Expr.Expr<E, unknown>> => [
  n,
  Eq.is(n, 7),
  Ord.lt(n, 8),
  Eq.among(n, [7, 10]),
  Num.add(n, 1),
  Num.add(n, n),
  Num.mul(n, 3),
  Num.neg(n),
]

const integers = (): Kind => {
  const Row = Schema.Struct({ id: Schema.Int, v: Schema.Int })
  const { row } = Path.forEnv({ row: Row })
  const values = [0, 1, -3, 7, 10, Number.MAX_SAFE_INTEGER]
  const write = Transition.make({
    state: Row,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.v, input.v)],
  })
  return {
    row: Row,
    values,
    terms: numeric(row.v),
    writes: (table, dialect) => values.map(v => Drizzle.toUpdate(write, { v }, table, { dialect })),
  }
}

const fractions = (): Kind => {
  const Row = Schema.Struct({ id: Schema.Int, v: Schema.Finite })
  const { row } = Path.forEnv({ row: Row })
  const values = [0, 0.1, 0.25, -1.5, 3, 7, 0.1 + 0.2, 1 / 3]
  const write = Transition.make({
    state: Row,
    input: Schema.Struct({ v: Schema.Finite }),
    apply: ({ state, input }) => [Transition.set(state.v, input.v)],
  })
  return {
    row: Row,
    values,
    terms: [...numeric(row.v), Eq.is(row.v, 0.1), Num.sub(row.v, 0.1)],
    writes: (table, dialect) => values.map(v => Drizzle.toUpdate(write, { v }, table, { dialect })),
  }
}

const texts = (): Kind => {
  const Row = Schema.Struct({ id: Schema.Int, v: Schema.String })
  const { row } = Path.forEnv({ row: Row })
  const values = [
    '',
    'a',
    'A',
    'a  ',
    '12',
    '012',
    '1e3',
    'éé',
    'B0EE0000-0000-4000-8000-00000000000A',
  ]
  const write = Transition.make({
    state: Row,
    input: Schema.Struct({ v: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.v, input.v)],
  })
  return {
    row: Row,
    values,
    terms: [
      row.v,
      Eq.is(row.v, 'a'),
      Eq.is(row.v, '12'),
      Eq.is(row.v, 'B0EE0000-0000-4000-8000-00000000000A'),
      Str.lt(row.v, 'a'),
      Str.len(row.v),
      Str.concat(row.v, 'x'),
    ],
    writes: (table, dialect) => values.map(v => Drizzle.toUpdate(write, { v }, table, { dialect })),
  }
}

const booleans = (): Kind => {
  const Row = Schema.Struct({ id: Schema.Int, v: Schema.Boolean })
  const { row } = Path.forEnv({ row: Row })
  const values = [true, false]
  const write = Transition.make({
    state: Row,
    input: Schema.Struct({ v: Schema.Boolean }),
    apply: ({ state, input }) => [Transition.set(state.v, input.v)],
  })
  return {
    row: Row,
    values,
    terms: [row.v, Eq.is(row.v, true), Bool.not(row.v)],
    writes: (table, dialect) => values.map(v => Drizzle.toUpdate(write, { v }, table, { dialect })),
  }
}

const kinds = { integer: integers(), number: fractions(), text: texts(), boolean: booleans() }
const names = ['integer', 'number', 'text', 'boolean'] as const

/** `all`: read and written; `read`: a write is refused; `none`: refused wherever it is named. */
type Answer = 'all' | 'read' | 'none'
type Answers = Readonly<Record<keyof typeof kinds, Answer>>
const only = (given: Partial<Answers>): Answers => ({
  integer: 'none',
  number: 'none',
  text: 'none',
  boolean: 'none',
  ...given,
})

const float10 = pg.customType<{ data: number }>({ dataType: () => 'float(10)' })
const postgres: ReadonlyArray<readonly [string, () => pg.AnyPgColumnBuilder, Answers]> = [
  ['smallint', () => pg.smallint('v'), only({ integer: 'all', number: 'read' })],
  ['integer', () => pg.integer('v'), only({ integer: 'all', number: 'read' })],
  ['bigint', () => pg.bigint('v', { mode: 'number' }), only({ integer: 'all', number: 'read' })],
  ['bigint read as a bigint', () => pg.bigint('v', { mode: 'bigint' }), only({})],
  ['real', () => pg.real('v'), only({})],
  ['double precision', () => pg.doublePrecision('v'), only({ number: 'all' })],
  ['numeric', () => pg.numeric('v', { mode: 'number' }), only({ integer: 'all', number: 'read' })],
  [
    'numeric(20, 2)',
    () => pg.numeric('v', { mode: 'number', precision: 20, scale: 2 }),
    only({ integer: 'all', number: 'read' }),
  ],
  [
    'numeric(20, -2)',
    () => pg.numeric('v', { mode: 'number', precision: 20, scale: -2 }),
    only({ number: 'read' }),
  ],
  ['float(10)', () => float10('v'), only({})],
  ['numeric read as text', () => pg.numeric('v'), only({})],
  ['text', () => pg.text('v'), only({ text: 'all' })],
  ['varchar', () => pg.varchar('v'), only({ text: 'all' })],
  ['varchar(3)', () => pg.varchar('v', { length: 3 }), only({ text: 'read' })],
  ['char(3)', () => pg.char('v', { length: 3 }), only({})],
  ['uuid', () => pg.uuid('v'), only({ text: 'read' })],
  ['boolean', () => pg.boolean('v'), only({ boolean: 'all' })],
  ['date read as text', () => pg.date('v', { mode: 'string' }), only({})],
  ['timestamp', () => pg.timestamp('v'), only({})],
  ['jsonb', () => pg.jsonb('v'), only({})],
]
const numbers = only({ integer: 'all', number: 'all' })
const sqlite: ReadonlyArray<readonly [string, () => lite.SQLiteColumnBuilder, Answers]> = [
  ['integer', () => lite.integer('v'), numbers],
  [
    'integer read as a boolean',
    () => lite.integer('v', { mode: 'boolean' }),
    only({ boolean: 'all' }),
  ],
  ['integer read as a date', () => lite.integer('v', { mode: 'timestamp' }), only({})],
  ['real', () => lite.real('v'), numbers],
  ['numeric', () => lite.numeric('v', { mode: 'number' }), numbers],
  ['numeric read as text', () => lite.numeric('v'), only({})],
  ['text', () => lite.text('v'), only({ text: 'all' })],
  ['text read as JSON', () => lite.text('v', { mode: 'json' }), only({})],
]

/** What one dialect's database does with a statement. */
interface Database {
  readonly insert: (id: number, value: unknown) => Promise<unknown>
  readonly update: (id: number, update: Drizzle.DrizzleUpdate) => Promise<unknown>
  readonly rows: () => Promise<ReadonlyArray<{ readonly id: number; readonly v: unknown }>>
  readonly value: (id: number, term: SQL) => Promise<unknown>
}

/** Every fault of a column under a kind of value where its answer lets a statement through. */
const faults = async (
  dialect: 'postgres' | 'sqlite',
  name: keyof typeof kinds,
  answer: Answer,
  table: Table,
  db: Database,
): Promise<ReadonlyArray<unknown>> => {
  const { row, values, terms, writes } = kinds[name]
  const found: Array<unknown> = []
  const reads = terms.map(term => Drizzle.toValue(term, table, { dialect }))
  for (const read of reads) {
    if (Result.isSuccess(read) !== (answer !== 'none')) found.push('a read')
  }
  // The rows' own values, put there by the driver: what a read is held to is what it gives of them.
  for (const [id, value] of values.entries()) await db.insert(id, value).catch(() => undefined)
  if (answer !== 'none') {
    for (const stored of await db.rows()) {
      for (const [index, read] of reads.entries()) {
        const wanted = Result.getOrNull(Expr.evalResult(terms[index]!, { row: stored }))
        const given = await db.value(stored.id, Result.getOrThrow(read))
        const got =
          typeof wanted === 'boolean' && typeof given === 'number'
            ? given === 1
            : typeof wanted === 'number' && typeof given === 'string'
              ? Number(given)
              : given
        if (got !== wanted) found.push({ of: stored.v, index, wanted, got })
      }
    }
  }
  for (const [id, write] of writes(table, dialect).entries()) {
    if (Result.isSuccess(write) !== (answer === 'all')) found.push('a write')
    if (Result.isFailure(write) || answer !== 'all') continue
    // A value the database refuses is said, and leaves the row as it was.
    const said = await db.update(id, write.success).then(
      () => true,
      () => false,
    )
    const after = (await db.rows()).find(each => each.id === id)
    if (said && after !== undefined && after.v !== values[id]) {
      found.push({ wrote: values[id], holds: after.v })
    }
  }
  // The CHECK of a `Schema.String` on Postgres states nothing, and so names no column.
  if (dialect === 'sqlite' || name !== 'text') {
    const check = Drizzle.toCheck(row, table, { dialect })
    if (Result.isSuccess(check) !== (answer !== 'none')) found.push('a CHECK')
  }
  return found
}

describe('postgres', () => {
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
  }, 60_000)
  afterAll(() => client.close())

  it.each(
    postgres.flatMap(([type, column, answers]) =>
      names.map(name => [type, name, column, answers[name]] as const),
    ),
  )('a %s column under %s values', async (_type, name, column, answer) => {
    const table = pg.pgTable('held', { id: pg.integer('id').primaryKey(), v: column() })
    const db = drizzlePg({ client })
    await client.exec(
      `DROP TABLE IF EXISTS "held"; CREATE TABLE "held" ("id" integer PRIMARY KEY, "v" ${table.v.getSQLType()})`,
    )
    expect(
      await faults('postgres', name, answer, table, {
        insert: (id, value) => client.query('INSERT INTO "held" VALUES ($1, $2)', [id, value]),
        update: async (id, { set, where }) =>
          db
            .update(table)
            .set(set)
            .where(sql`${where} AND ${table.id} = ${id}`),
        rows: async () => db.select().from(table).orderBy(table.id),
        value: async (id, term) =>
          (
            await db
              .select({ given: term })
              .from(table)
              .where(sql`${table.id} = ${id}`)
          )[0]?.given,
      }),
    ).toEqual([])
  })
})

describe('sqlite', () => {
  let client: DatabaseSync
  beforeAll(() => {
    client = new DatabaseSync(':memory:')
  })
  afterAll(() => client.close())

  it.each(
    sqlite.flatMap(([type, column, answers]) =>
      names.map(name => [type, name, column, answers[name]] as const),
    ),
  )('a column of %s under %s values', async (_type, name, column, answer) => {
    const table = lite.sqliteTable('held', { id: lite.integer('id').primaryKey(), v: column() })
    const db = drizzleLite({ client })
    client.exec('DROP TABLE IF EXISTS "held"')
    client.exec(`CREATE TABLE "held" ("id" integer PRIMARY KEY, "v" ${table.v.getSQLType()})`)
    expect(
      await faults('sqlite', name, answer, table, {
        insert: async (id, value) =>
          client
            .prepare('INSERT INTO "held" VALUES (?, ?)')
            .run(
              id,
              typeof value === 'string' || typeof value === 'number' ? value : Number(value),
            ),
        update: async (id, { set, where }) =>
          db
            .update(table)
            .set(set)
            .where(sql`${where} AND ${table.id} = ${id}`),
        rows: async () => db.select().from(table).orderBy(table.id),
        value: async (id, term) =>
          (
            await db
              .select({ given: term })
              .from(table)
              .where(sql`${table.id} = ${id}`)
          )[0]?.given,
      }),
    ).toEqual([])
  })
})

describe('a column of another shape', () => {
  const Row = Schema.Struct({
    id: Schema.Int,
    list: Schema.Array(Schema.Int),
    code: Schema.String.check(Schema.isMaxLength(8)),
    status: Schema.Literals(['open', 'closed']),
    sum: Schema.NullOr(Schema.Int),
  })
  const { row } = Path.forEnv({ row: Row })
  const base = { id: pg.integer('id'), sum: pg.integer('sum') }
  const lists = {
    exact: pg.pgTable('t', { ...base, list: pg.bigint('list', { mode: 'number' }).array() }),
    inexact: pg.pgTable('t', { ...base, list: pg.doublePrecision('list').array() }),
  }

  it('asks an array column of its elements', () => {
    const first = Arr.at(row.list, 0)
    expect(Result.isSuccess(Drizzle.toValue(first, lists.exact))).toBe(true)
    expect(Result.isFailure(Drizzle.toValue(first, lists.inexact))).toBe(true)
  })

  it('writes text a varchar has room for, by its Schema', () => {
    const write = Transition.make({
      state: Row,
      input: Schema.Struct({ code: Row.fields.code, status: Row.fields.status }),
      apply: ({ state, input }) => [
        Transition.set(state.code, input.code),
        Transition.set(state.status, input.status),
      ],
    })
    const fits = (code: number, status: number) =>
      Result.isSuccess(
        Drizzle.toUpdate(
          write,
          { code: 'a', status: 'open' },
          pg.pgTable('t', {
            code: pg.varchar('code', { length: code }),
            status: pg.varchar('status', { length: status }),
          }),
        ),
      )
    expect([fits(8, 6), fits(7, 6), fits(8, 5)]).toEqual([true, false, false])
  })

  it('names the column, what it does and the types that fit', () => {
    const table = pg.pgTable('t', { sum: pg.doublePrecision('total') })
    const refused = Result.flip(Drizzle.toWhere(Ord.gt(row.sum, 1), table))
    expect(Result.getOrThrow(refused).message).toContain(
      'the column "total" is double precision, which adds 1 to 9007199254740991 and gives a number, where evaluation refuses, under the Schema of "sum" (declare the column integer or bigint, read as number)',
    )
  })

  it('asks nothing of a type it does not know, nor of a value it does not', () => {
    const money = pg.customType<{ data: number }>({ dataType: () => 'whole_cents' })
    const known = Drizzle.toWhere(Ord.gt(row.sum, 1), pg.pgTable('t', { sum: money('sum') }))
    expect(Result.isSuccess(known)).toBe(true)
    const untyped = Path.of<{ readonly row: { readonly sum: number } }>().row.sum
    const said = Drizzle.toValue(
      untyped,
      pg.pgTable('t', { sum: pg.bigint('sum', { mode: 'bigint' }) }),
    )
    expect(Result.match(said, { onFailure: String, onSuccess: () => '' })).not.toContain(
      'is bigint',
    )
  })

  it('tells a binding what a column does to a value, apart from a statement', () => {
    const said = (type: string, schema: Schema.Top, gives?: string) =>
      SqlWriter.columnFit('postgres', { sql: type, kind: 'scalar', gives }, schema)._tag
    expect([
      said('bigint', Schema.Int, 'number'),
      said('uuid', Schema.String, 'string'),
      said('real', Schema.Finite, 'number'),
      said('whole_cents', Schema.Int),
      said('jsonb', Schema.Struct({ a: Schema.Int }), 'object'),
      said('text', Schema.Union([Schema.String, Schema.Int]), 'string'),
    ]).toEqual(['Holds', 'Changed', 'Misread', 'Unknown', 'Unknown', 'Misread'])
  })

  it('refuses a column of related rows as one of the row', () => {
    const Lines = Relation.make('lines', Schema.Struct({ id: Schema.Int, n: Schema.Int }))
    const lines = pg.pgTable('lines', {
      id: pg.integer('id'),
      owner: pg.integer('owner'),
      n: pg.real('n'),
    })
    const refused = Drizzle.toWhere(
      Relation.any(row, Lines, line => Ord.gt(line.n, 1)),
      pg.pgTable('t', base),
      { relations: [[Lines, { table: lines, foreignKey: lines.owner }]] },
    )
    expect(Result.getOrThrow(Result.flip(refused)).message).toContain('the column "n" is real')
  })
})
