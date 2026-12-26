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
import { Option, Result, Schema } from 'effect'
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
  readonly row: Schema.Codec<{ readonly id: number; readonly v: unknown }, unknown>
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
    '1.50',
    '2026-1-1',
    '2026-01-01T10:00:00.50',
    '10:00',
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
      Eq.is(row.v, '1.5'),
      Eq.is(row.v, '2026-1-1'),
      Str.lt(row.v, '12026-01-01'),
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
  ['double precision', () => pg.doublePrecision('v'), only({ integer: 'all', number: 'all' })],
  ['numeric', () => pg.numeric('v', { mode: 'number' }), only({ integer: 'all', number: 'read' })],
  [
    'numeric(20, 2)',
    () => pg.numeric('v', { mode: 'number', precision: 20, scale: 2 }),
    only({ integer: 'all', number: 'read' }),
  ],
  [
    'numeric(20, -2)',
    () => pg.numeric('v', { mode: 'number', precision: 20, scale: -2 }),
    only({ integer: 'read', number: 'read' }),
  ],
  [
    'numeric(12, 2)',
    () => pg.numeric('v', { mode: 'number', precision: 12, scale: 2 }),
    only({ integer: 'all', number: 'read' }),
  ],
  ['float(10)', () => float10('v'), only({})],
  ['numeric read as text', () => pg.numeric('v'), only({ text: 'read' })],
  ['text', () => pg.text('v'), only({ text: 'all' })],
  ['varchar', () => pg.varchar('v'), only({ text: 'all' })],
  ['varchar(3)', () => pg.varchar('v', { length: 3 }), only({ text: 'read' })],
  ['char(3)', () => pg.char('v', { length: 3 }), only({})],
  ['uuid', () => pg.uuid('v'), only({ text: 'read' })],
  ['boolean', () => pg.boolean('v'), only({ boolean: 'all' })],
  ['date read as text', () => pg.date('v', { mode: 'string' }), only({ text: 'read' })],
  ['timestamp read as text', () => pg.timestamp('v', { mode: 'string' }), only({ text: 'read' })],
  [
    'timestamp(3) read as text',
    () => pg.timestamp('v', { mode: 'string', precision: 3 }),
    only({ text: 'read' }),
  ],
  [
    'timestamp(3) with time zone read as text',
    () => pg.timestamp('v', { mode: 'string', precision: 3, withTimezone: true }),
    only({}),
  ],
  ['time', () => pg.time('v'), only({ text: 'read' })],
  ['time with time zone', () => pg.time('v', { withTimezone: true }), only({ text: 'read' })],
  ['interval', () => pg.interval('v'), only({})],
  ['inet', () => pg.inet('v'), only({})],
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
    // A column may have stored a value its Schema does not admit, which no answer is given for.
    for (const stored of (await db.rows()).filter(Schema.is(row))) {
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
    cast: pg.pgTable('t', { ...base, list: pg.doublePrecision('list').array() }),
    inexact: pg.pgTable('t', { ...base, list: pg.real('list').array() }),
  }

  it('asks an array column of its elements', () => {
    const first = Arr.at(row.list, 0)
    expect(Result.isSuccess(Drizzle.toValue(first, lists.exact))).toBe(true)
    expect(Result.isSuccess(Drizzle.toValue(first, lists.cast))).toBe(true)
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
    const table = pg.pgTable('t', { sum: pg.real('total') })
    const refused = Result.flip(Drizzle.toWhere(Ord.gt(row.sum, 1), table))
    expect(Result.getOrThrow(refused).message).toContain(
      'the column "total" is real, which holds 16777217 as 16777216, under the Schema of "sum" (declare the column integer or bigint, read as number)',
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

  it('tells a binding what each use of a bare column does to a value', () => {
    const uses = ['read', 'compare', 'order', 'compute', 'write'] as const
    /** The uses that are wrong, or that there is no saying. */
    const said = (type: string, schema: Schema.Top, gives?: string) => {
      const fit = (use: SqlWriter.ColumnUse) =>
        SqlWriter.columnFit('postgres', { sql: type, kind: 'scalar', gives }, schema, use)._tag
      return uses.every(use => fit(use) === 'Unknown')
        ? 'unknown'
        : uses.filter(use => fit(use) === 'Misfit')
    }
    expect({
      bigint: said('bigint', Schema.Int, 'number'),
      'double precision, an integer': said('double precision', Schema.Int, 'number'),
      real: said('real', Schema.Finite, 'number'),
      numeric: said('numeric', Schema.Finite, 'number'),
      'numeric(12, 2)': said('numeric(12, 2)', Schema.Finite, 'number'),
      'numeric(16, 2)': said('numeric(16, 2)', Schema.Finite, 'number'),
      'numeric, text': said('numeric', Schema.String, 'string'),
      uuid: said('uuid', Schema.String, 'string'),
      date: said('date', Schema.String, 'string'),
      'char(3)': said('char(3)', Schema.String, 'string'),
      whole_cents: said('whole_cents', Schema.Int),
      jsonb: said('jsonb', Schema.Struct({ a: Schema.Int }), 'object'),
      'text or an integer': said('text', Schema.Union([Schema.String, Schema.Int]), 'string'),
    }).toEqual({
      bigint: [],
      'double precision, an integer': ['compute'],
      real: uses,
      numeric: ['compare', 'order', 'write'],
      'numeric(12, 2)': ['write'],
      'numeric(16, 2)': ['compare', 'order', 'write'],
      'numeric, text': ['compare', 'order', 'compute', 'write'],
      uuid: ['compare', 'compute', 'write'],
      date: ['compare', 'order', 'compute', 'write'],
      'char(3)': ['compare', 'order', 'compute', 'write'],
      whole_cents: 'unknown',
      jsonb: 'unknown',
      'text or an integer': uses,
    })
  })

  it('tells a binding what a term reads a column under', () => {
    const as = (sql: string, schema: Schema.Top, kind: 'scalar' | 'enum' | 'array' = 'scalar') =>
      Option.match(
        SqlWriter.readsAs(
          'postgres',
          kind === 'array' ? { kind, of: { sql, kind: 'scalar' } } : { sql, kind },
          schema,
        ),
        {
          onNone: () => 'c',
          onSome: ({ before, after }) => `${before}c${after}`,
        },
      )
    expect([
      as('uuid', Schema.String),
      as('mood', Schema.String, 'enum'),
      as('uuid', Schema.Array(Schema.String), 'array'),
      as('numeric', Schema.Finite),
      as('double precision', Schema.Int),
      as('date', Schema.String),
      as('timestamp(3)', Schema.String),
      as('time(3)', Schema.String),
    ]).toEqual([
      'c::text',
      'c::text',
      'c::text[]',
      'c::double precision',
      'c::bigint',
      "(to_json(c) #>> '{}')",
      "replace(to_json(c) #>> '{}', 'T', ' ')",
      'c::text',
    ])
    expect([
      as('double precision', Schema.Union([Schema.Int, Schema.Finite])),
      as('numeric(12, 2)', Schema.Finite),
      as('numeric', Schema.Int),
      as('text', Schema.String),
      as('real', Schema.Finite),
      as('timestamp with time zone', Schema.String),
      as('interval', Schema.String),
      as('date', Schema.Array(Schema.String), 'array'),
    ]).toEqual(Array.from({ length: 8 }, () => 'c'))
  })

  const SESSIONS = [
    "SET DateStyle = 'ISO, MDY'; SET TimeZone = 'UTC'",
    "SET DateStyle = 'SQL, DMY'; SET TimeZone = 'America/New_York'",
    "SET DateStyle = 'German'; SET TimeZone = 'Asia/Kathmandu'; SET IntervalStyle = 'iso_8601'",
  ]

  it('reads a date and a time as one text in every session, the one a driver gives in ISO', async () => {
    const texts = {
      d: Schema.String,
      at: Schema.String,
      clock: Schema.String,
      zoned: Schema.String,
    }
    const held = Path.forEnv({ row: Schema.Struct(texts) }).row
    const table = pg.pgTable('dated', {
      d: pg.date('d', { mode: 'string' }).notNull(),
      at: pg.timestamp('at', { mode: 'string' }).notNull(),
      clock: pg.time('clock').notNull(),
      zoned: pg.time('zoned', { withTimezone: true }).notNull(),
    })
    const client = await PGlite.create()
    await client.exec(
      `CREATE TABLE "dated" ("d" date, "at" timestamp, "clock" time, "zoned" timetz);
       INSERT INTO "dated" VALUES
         ('2026-02-01', '2026-02-01 10:00', '10:00', '10:00+02'),
         ('0044-03-15 BC', '0044-03-15 01:02:03.5 BC', '23:59:59.120', '10:00:00.5-05:30'),
         ('12026-01-01', '12026-01-01 00:00:00.000001', '00:00', '00:00+00'),
         ('0001-01-01', '0099-12-31 23:59:59.999999', '24:00', '24:00+14'),
         ('infinity', 'infinity', '12:00', '12:00-12'),
         ('-infinity', '-infinity', '12:00:01', '12:00:01+05:45')`,
    )
    const db = drizzlePg({ client })
    const read = () => db.select().from(table)
    await client.exec("SET DateStyle = 'ISO, MDY'")
    const rows = await read()
    const names = ['d', 'at', 'clock', 'zoned'] as const
    for (const session of SESSIONS) {
      await client.exec(session)
      for (const name of names) {
        const given = Result.getOrThrow(Drizzle.toValue(held[name], table))
        const value = (await db.select({ given }).from(table)).map(row => row.given)
        expect({ [session]: { [name]: value } }).toEqual({
          [session]: { [name]: rows.map(row => row[name]) },
        })
        for (const { [name]: literal } of rows) {
          for (const term of [Eq.equals(held[name], literal), Str.lte(held[name], literal)]) {
            const where = Result.getOrThrow(Drizzle.toValue(term, table))
            expect((await db.select({ given: where }).from(table)).map(row => row.given)).toEqual(
              rows.map(row => Expr.evaluate(term, { row })),
            )
          }
        }
      }
    }
    // What the test is worth: a driver does give another text in the last session.
    expect((await read())[0]?.d).not.toBe(rows[0]?.d)
    await client.close()
  }, 60_000)

  it('asks a list of dates or times as evaluation does in every session, or refuses it', async () => {
    const list = Schema.Array(Schema.String)
    const Lists = Schema.Struct({
      d: list,
      at: list,
      instant: list,
      span: list,
      clock: list,
      zoned: list,
    })
    const held = Path.forEnv({ row: Lists }).row
    const table = pg.pgTable('dates', {
      d: pg.date('d', { mode: 'string' }).array().notNull(),
      at: pg.timestamp('at', { mode: 'string' }).array().notNull(),
      instant: pg.timestamp('instant', { mode: 'string', withTimezone: true }).array().notNull(),
      span: pg.interval('span').array().notNull(),
      clock: pg.time('clock').array().notNull(),
      zoned: pg.time('zoned', { withTimezone: true }).array().notNull(),
    })
    const client = await PGlite.create()
    await client.exec(
      `CREATE TABLE "dates" ("d" date[], "at" timestamp[], "instant" timestamptz[], "span" interval[], "clock" time[], "zoned" timetz[]);
       INSERT INTO "dates" VALUES ('{2026-02-01}', '{2026-02-01 10:00}', '{2026-02-01 10:00+00}', '{1 day}', '{10:00}', '{10:00+02}')`,
    )
    const db = drizzlePg({ client })
    await client.exec("SET DateStyle = 'ISO, MDY'; SET TimeZone = 'UTC'")
    const [row] = await db.select().from(table)
    const names = ['d', 'at', 'instant', 'span', 'clock', 'zoned'] as const
    for (const session of SESSIONS) {
      await client.exec(session)
      const answered: Array<string> = []
      for (const name of names) {
        const [literal = ''] = row![name]
        for (const term of [
          Arr.has(held[name], literal),
          Eq.equals(Arr.at(held[name], 0), literal),
        ]) {
          const lowered = Drizzle.toValue(term, table)
          if (Result.isFailure(lowered)) {
            expect(lowered.failure.message).toContain(`the column "${name}" is`)
            continue
          }
          answered.push(name)
          const [given] = await db.select({ given: lowered.success }).from(table)
          expect({ [name]: given?.given }).toEqual({ [name]: true })
        }
      }
      expect(answered).toEqual(['clock', 'clock', 'zoned', 'zoned'])
    }
    await client.close()
  }, 60_000)

  it('asks an array of an enum as evaluation does', async () => {
    const mood = pg.pgEnum('mood', ['sad', 'ok'])
    const Held = Schema.Struct({
      moods: Schema.Array(Schema.Literals(['sad', 'ok'])),
      words: Schema.Array(Schema.String),
      one: Schema.String,
    })
    const held = Path.forEnv({ row: Held }).row
    const table = pg.pgTable('moods', {
      moods: mood('moods').array().notNull(),
      words: mood('words').array().notNull(),
      one: pg.text('one').notNull(),
    })
    const client = await PGlite.create()
    await client.exec(
      `CREATE TYPE mood AS ENUM ('sad', 'ok'); CREATE TABLE "moods" ("moods" mood[], "words" mood[], "one" text);
       INSERT INTO "moods" VALUES ('{ok,sad}', '{sad}', 'sad'), ('{sad}', '{ok,ok}', 'no mood'), ('{}', '{}', 'ok')`,
    )
    const db = drizzlePg({ client })
    const rows = await db.select().from(table)
    expect(rows[0]).toEqual({ moods: ['ok', 'sad'], words: ['sad'], one: 'sad' })
    const terms: Readonly<Record<string, Term>> = {
      'has a literal': Arr.has(held.moods, 'ok'),
      'has a text that is no value of the enum': Arr.has(held.words, 'no mood'),
      'has a column': Arr.has(held.words, held.one),
      'the first one': Arr.at(held.moods, 0),
      'the first one is': Eq.equals(Arr.at(held.moods, 0), 'ok'),
      'the first one is a column': Eq.equals(Arr.at(held.words, 0), held.one),
      'the first one among': Eq.among(Arr.at(held.words, 0), ['ok', 'no mood']),
      'the first one before': Str.lt(Arr.at(held.words, 0), 'pal'),
    }
    for (const [name, term] of Object.entries(terms)) {
      const given = Result.getOrThrow(Drizzle.toValue(term, table))
      const answers = (await db.select({ given }).from(table)).map(row => row.given)
      expect({ [name]: answers }).toEqual({
        [name]: rows.map(row => Result.getOrNull(Expr.evalResult(term, { row }))),
      })
    }
    // SQL compares no list whole, whatever its elements.
    const whole = Drizzle.toWhere(Eq.equals(held.words, ['sad']), table)
    expect(Result.getOrThrow(Result.flip(whole)).message).toContain('"row.words" (unknown)')
    await client.close()
  }, 60_000)

  it('refuses a text that no session agrees on, and says what to do', () => {
    const at = pg.pgTable('t', { v: pg.timestamp('v', { mode: 'string', withTimezone: true }) })
    const row = Path.forEnv({ row: Schema.Struct({ v: Schema.String }) }).row
    const refused = Result.flip(Drizzle.toWhere(Eq.equals(row.v, '2026-02-01 10:00:00+00'), at))
    expect(Result.getOrThrow(refused).message).toContain(
      'read as another text by a session of another TimeZone, DateStyle or IntervalStyle, under the Schema of "v" (store UTC in a timestamp, or milliseconds in a bigint)',
    )
  })

  it('casts no column whose driver gives another kind of value', () => {
    const read = { sql: 'numeric', kind: 'scalar', gives: 'string' } as const
    expect(SqlWriter.readsAs('postgres', read, Schema.Finite)).toEqual(Option.none())
    expect(SqlWriter.readsAs('postgres', read, Schema.String)).toEqual(
      Option.some({ before: '', after: '::text' }),
    )
  })

  it('reads a list by its elements as the driver does', async () => {
    const Lists = Schema.Struct({
      ids: Schema.Array(Schema.String),
      counts: Schema.Array(Schema.Int),
    })
    const lists = Path.forEnv({ row: Lists }).row
    const table = pg.pgTable('lists', {
      ids: pg.uuid('ids').array().notNull(),
      counts: pg.doublePrecision('counts').array().notNull(),
    })
    const id = 'b0ee0000-0000-4000-8000-00000000000a'
    const client = await PGlite.create()
    await client.exec(
      `CREATE TABLE "lists" ("ids" uuid[], "counts" double precision[]); INSERT INTO "lists" VALUES ('{${id}}', '{9007199254740991}')`,
    )
    const db = drizzlePg({ client })
    const [held] = await db.select({ ids: table.ids, counts: table.counts }).from(table)
    const asked: ReadonlyArray<readonly [Term, unknown]> = [
      [Eq.equals(Arr.at(lists.ids, 0), id), true],
      [Eq.equals(Arr.at(lists.ids, 0), id.toUpperCase()), false],
      [Arr.has(lists.ids, 'no uuid'), false],
      [Num.add(Arr.at(lists.counts, 0), 1), null],
    ]
    for (const [term, wanted] of asked) {
      const given = Result.getOrThrow(Drizzle.toValue(term, table))
      expect(Result.getOrNull(Expr.evalResult(term, { row: held }))).toBe(wanted)
      const [row] = await db.select({ given }).from(table)
      expect(row?.given).toBe(wanted)
    }
    await client.close()
  }, 60_000)

  it('compares two numerics that read as one number as that number', async () => {
    const Pair = Schema.Struct({ a: Schema.Finite, b: Schema.Finite })
    const pair = Path.forEnv({ row: Pair }).row
    const table = pg.pgTable('pair', {
      a: pg.numeric('a', { mode: 'number' }).notNull(),
      b: pg.numeric('b', { mode: 'number' }).notNull(),
    })
    const client = await PGlite.create()
    await client.exec(
      'CREATE TABLE "pair" ("a" numeric, "b" numeric); INSERT INTO "pair" VALUES (0.30000000000000004000001, 0.30000000000000004), (0.1, 0.2)',
    )
    const db = drizzlePg({ client })
    for (const [term, wanted] of [
      [Eq.equals(pair.a, pair.b), [true, false]],
      [Ord.gt(pair.a, pair.b), [false, false]],
      [Ord.lte(pair.a, pair.b), [true, true]],
    ] as const) {
      const given = Result.getOrThrow(Drizzle.toValue(term, table))
      const rows = await db.select({ a: table.a, b: table.b, given }).from(table)
      expect(rows.map(row => Expr.evaluate(term, { row }))).toEqual(wanted)
      expect(rows.map(row => row.given)).toEqual(wanted)
    }
    await client.close()
  }, 60_000)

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
