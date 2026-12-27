// @vitest-environment node
/**
 * A page's cursor holds what its last row holds, not what the driver read of
 * it: a `Date` drops microseconds and a number drops digits, and a page after
 * such a value began at the same row again or passed over its neighbours. Each
 * type of column of both databases is paged a row at a time over values that
 * differ by less than its driver's value can, both ways, and on Postgres by a
 * session that writes times and floats otherwise at every page.
 * `pnpm mutate packages/remote-drizzle/test/exactCursor.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseLayer, entity, query, queryPlans, type OrderTerm } from '../src/index.js'
import { postgres } from '../src/pg.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Listed = Query.make('Listed', {
  Input: Schema.Struct({}),
  Result: Query.connection(Entity.define('Item', Schema.Struct({ id: Schema.String }))),
})
const refused = /not one this server minted/
type Listing = ReturnType<typeof listing>
type Table = ReturnType<typeof onPostgres> | ReturnType<typeof onSqlite>

const onPostgres = <C extends pg.PgColumnBuilder>(v: C) =>
  pg.pgTable('items', { id: pg.text('id').primaryKey(), v })
const onSqlite = <C extends lite.SQLiteColumnBuilder>(v: C) =>
  lite.sqliteTable('items', { id: lite.text('id').primaryKey(), v })

const listing = (table: Table, direction: 'asc' | 'desc') => {
  const orderBy: ReadonlyArray<OrderTerm> = [
    { key: table.v, direction },
    { key: table.id, direction },
  ]
  return query(Listed, { entity: entity('Item', table), orderBy })
}

type Layer = ReturnType<typeof databaseLayer>
const pageOf = (source: Listing, layer: Layer, window: object) =>
  Effect.runPromise(source.run({ input: {}, principal: null, window }).pipe(Effect.provide(layer)))

/** Every id listed a row at a time, from the start or back from the end; past the rows there are, it says so. */
const walked = async (
  source: Listing,
  layer: Layer,
  rows: number,
  back: boolean,
  between: (turn: number) => Promise<unknown> = async () => undefined,
) => {
  const seen: Array<string> = []
  let cursor: string | undefined
  for (let turn = 0; turn < rows; turn++) {
    await between(turn)
    const page = await pageOf(source, layer, {
      ...(back ? { last: 1 } : { first: 1 }),
      ...(cursor === undefined ? {} : { [back ? 'before' : 'after']: cursor }),
    })
    seen.push(...page.edges.map(edge => edge.id))
    const edge = back ? page.start : page.end
    if (edge._tag !== 'Cursor') return seen
    cursor = edge.cursor
  }
  return [...seen, 'and more']
}

/** A cursor as it was written before a key had a form of its own: what the driver read. */
const before = (values: ReadonlyArray<unknown>) =>
  `k:${JSON.stringify(
    values.map(value => {
      if (value instanceof Date) return { $date: isoOf(value) }
      if (typeof value === 'bigint') return { $bigint: String(value) }
      if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) }
      return value
    }),
  )}`
const isoOf = (at: Date) => (Number.isNaN(at.getTime()) ? 'Invalid Date' : at.toISOString())

/** Every row after a cursor, or that it is refused. */
const continued = (source: Listing, layer: Layer, after: string) =>
  pageOf(source, layer, { first: 20, after }).then(
    page => page.edges.map(edge => edge.id),
    (error: Error) => (refused.test(error.message) ? 'refused' : error.message),
  )

/** A column type, its values in ascending order, and cursors no value of it gives. */
interface Case {
  readonly name: string
  readonly table: Table
  readonly type: string
  readonly values: ReadonlyArray<string>
  readonly forged: ReadonlyArray<unknown>
}
interface PgCase extends Case {
  readonly table: ReturnType<typeof onPostgres>
}
const pgCase = (
  name: string,
  v: pg.PgColumnBuilder,
  type: string,
  values: ReadonlyArray<string>,
  forged: ReadonlyArray<unknown>,
): PgCase => ({ name, table: onPostgres(v), type, values: values.map(each => `'${each}'`), forged })

const moments = [
  '-infinity',
  '0044-03-15 12:00:00 BC',
  '2026-01-01 00:00:00.123111',
  '2026-01-01 00:00:00.123222',
  '2026-01-01 00:00:00.123222',
  '12026-01-01 00:00:00',
  'infinity',
]
const noMoment = [
  'zz',
  5,
  true,
  { $date: '2026-01-01T00:00:00.000Z' },
  '2026-02-30 00:00:00.000000',
  '2026-01-01 25:00:00.000000',
  '999999-01-01 00:00:00.000000',
  '0000-01-01 00:00:00.000000',
  '2026-01-01',
  '2026-01-01 00:00:00+02',
]
const days = ['-infinity', '0044-03-15 BC', '2026-01-01', '2026-01-02', '12026-01-01', 'infinity']
const noDay = ['zz', 5, '2026-02-30', '01/02/2026', '2026-01-01 00:00:00.000000']
const exact = ['0.30000000000000004000001', '0.30000000000000004000002', '1e30', 'NaN']
const wide = ['-9223372036854775808', '9007199254740992', '9007199254740993', '9223372036854775807']
const noWide = ['zz', 5.5, '9223372036854775808', '1.5', { $date: '2026-01-01T00:00:00.000Z' }]
const mood = pg.pgEnum('mood', ['worst', 'best'])
const byDeclaration = pg.pgTable('items', {
  id: pg.text('id').primaryKey(),
  v: mood('v'),
})

/** Money read in its unit and stored in the hundredth, and a time under Postgres's short name. */
const cents = pg.customType<{ data: number; driverData: number }>({
  dataType: () => 'integer',
  fromDriver: held => held / 100,
  toDriver: said => said * 100,
})
const instant = pg.customType<{ data: Date; driverData: string }>({
  dataType: () => 'timestamptz',
  fromDriver: held => new Date(held),
  toDriver: said => said.toISOString(),
})

const postgresCases: ReadonlyArray<PgCase> = [
  pgCase('timestamp as a Date', pg.timestamp('v'), 'timestamp', moments, noMoment),
  pgCase(
    'timestamp as text',
    pg.timestamp('v', { mode: 'string' }),
    'timestamp',
    moments,
    noMoment,
  ),
  pgCase(
    'timestamptz as a Date',
    pg.timestamp('v', { withTimezone: true }),
    'timestamptz',
    moments.map(each => (each.includes('infinity') ? each : each.replace(/( BC)?$/, '+00$1'))),
    noMoment,
  ),
  pgCase(
    'timestamptz as text',
    pg.timestamp('v', { withTimezone: true, mode: 'string' }),
    'timestamptz',
    moments.map(each => (each.includes('infinity') ? each : each.replace(/( BC)?$/, '+00$1'))),
    noMoment,
  ),
  pgCase('date as a Date', pg.date('v', { mode: 'date' }), 'date', days, noDay),
  pgCase('date as text', pg.date('v'), 'date', days, noDay),
  pgCase('numeric as a number', pg.numeric('v', { mode: 'number' }), 'numeric', exact, [
    'zz',
    '1e5',
    '',
    true,
  ]),
  pgCase('numeric as text', pg.numeric('v'), 'numeric', exact, ['zz', '1e5', '', true]),
  pgCase(
    'numeric as a bigint',
    pg.numeric('v', { mode: 'bigint' }),
    'numeric',
    ['9007199254740993', '9223372036854775808'],
    ['zz'],
  ),
  pgCase('bigint as a number', pg.bigint('v', { mode: 'number' }), 'bigint', wide, noWide),
  pgCase('bigint as a bigint', pg.bigint('v', { mode: 'bigint' }), 'bigint', wide, noWide),
  pgCase(
    'double precision',
    pg.doublePrecision('v'),
    'double precision',
    ['-Infinity', '0.1', '0.30000000000000004', '0.3000000000000001', 'Infinity', 'NaN'],
    ['zz', true],
  ),
  pgCase(
    'real',
    pg.real('v'),
    'real',
    ['0.1', '0.10000001', '0.10000002', '16777216', 'Infinity', 'NaN'],
    ['zz', true],
  ),
  pgCase(
    'integer',
    pg.integer('v'),
    'integer',
    ['-2147483648', '1', '1', '2147483647'],
    ['zz', 1.5, 2147483648],
  ),
  pgCase('smallint', pg.smallint('v'), 'smallint', ['-32768', '1', '32767'], ['zz', 1.5, 32768]),
  pgCase('boolean', pg.boolean('v'), 'boolean', ['false', 'false', 'true'], ['zz', 1]),
  pgCase(
    'uuid',
    pg.uuid('v'),
    'uuid',
    ['a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11', 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'],
    ['zz', 1],
  ),
  pgCase(
    'time',
    pg.time('v'),
    'time',
    ['00:00:00', '01:00:00.000001', '01:00:00.000002', '24:00:00'],
    ['zz', '25:00:00', 5],
  ),
  pgCase('text', pg.text('v'), 'text collate "C"', ['', 'A', 'a', 'é'], ['a\0', 1]),
  {
    ...pgCase('enum', pg.text('v'), 'mood', ['worst', 'worst', 'best'], ['zz', 1]),
    table: byDeclaration,
  },
]

interface LiteCase extends Case {
  readonly table: ReturnType<typeof onSqlite>
}
const liteCase = (
  name: string,
  v: lite.SQLiteColumnBuilder,
  type: string,
  values: ReadonlyArray<string>,
  forged: ReadonlyArray<unknown>,
): LiteCase => ({ name, table: onSqlite(v), type, values, forged })
/** Text held as something else, whose own form is not what the database compares. */
const loud = lite.customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  fromDriver: held => `${held}!`,
  toDriver: said => said.slice(0, -1),
})
const noNumber = [
  'zz',
  true,
  { $number: 'NaN' },
  '9223372036854775808',
  { $date: '2026-01-01T00:00:00.000Z' },
]
const whole = [
  '-9223372036854775808',
  '1',
  '9007199254740992',
  '9007199254740993',
  '9223372036854775807',
]

const sqliteCases: ReadonlyArray<LiteCase> = [
  liteCase('integer', lite.integer('v'), 'integer', whole, noNumber),
  liteCase(
    'integer as a Date of seconds',
    lite.integer('v', { mode: 'timestamp' }),
    'integer',
    ['1', '1.25', '1.5', '2'],
    noNumber,
  ),
  liteCase(
    'integer as a Date',
    lite.integer('v', { mode: 'timestamp_ms' }),
    'integer',
    ['1', '1.25', '1.5', '9007199254740993'],
    noNumber,
  ),
  liteCase(
    'integer as a boolean',
    lite.integer('v', { mode: 'boolean' }),
    'integer',
    ['0', '0', '1'],
    noNumber,
  ),
  liteCase(
    'real',
    lite.real('v'),
    'real',
    ['-9e999', '0.1', '0.30000000000000004', '0.3000000000000001', '9e999'],
    noNumber,
  ),
  liteCase(
    'numeric as a number',
    lite.numeric('v', { mode: 'number' }),
    'numeric',
    [...whole.slice(0, 2), '1.5', ...whole.slice(2)],
    noNumber,
  ),
  liteCase(
    'numeric as text',
    lite.numeric('v'),
    'numeric',
    ['0.1', '0.30000000000000004', '9007199254740993'],
    noNumber,
  ),
  liteCase('text', lite.text('v'), 'text', ["''", "'A'", "'a'", "'é'"], [1]),
  liteCase('text a column decodes', loud('v'), 'text', ["'A'", "'a'", "'b'"], [1]),
  liteCase(
    'text holding JSON',
    lite.text('v', { mode: 'json' }),
    'text',
    [`'"A"'`, `'"a"'`, "'1'"].sort(),
    [1],
  ),
]

/** Sessions that write a time, a float and a day each in their own way. */
const sessions = [
  "set timezone = 'UTC'; set datestyle = 'ISO, YMD'; set extra_float_digits = 1",
  "set timezone = 'Asia/Kolkata'; set datestyle = 'SQL, DMY'; set extra_float_digits = -10",
  "set timezone = 'America/St_Johns'; set datestyle = 'German'; set extra_float_digits = 0",
]

const statements = ({ type, values }: Case) => [
  `create table items (id text primary key, v ${type})`,
  ...values.map((value, at) => `insert into items values ('r${at}', ${value})`),
  // Two rows with no value, last both ways round.
  "insert into items values ('s', null), ('t', null)",
]

/** The ids in the order asked: the values as given, and the rows without one last ascending and first descending. */
const orderOf = ({ values }: Case, direction: 'asc' | 'desc') => {
  const ids = [...values.map((_, at) => `r${at}`), 's', 't']
  return direction === 'asc' ? ids : ids.reverse()
}
const ways = (['asc', 'desc'] as const).flatMap(direction =>
  [false, true].map(back => ({ direction, back })),
)

describe('Postgres', () => {
  const client = startPglite(PGlite)
  const sent: Array<string> = []
  const layer = databaseLayer(
    drizzlePg({ client, logger: { logQuery: text => void sent.push(text) } }),
  )
  beforeAll(async () => {
    await client.exec("create type mood as enum ('worst', 'best')")
  }, 60_000)
  afterAll(() => client.close())

  describe.each(postgresCases)('$name', each => {
    beforeAll(async () => {
      await client.exec(`${sessions[0]}; drop table if exists items`)
      for (const statement of statements(each)) await client.exec(statement)
    })

    it.each(ways)('is listed whole, $direction, back: $back', async ({ direction, back }) => {
      const order = orderOf(each, direction)
      const seen = await walked(
        listing(each.table, direction),
        layer,
        order.length + 1,
        back,
        turn => client.exec(sessions[turn % sessions.length]!),
      )
      expect(seen).toEqual(back ? [...order].reverse() : order)
    })

    it('reads no cursor from before this form as another place', async () => {
      await client.exec(sessions[0]!)
      const db = drizzlePg({ client })
      const order = orderOf(each, 'asc')
      for (const id of order) {
        const [held] = await db
          .select({ v: each.table.v })
          .from(each.table)
          .where(eq(each.table.id, id))
        const after = before([held?.v, id])
        const next = await continued(listing(each.table, 'asc'), layer, after)
        expect([order.slice(order.indexOf(id) + 1), 'refused'], after).toContainEqual(next)
      }
    })

    it('refuses a cursor its type cannot hold, and asks the database nothing', async () => {
      for (const forged of each.forged) {
        sent.length = 0
        const after = `k:${JSON.stringify([forged, 'r0'])}`
        const page = pageOf(listing(each.table, 'asc'), layer, { first: 1, after })
        await expect(page, after).rejects.toThrow(refused)
        expect(sent).toEqual([])
      }
    })
  })
})

describe('a cursor that names a row', () => {
  it('is refused where the id is not of its column, before Postgres is asked for it', async () => {
    const sent: Array<string> = []
    const client = new PGlite()
    const layer = databaseLayer(
      drizzlePg({ client, logger: { logQuery: text => void sent.push(text) } }),
    )
    const ids = [
      { table: pg.pgTable('u', { id: pg.uuid('id').primaryKey() }), bad: ['zz', '5'] },
      {
        table: pg.pgTable('i', { id: pg.integer('id').primaryKey() }),
        bad: ['zz', '2147483648', '1.5', ''],
      },
      {
        table: pg.pgTable('b', { id: pg.bigint('id', { mode: 'number' }).primaryKey() }),
        bad: ['zz', '9223372036854775808'],
      },
      { table: pg.pgTable('t', { id: pg.text('id').primaryKey() }), bad: ['a\0'] },
    ]
    try {
      for (const { table, bad } of ids) {
        const source = query(Listed, {
          entity: entity('Item', table),
          orderBy: [{ key: table.id, direction: 'asc' }],
        })
        for (const id of bad) {
          const after = `k:${JSON.stringify({ id })}`
          await expect(pageOf(source, layer, { first: 1, after }), after).rejects.toThrow(refused)
        }
      }
      expect(sent).toEqual([])
    } finally {
      await client.close()
    }
  }, 60_000)
})

describe('a page after a cursor', () => {
  const pgOrder = pg.pgTable('orders', {
    id: pg.text('id').primaryKey(),
    at: pg.timestamp('at').notNull(),
    zoned: pg.timestamp('zoned', { withTimezone: true }).notNull(),
    price: pg.numeric('price', { mode: 'number' }).notNull(),
  })
  const liteOrder = lite.sqliteTable('orders', {
    id: lite.text('id').primaryKey(),
    at: lite.integer('at', { mode: 'timestamp_ms' }).notNull(),
    zoned: lite.integer('zoned').notNull(),
    price: lite.numeric('price', { mode: 'number' }).notNull(),
  })
  const plansOf = async (table: typeof pgOrder | typeof liteOrder, layer: Layer) => {
    const plans = await Effect.runPromise(
      queryPlans(
        [table.at, table.zoned, table.price].map(key => ({
          source: query(Listed, {
            entity: entity('Item', table),
            orderBy: [
              { key, direction: 'asc' },
              { key: table.id, direction: 'asc' },
            ],
          }),
          input: {},
          principal: null,
        })),
      ).pipe(Effect.provide(layer)),
    )
    return plans.map(({ page, verdict, plan }) => [
      page,
      verdict,
      /orders_(?:at|zoned|price)/.exec(plan.join())?.[0],
    ])
  }
  const indexed = ['at', 'zoned', 'price'].flatMap(name => [
    ['first', 'served', `orders_${name}`],
    ['later', 'served', `orders_${name}`],
  ])
  const indexes = ['at', 'zoned', 'price']
    .map(name => `create index orders_${name} on orders (${name}, id);`)
    .join('')

  it('is served by the index of its order on Postgres', async () => {
    const client = new PGlite()
    try {
      await client.exec(`create table orders (id text primary key, at timestamp not null,
        zoned timestamptz not null, price numeric not null); ${indexes}
        insert into orders select n::text, now() + n * interval '1 day', now() + n * interval '1 day', n
        from generate_series(1, 2000) n; analyze orders`)
      expect(await plansOf(pgOrder, databaseLayer(drizzlePg({ client })))).toEqual(indexed)
    } finally {
      await client.close()
    }
  }, 60_000)

  it('is served by the index of its order on SQLite', async () => {
    const client = new DatabaseSync(':memory:')
    client.exec(`create table orders (id text primary key not null, at integer not null,
      zoned integer not null, price numeric not null); ${indexes}
      insert into orders values ('a', 1, 1, 1), ('b', 2, 2, 2.5), ('c', 3, 3, 3)`)
    expect(await plansOf(liteOrder, databaseLayer(drizzle({ client })))).toEqual(indexed)
    client.close()
  })
})

const sqliteDrivers = ['node:sqlite', 'D1'] as const
describe.each(sqliteDrivers)('SQLite over %s', driver => {
  let layer: Layer
  /** What the driver gives of a row's value. */
  let read: (table: LiteCase['table'], id: string) => Promise<ReadonlyArray<{ v: unknown }>>
  let run: (statement: string) => Promise<unknown>
  let close: () => unknown
  beforeAll(async () => {
    if (driver === 'node:sqlite') {
      const client = new DatabaseSync(':memory:')
      const db = drizzle({ client })
      layer = databaseLayer(db)
      read = async (table, id) => db.select({ v: table.v }).from(table).where(eq(table.id, id))
      run = async statement => client.exec(statement)
      close = () => client.close()
      return
    }
    const miniflare = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      d1Databases: ['DB'],
      host: '127.0.0.1',
      port: 0,
    })
    const database = await miniflare.getD1Database('DB')
    const db = drizzleD1(database)
    layer = databaseLayer(db)
    read = async (table, id) => db.select({ v: table.v }).from(table).where(eq(table.id, id))
    run = statement => database.prepare(statement).run()
    close = () => miniflare.dispose()
  }, 60_000)
  afterAll(() => close())

  describe.each(sqliteCases)('$name', each => {
    beforeAll(async () => {
      await run('drop table if exists items')
      for (const statement of statements(each)) await run(statement)
    })

    it.each(ways)('is listed whole, $direction, back: $back', async ({ direction, back }) => {
      const order = orderOf(each, direction)
      const seen = await walked(listing(each.table, direction), layer, order.length + 1, back)
      expect(seen).toEqual(back ? [...order].reverse() : order)
    })

    it('reads no cursor from before this form as another place', async () => {
      const order = orderOf(each, 'asc')
      for (const id of order) {
        const infinite = each.values[Number(id.slice(1))]?.includes('9e999') === true
        // D1 gave null for it, and a cursor cannot tell that null from a row without a value.
        if (driver === 'D1' && infinite) continue
        // Node's driver gives no integer past a number's own, so no cursor held one.
        const held = await read(each.table, id).catch(() => [])
        if (held.length === 0) continue
        const after = before([held[0]!.v, id])
        const next = await continued(listing(each.table, 'asc'), layer, after)
        expect([order.slice(order.indexOf(id) + 1), 'refused'], after).toContainEqual(next)
      }
    })

    it('refuses a cursor its type cannot hold', async () => {
      for (const forged of each.forged) {
        const after = `k:${JSON.stringify([forged, 'r0'])}`
        const page = pageOf(listing(each.table, 'asc'), layer, { first: 1, after })
        await expect(page, after).rejects.toThrow(refused)
      }
    })
  })
})
