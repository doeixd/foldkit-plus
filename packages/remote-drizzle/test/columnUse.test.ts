// @vitest-environment node
/**
 * What a rule makes of a column is what it makes of the values the server
 * sends from it, or the rule is refused where it is registered: each type of
 * column, by each use of it (compared, listed, ordered and paged, computed
 * with, compared in a row a link leads from), on Postgres in two time zones, SQLite and D1, beside the evaluator over the
 * values sent.
 * `pnpm mutate packages/remote-drizzle/test/columnUse.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import type { AnyColumn, Table } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Schema, type Layer } from 'effect'
import { Collation, Entity, Expr, Order, Query as Body, Relation } from 'foldkit-entity'
import { Query, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { bind, databaseLayer, query, source, type DrizzleDatabase } from '../src/index.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const number = numbers(Schema.Finite)
const integer = numbers(Schema.Int)
const text = texts()
const moment = moments()
const kinds = { number, integer, text, moment }

function numbers(held: Schema.Codec<number>) {
  const T = Entity.define('T', Schema.Struct({ id: Schema.String, v: Schema.NullOr(held) }))
  const { id, v } = T.fields
  const input = { v: held, list: Schema.Array(held) }
  const all = Body.from(T)
  const byId = Body.orderBy(Order.asc(id))
  const queries = {
    equal: Query.define('equal', input, ({ input }) =>
      all.pipe(Body.where(Expr.eq(v, input.v)), byId),
    ),
    unequal: Query.define('unequal', input, ({ input }) =>
      all.pipe(Body.where(Expr.not(Expr.eq(v, input.v))), byId),
    ),
    among: Query.define('among', input, ({ input }) =>
      all.pipe(Body.where(Expr.in(v, input.list)), byId),
    ),
    less: Query.define('less', input, ({ input }) =>
      all.pipe(Body.where(Expr.lt(v, input.v)), byId),
    ),
    atMost: Query.define('atMost', input, ({ input }) =>
      all.pipe(Body.where(Expr.lte(v, input.v)), byId),
    ),
    greater: Query.define('greater', input, ({ input }) =>
      all.pipe(Body.where(Expr.gt(v, input.v)), byId),
    ),
    atLeast: Query.define('atLeast', input, ({ input }) =>
      all.pipe(Body.where(Expr.gte(v, input.v)), byId),
    ),
    computed: Query.define('computed', input, ({ input }) =>
      all.pipe(Body.where(Expr.gt(Expr.add(v, 1), input.v)), byId),
    ),
    ascending: Query.define('ascending', input, () =>
      all.pipe(Body.orderBy(Order.asc(v), Order.asc(id))),
    ),
    descending: Query.define('descending', input, () =>
      all.pipe(Body.orderBy(Order.desc(v), Order.asc(id))),
    ),
  }
  return {
    serving: (table: Table, use: Use) => {
      const Db = bind({ T }, { T: { table } })
      return RemoteServer.make<string, DrizzleDatabase>({
        entities: [source(Db.T)],
        queries: [query(queries[use], { entity: Db.T })],
      })
    },
    sending: (table: Table) => source<string>(bind({ T }, { T: { table } }).T),
    judging: (rows: ReadonlyArray<Sent>) =>
      RemoteServer.memory<string>({
        domain: Remote.define({ entities: [T], queries: Object.values(queries) }),
        rows: { T: rows },
      }).server,
  }
}

function texts() {
  const held = Schema.String
  const T = Entity.define('T', Schema.Struct({ id: Schema.String, v: Schema.NullOr(held) }))
  const { id, v } = T.fields
  const input = { v: held, list: Schema.Array(held) }
  const binary = { collation: Collation.binary }
  const all = Body.from(T)
  const byId = Body.orderBy(Order.asc(id))
  const queries = {
    equal: Query.define('equal', input, ({ input }) =>
      all.pipe(Body.where(Expr.eq(v, input.v)), byId),
    ),
    unequal: Query.define('unequal', input, ({ input }) =>
      all.pipe(Body.where(Expr.not(Expr.eq(v, input.v))), byId),
    ),
    among: Query.define('among', input, ({ input }) =>
      all.pipe(Body.where(Expr.in(v, input.list)), byId),
    ),
    less: Query.define('less', input, ({ input }) =>
      all.pipe(Body.where(Expr.lt(v, input.v, binary)), byId),
    ),
    atMost: Query.define('atMost', input, ({ input }) =>
      all.pipe(Body.where(Expr.lte(v, input.v, binary)), byId),
    ),
    greater: Query.define('greater', input, ({ input }) =>
      all.pipe(Body.where(Expr.gt(v, input.v, binary)), byId),
    ),
    atLeast: Query.define('atLeast', input, ({ input }) =>
      all.pipe(Body.where(Expr.gte(v, input.v, binary)), byId),
    ),
    computed: Query.define('computed', input, ({ input }) =>
      all.pipe(Body.where(Expr.lt(v, input.v, { collation: Collation.asciiFold })), byId),
    ),
    ascending: Query.define('ascending', input, () =>
      all.pipe(Body.orderBy(Order.asc(v, binary), Order.asc(id))),
    ),
    descending: Query.define('descending', input, () =>
      all.pipe(Body.orderBy(Order.desc(v, binary), Order.asc(id))),
    ),
  }
  return {
    serving: (table: Table, use: Use) => {
      const Db = bind({ T }, { T: { table } })
      return RemoteServer.make<string, DrizzleDatabase>({
        entities: [source(Db.T)],
        queries: [query(queries[use], { entity: Db.T })],
      })
    },
    sending: (table: Table) => source<string>(bind({ T }, { T: { table } }).T),
    judging: (rows: ReadonlyArray<Sent>) =>
      RemoteServer.memory<string>({
        domain: Remote.define({ entities: [T], queries: Object.values(queries) }),
        rows: { T: rows },
      }).server,
  }
}

const Held = Entity.define(
  'Held',
  Schema.Struct({ id: Schema.String, v: Schema.NullOr(Schema.String) }),
)
const Owner = Entity.define('Owner', Schema.Struct({ id: Schema.String }))
const Linked = Entity.relate({ Held, Owner }, { Held: { owner: Relation.one(Owner) } })
const Within = Query.define('within', { v: Schema.String }, ({ input }) =>
  Body.from(Linked.Owner).pipe(
    Body.where(Expr.exists(Linked.Held.relations.owner, Expr.eq(Linked.Held.fields.v, input.v))),
    Body.orderBy(Order.asc(Linked.Owner.fields.id)),
  ),
)
/** Each row the owner of the one of its own id, so an owner is listed where its row holds the value. */
const servingWithin = ({ table, id }: Case) => {
  const Db = bind(Linked, {
    Owner: { table },
    Held: { table, relations: { owner: { field: id } } },
  })
  return RemoteServer.make<string, DrizzleDatabase>({
    entities: [source(Db.Owner), source(Db.Held)],
    queries: [query(Within, { entity: Db.Owner })],
  })
}

/** A column read as a `Date`, under the Schema that sends one as text. */
function moments() {
  const held = Schema.DateFromString
  const T = Entity.define('T', Schema.Struct({ id: Schema.String, v: Schema.NullOr(held) }))
  const { id, v } = T.fields
  const input = { v: held, list: Schema.Array(held) }
  const binary = { collation: Collation.binary }
  const all = Body.from(T)
  const byId = Body.orderBy(Order.asc(id))
  const queries = {
    equal: Query.define('equal', input, ({ input }) =>
      all.pipe(Body.where(Expr.eq(v, input.v)), byId),
    ),
    unequal: Query.define('unequal', input, ({ input }) =>
      all.pipe(Body.where(Expr.not(Expr.eq(v, input.v))), byId),
    ),
    among: Query.define('among', input, ({ input }) =>
      all.pipe(Body.where(Expr.in(v, input.list)), byId),
    ),
    less: Query.define('less', input, ({ input }) =>
      all.pipe(Body.where(Expr.lt(v, input.v, binary)), byId),
    ),
    atMost: Query.define('atMost', input, ({ input }) =>
      all.pipe(Body.where(Expr.lte(v, input.v, binary)), byId),
    ),
    greater: Query.define('greater', input, ({ input }) =>
      all.pipe(Body.where(Expr.gt(v, input.v, binary)), byId),
    ),
    atLeast: Query.define('atLeast', input, ({ input }) =>
      all.pipe(Body.where(Expr.gte(v, input.v, binary)), byId),
    ),
    computed: Query.define('computed', input, ({ input }) =>
      all.pipe(Body.where(Expr.lt(v, input.v, { collation: Collation.asciiFold })), byId),
    ),
    ascending: Query.define('ascending', input, () =>
      all.pipe(Body.orderBy(Order.asc(v, binary), Order.asc(id))),
    ),
    descending: Query.define('descending', input, () =>
      all.pipe(Body.orderBy(Order.desc(v, binary), Order.asc(id))),
    ),
  }
  return {
    serving: (table: Table, use: Use) => {
      const Db = bind({ T }, { T: { table } })
      return RemoteServer.make<string, DrizzleDatabase>({
        entities: [source(Db.T)],
        queries: [query(queries[use], { entity: Db.T })],
      })
    },
    sending: (table: Table) => source<string>(bind({ T }, { T: { table } }).T),
    judging: (rows: ReadonlyArray<Sent>) =>
      RemoteServer.memory<string>({
        domain: Remote.define({ entities: [T], queries: Object.values(queries) }),
        rows: { T: rows },
      }).server,
  }
}

const every = [
  'equal',
  'unequal',
  'among',
  'less',
  'atMost',
  'greater',
  'atLeast',
  'computed',
  'ascending',
  'descending',
] as const
type Use = (typeof every)[number]
const compared = every.filter(use => use !== 'ascending' && use !== 'descending')

/** A row as the wire carries it. */
type Sent = {
  readonly id: string
  readonly v: string | number | null
}

interface Case {
  readonly column: string
  readonly kind: keyof typeof kinds
  /** The table in Drizzle, and the column's type in its own statement. */
  readonly table: Table
  readonly id: AnyColumn
  readonly ddl: string
  readonly stored: ReadonlyArray<string>
  /** Compared with, beside every value sent. */
  readonly asked: ReadonlyArray<string | number>
  readonly refused: ReadonlyArray<Use>
  /** Uses evaluation itself refuses over what is stored. */
  readonly unjudged?: ReadonlyArray<Use>
}

const pgCase = (
  column: string,
  kind: Case['kind'],
  v: pg.AnyPgColumnBuilder,
  stored: Case['stored'],
  asked: Case['asked'],
  refused: Case['refused'] = [],
): Case => {
  const table = pg.pgTable('t', { id: pg.text('id').primaryKey(), v })
  return { column, kind, table, id: table.id, ddl: column, stored, asked, refused }
}

const uuid = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'
/** Moments a driver's `Date` tells apart no more than by the millisecond, before 1970 too. */
const close = [
  '2026-01-01 00:00:00.123',
  '2026-01-01 00:00:00.1234',
  '2026-01-01 00:00:00.123999',
  '2026-01-01 00:00:00.124',
  '2026-01-01 00:00:00.1259996',
  '1969-12-31 23:59:59.9984',
  '1969-12-31 23:59:59.999',
  '1969-12-31 23:59:59.9996',
  '0999-01-01 00:00:00',
  '9999-12-31 23:59:59.9999',
]
/**
 * Without the ends of time (`infinity`), which a `Date` cannot hold. And in a zone of
 * its own, a time before that zone had whole minutes comes with an offset in seconds,
 * which Drizzle reads as no date: none here is older than such a zone.
 */
const zonedClose = close.filter(each => !each.startsWith('0999')).map(each => `${each}+00`)
/** What a client sends under `DateFromString`, which sends whole milliseconds. */
const wholeMoments = ['2026-01-01T00:00:00.122Z', '2026-01-10T00:00:00.000Z']
const askedOf = [
  '2026-01-01T00:00:00.122Z',
  '2026-01-01T00:00:00.1234Z',
  '2026-01-01T00:00:00Z',
  '2026-01-01T00:00:00.123+00:00',
  '2026-01-01 00:00:00.123',
  '2026-02-30T00:00:00.000Z',
  '0001-01-01T00:00:00.000Z',
  '0000-12-31T23:59:59.999Z',
  '9999-12-31T23:59:59.999Z',
  '+010000-01-01T00:00:00.000Z',
  'zz',
  '',
]
const quoted = (values: ReadonlyArray<string>) => values.map(value => `'${value}'`)
const mood = pg.pgEnum('mood', ['worst', 'best'])
const enumTable = pg.pgTable('t', { id: pg.text('id').primaryKey(), v: mood('v') })

const onPostgres: ReadonlyArray<Case> = [
  pgCase('real', 'number', pg.real('v'), ['0.1', '0.7', '0.25'], [0.1], compared),
  pgCase(
    'double precision',
    'number',
    pg.doublePrecision('v'),
    ['0.1', '0.30000000000000004', '-0.5'],
    [0.1],
  ),
  pgCase('double precision', 'integer', pg.doublePrecision('v'), ['1', '2'], [2]),
  {
    // Written past the Schema: a fraction, and a number past what an integer holds, which no sum takes.
    ...pgCase(
      'double precision',
      'integer',
      pg.doublePrecision('v'),
      ['1', '2', '1.5', '2.5', '9007199254740993', '-3'],
      [3, 9007199254740991],
    ),
    unjudged: ['computed'],
  },
  pgCase('integer', 'number', pg.integer('v'), ['1', '2', '10'], [1.5]),
  pgCase(
    'bigint',
    'integer',
    pg.bigint('v', { mode: 'number' }),
    ['1', '9007199254740990', '10'],
    [2],
  ),
  pgCase(
    'numeric',
    'number',
    pg.numeric('v', { mode: 'number' }),
    ['0.1', '1.50', '0.30000000000000004000001'],
    [1.5],
  ),
  pgCase('numeric', 'text', pg.numeric('v'), ['1.50', '9', '10'], ['1.5']),
  pgCase('text', 'text', pg.text('v'), ["'ab'", "'Ab'", "'é'"], ['b']),
  pgCase('text collate folded', 'text', pg.text('v'), ["'ab'", "'Ab'", "'b'"], ['AB', 'B']),
  pgCase('varchar(4)', 'text', pg.varchar('v', { length: 4 }), ["'ab'", "'ab  '", "'b'"], ['ab ']),
  pgCase('char(4)', 'text', pg.char('v', { length: 4 }), ["'ab'", "'ab' || chr(9)"], ['ab'], every),
  pgCase(
    'uuid',
    'text',
    pg.uuid('v'),
    [`'${uuid}'`, "'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'"],
    [uuid.toUpperCase(), 'zz', 'b', ''],
  ),
  {
    ...pgCase('mood', 'text', pg.text('v'), ["'worst'", "'best'"], ['zz', 'BEST']),
    table: enumTable,
    id: enumTable.id,
  },
  pgCase('time', 'text', pg.time('v'), ["'01:00'", "'01:00:00.5'"], ['01:00', '1:00:00']),
  pgCase('date', 'text', pg.date('v'), ["'2026-01-01'", "'2026-01-10'"], ['2026-1-1', 'zz']),
  pgCase(
    'timestamp',
    'text',
    pg.timestamp('v', { mode: 'string' }),
    quoted([...close, '0001-01-01 00:00:00', 'infinity', '-infinity']),
    [...askedOf, 'infinity'],
  ),
  pgCase('timestamp', 'text', pg.timestamp('v'), quoted(close), askedOf),
  pgCase(
    'timestamptz',
    'text',
    pg.timestamp('v', { withTimezone: true }),
    quoted(zonedClose),
    askedOf,
  ),
  pgCase('timestamp', 'moment', pg.timestamp('v'), quoted(close), wholeMoments),
  pgCase(
    'timestamptz',
    'moment',
    pg.timestamp('v', { withTimezone: true }),
    quoted(zonedClose),
    wholeMoments,
  ),
  pgCase(
    'date',
    'moment',
    pg.date('v', { mode: 'date' }),
    ["'2026-01-01'", "'2026-01-10'"],
    wholeMoments,
  ),
  pgCase(
    'timestamptz',
    'text',
    pg.timestamp('v', { withTimezone: true, mode: 'string' }),
    ["'2026-01-01 00:00:00+00'"],
    [],
    every,
  ),
]

const liteCase = (
  column: string,
  kind: Case['kind'],
  v: lite.SQLiteColumnBuilder,
  stored: Case['stored'],
  asked: Case['asked'],
  refused: Case['refused'] = [],
): Case => {
  const table = lite.sqliteTable('t', { id: lite.text('id').primaryKey(), v })
  return { column, kind, table, id: table.id, ddl: column, stored, asked, refused }
}

const onSqlite: ReadonlyArray<Case> = [
  liteCase('real', 'number', lite.real('v'), ['0.1', '0.7', '0.25'], [0.1]),
  liteCase('real', 'integer', lite.real('v'), ['1', '2', '10'], [2]),
  liteCase('integer', 'number', lite.integer('v'), ['1', '2', '1.5'], [1.5]),
  liteCase('numeric', 'number', lite.numeric('v', { mode: 'number' }), ['0.1', '1.50'], [1.5]),
  liteCase('numeric', 'text', lite.numeric('v'), ["'1.50'", "'9'", "'10'"], ['1.50'], every),
  liteCase('text', 'text', lite.text('v'), ["'ab'", "'Ab'", "'10'", "'9'"], ['b']),
  liteCase('text collate nocase', 'text', lite.text('v'), ["'ab'", "'Ab'", "'b'"], ['AB', 'B']),
  liteCase('text collate rtrim', 'text', lite.text('v'), ["'ab'", "'ab '"], ['ab  ']),
  liteCase(
    'integer',
    'text',
    lite.integer('v', { mode: 'timestamp_ms' }),
    ['1767225600123', '1767225600124', '0', '-1', '-1001'],
    askedOf,
  ),
  liteCase(
    'integer',
    'text',
    lite.integer('v', { mode: 'timestamp' }),
    ['1767225600', '1767225601', '0', '-1'],
    askedOf,
  ),
]

const statements = ({ ddl, stored }: Case): string =>
  `drop table if exists t; create table t (id text primary key, v ${ddl});
   insert into t values ${[...stored, 'null'].map((value, at) => `('r${at}', ${value})`).join(', ')}`

const pageOf = (use: Use | 'within', input: unknown, after: string | undefined) => ({
  query: use,
  input,
  window: { first: 2, ...(after === undefined ? {} : { after }) },
})
type Answer = Effect.Success<
  ReturnType<ReturnType<typeof RemoteServer.handlers>['FoldkitRemoteQuery']>
>

/** Every row listed, a page at a time, by at most one page more than there are rows. */
const listed = async (rows: number, page: (after: string | undefined) => Promise<Answer>) => {
  const seen: Array<string> = []
  let after: string | undefined
  for (let turn = 0; turn <= rows; turn++) {
    const { edges, end } = await page(after)
    seen.push(...edges.map(edge => edge.id))
    if (end._tag !== 'Cursor') return seen
    after = end.cursor
  }
  return [...seen, 'without end']
}

const refusal = /reads "v", and the column "v" is/
const asSent = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        values: Schema.Struct({ v: Schema.Union([Schema.String, Schema.Number, Schema.Null]) }),
      }),
    ),
  ),
)

/** Each use of a column beside the evaluator, over a database \`open\` fills with the case's rows. */
const uses = (each: Case, open: () => Promise<Layer.Layer<DrizzleDatabase>>) => {
  const { serving, sending, judging } = kinds[each.kind]
  // The last is the row without a value.
  const ids = [...each.stored, null].map((_, at) => `r${at}`)
  let layer: Layer.Layer<DrizzleDatabase>
  let rows: ReadonlyArray<Sent>
  beforeAll(async () => {
    layer = await open()
    const sent = await Effect.runPromise(
      sending(each.table)
        .read({ ids, fields: ['v'], principal: 'ada' })
        .pipe(Effect.provide(layer)),
    )
    rows = asSent(JSON.stringify(sent)).map(({ id, values }) => ({ id, v: values.v }))
  })

  const refused = every.filter(use => each.refused.includes(use))
  if (refused.length > 0)
    it.each(refused)('%s: refused by name', use => {
      expect(() => serving(each.table, use)).toThrow(refusal)
    })

  const served = every.filter(use => !each.refused.includes(use) && !each.unjudged?.includes(use))
  if (served.length > 0)
    it.each(served)('%s: as evaluation gives of the values sent', async use => {
      // Rows of one value sent are in the server's own order, which holds more of it (#967).
      const told = (use: Use, ids: ReadonlyArray<string>) =>
        use === 'ascending' || use === 'descending'
          ? { all: [...ids].sort(), as: ids.map(id => rows.find(row => row.id === id)?.v) }
          : ids
      const sql = RemoteServer.handlers(serving(each.table, use), 'ada').FoldkitRemoteQuery
      const memory = RemoteServer.handlers(judging(rows), 'ada').FoldkitRemoteQuery
      const held = rows.flatMap(({ v }) => (v === null ? [] : [v]))
      const asks = new Set([
        ...each.asked,
        ...held.filter(value => each.kind !== 'integer' || Number.isSafeInteger(value)),
      ])
      const lists = use === 'among' ? [[], held.filter(value => asks.has(value)), [...asks]] : [[]]
      for (const v of asks) {
        for (const list of [...lists, [v]]) {
          const input = { v, list }
          const from = await listed(rows.length, after =>
            Effect.runPromise(sql(pageOf(use, input, after)).pipe(Effect.provide(layer))),
          )
          const judged = await listed(rows.length, after =>
            Effect.runPromise(memory(pageOf(use, input, after))),
          )
          expect(told(use, from), `${use} ${JSON.stringify(input)}`).toEqual(told(use, judged))
        }
      }
    })

  if (each.kind === 'text' && served.includes('equal'))
    it('within: a row a link leads from is found by its value sent', async () => {
      const sql = RemoteServer.handlers(servingWithin(each), 'ada').FoldkitRemoteQuery
      for (const v of new Set([...each.asked, ...rows.flatMap(row => row.v ?? [])])) {
        const found = await listed(rows.length, after =>
          Effect.runPromise(sql(pageOf('within', { v }, after)).pipe(Effect.provide(layer))),
        )
        expect(found, JSON.stringify(v)).toEqual(
          rows
            .filter(row => row.v === v)
            .map(row => row.id)
            .sort(),
        )
      }
    })
}

describe.each(['UTC', 'Asia/Kolkata'])('Postgres in %s', zone => {
  const client = startPglite(PGlite)
  beforeAll(async () => {
    await client.exec(`set timezone = '${zone}'; create type mood as enum ('worst', 'best');
       create collation folded (provider = icu, locale = '@colStrength=secondary', deterministic = false)`)
  }, 60_000)
  afterAll(() => client.close())
  describe.each(onPostgres)('$column under $kind', each =>
    uses(each, async () => {
      await client.exec(statements(each))
      return databaseLayer(drizzlePg({ client }))
    }),
  )
})

describe.each(onSqlite)('SQLite $column under $kind', each =>
  uses(each, async () => {
    const client = new DatabaseSync(':memory:')
    client.exec(statements(each))
    return databaseLayer(drizzle({ client }))
  }),
)

// A database for each cell, and Miniflare is slow to make one.
vi.setConfig({ testTimeout: 60_000 })

describe('D1', () => {
  const server = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  beforeAll(async () => {
    await server.ready
  }, 60_000)
  afterAll(() => server.dispose())
  describe.each(onSqlite)('$column under $kind', each =>
    uses(each, async () => {
      const client = await server.getD1Database('DB')
      await client.batch(
        statements(each)
          .split(';')
          .map(statement => client.prepare(statement)),
      )
      return databaseLayer(drizzleD1(client))
    }),
  )
})
