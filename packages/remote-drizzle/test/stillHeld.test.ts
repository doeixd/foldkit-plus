// @vitest-environment node
/**
 * A write judged in memory lands only while its row holds what it was judged by, as it is
 * stored: a change its column's `=` does not see (a letter's case under NOCASE) sends it round
 * again, and a value the driver gives less of (a timestamp's microseconds, a numeric's digits)
 * is still the one read. A delete that expects a value is held to that value as it was sent.
 * `pnpm mutate packages/remote-drizzle/test/stillHeld.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import type { Table } from 'drizzle-orm'
import { Effect, Schema, type Layer } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer, type DrizzleDatabase } from '../src/index.js'

postgres()

/** The value a rule refuses: a rule of its own, which no SQL states, so the field is judged in memory. */
const REFUSED = 'refused'
const stated = Schema.makeFilter((value: unknown) => value !== REFUSED)

interface Case {
  readonly column: string
  /** The column as SQL declares it. */
  readonly type: string
  readonly table: Table
  readonly held: Schema.Codec<unknown, unknown>
  /** What is stored at first, as SQL. */
  readonly stored: string
  /** Another value, stored between the judgement and the statement. */
  readonly moved?: string
  /** What is stored, as it is sent: what a delete expects. */
  readonly sent?: unknown
  /** Another value, stored between the judgement of what a delete expects and the delete, as SQL. */
  readonly swapped?: string
  /** Another value the column's own `=` finds equal to it. */
  readonly near?: unknown
}

const T = (held: Case['held']) =>
  Entity.define('T', Schema.Struct({ id: Schema.String, v: held, n: Schema.Int }))

const server = (each: Case) => {
  const Row = T(each.held)
  const Db = bind({ T: Row }, { T: { table: each.table } })
  const through = writer<null>(Db.T)
  const set = Entity.input(Row, Schema.Struct({ id: Schema.String, n: Schema.Int }))
  const gone = Entity.input(Row, Schema.Struct({ id: Schema.String, v: each.held }))
  return RemoteServer.make<null, DrizzleDatabase>({
    entities: [],
    mutations: [
      RemoteServer.write(Mutation.write('Set', Write.update(set, { id: 'id' })), through),
      RemoteServer.write(
        Mutation.write('Delete', Write.delete(gone, { id: 'id', expect: 'v' })),
        through,
      ),
    ],
  })
}

const send = (
  each: Case,
  layer: Layer.Layer<DrizzleDatabase>,
  mutation: 'Set' | 'Delete',
  input: unknown,
) =>
  Effect.runPromise(
    RemoteServer.handlers(server(each), null)
      .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
      .pipe(Effect.result, Effect.provide(layer)),
  )

/** A database holding one row, and what it is told of a statement about to run. */
interface Opened {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly rows: () => Promise<ReadonlyArray<Record<string, unknown>>>
}
type Open = (each: Case, before: Before) => Promise<Opened>
/** SQL to run before the first statement that starts so. */
interface Before {
  readonly verb: string
  readonly run: string | undefined
}

/** Runs `change` once, as the first statement of `verb` is about to run. */
const meddling = ({ verb, run }: Before, exec: (change: string) => void) => {
  let change = run
  return {
    logQuery: (statement: string) => {
      if (change === undefined || !statement.startsWith(verb)) return
      const now = change
      change = undefined
      exec(now)
    },
  }
}

const judged = (open: Open, cases: ReadonlyArray<Case>) => {
  describe.each(cases)('$column', each => {
    it('lands over a row that is as it was read', async () => {
      const { layer, rows } = await open(each, { verb: 'update', run: undefined })
      expect(await send(each, layer, 'Set', { id: 'a', n: 2 })).toMatchObject({
        _tag: 'Success',
      })
      expect(await rows()).toMatchObject([{ n: 2 }])
    })
    const { moved, sent, near, swapped } = each
    if (moved !== undefined)
      it('judges again a row that moved, by the value it moved to', async () => {
        const { layer, rows } = await open(each, {
          verb: 'update',
          run: `update t set v = ${moved}`,
        })
        expect(await send(each, layer, 'Set', { id: 'a', n: 2 })).toMatchObject({
          _tag: 'Failure',
          failure: { refusal: { _tag: 'Invalid' } },
        })
        expect(await rows()).toMatchObject([{ n: 1 }])
      })
    if (sent !== undefined)
      it('deletes the row that holds the value expected', async () => {
        const { layer, rows } = await open(each, { verb: 'delete', run: undefined })
        expect(await send(each, layer, 'Delete', { id: 'a', v: sent })).toMatchObject({
          _tag: 'Success',
        })
        expect(await rows()).toEqual([])
      })
    if (swapped !== undefined)
      it('deletes no row whose value moved after it was judged', async () => {
        const { layer, rows } = await open(each, {
          verb: 'delete',
          run: `update t set v = ${swapped}`,
        })
        expect(await send(each, layer, 'Delete', { id: 'a', v: sent })).toMatchObject({
          _tag: 'Failure',
          failure: { refusal: { _tag: 'Conflict' } },
        })
        expect(await rows()).toHaveLength(1)
      })
    if (near !== undefined)
      it('deletes no row that holds another value than the one expected', async () => {
        const { layer, rows } = await open(each, { verb: 'delete', run: undefined })
        expect(await send(each, layer, 'Delete', { id: 'a', v: near })).toMatchObject({
          _tag: 'Failure',
          failure: { refusal: { _tag: 'Conflict' } },
        })
        expect(await rows()).toHaveLength(1)
      })
  })
}

const Text = Schema.String.check(stated)
const Real = Schema.Finite.check(stated)
const Said = Schema.Struct({ says: Schema.String }).check(stated)
const Pair = Schema.Struct({ b: Schema.Finite, a: Schema.Finite }).check(stated)
const at = '2023-11-14T22:13:20.123Z'
const beside = '2023-11-14T22:13:20.124Z'

const create = ({ type, stored }: Case) =>
  `create table t (id text primary key, v ${type}, n integer not null);
   insert into t values ('a', ${stored}, 1)`

const liteTable = (v: lite.SQLiteColumnBuilder) =>
  lite.sqliteTable('t', { id: lite.text('id').primaryKey(), v, n: lite.integer('n').notNull() })
const onSqlite: ReadonlyArray<Case> = [
  {
    column: 'text under NOCASE',
    type: 'text collate nocase',
    table: liteTable(lite.text('v').notNull()),
    held: Text,
    stored: "'Refused'",
    moved: "'refused'",
    sent: 'Refused',
    near: 'REFUSED',
  },
  {
    column: 'text under RTRIM',
    type: 'text collate rtrim',
    table: liteTable(lite.text('v').notNull()),
    held: Text,
    stored: "'refused  '",
    moved: "'refused'",
    sent: 'refused  ',
    near: 'refused ',
  },
  {
    column: 'JSON the database spaced',
    type: 'text',
    table: liteTable(lite.text('v', { mode: 'json' }).notNull()),
    held: Pair,
    stored: `'{"b": 1.0, "a": 2}'`,
    swapped: `'{"b": 2, "a": 1}'`,
    sent: { a: 2, b: 1 },
    near: { a: 1, b: 2 },
  },
  {
    column: 'a JSON number past what a number holds',
    type: 'text',
    table: liteTable(lite.text('v', { mode: 'json' }).notNull()),
    held: Pair,
    stored: `'{"a": 9007199254740993, "b": 0.30000000000000004000001}'`,
    sent: { a: 9007199254740992, b: 0.30000000000000004 },
    near: { a: 9007199254740994, b: 0.3 },
  },
  {
    column: 'no JSON',
    type: 'text',
    table: liteTable(lite.text('v', { mode: 'json' })),
    held: Schema.NullOr(Pair),
    stored: 'null',
    sent: null,
    near: { a: 1, b: 2 },
  },
  {
    column: 'a JSON list beside a longer one',
    type: 'text',
    table: liteTable(lite.text('v', { mode: 'json' }).notNull()),
    held: Schema.Array(Schema.Finite),
    stored: "'[1, 2]'",
    sent: [1, 2],
    near: [1, 2, 3],
  },
  {
    column: 'a JSON list beside a shorter one',
    type: 'text',
    table: liteTable(lite.text('v', { mode: 'json' }).notNull()),
    held: Schema.Array(Schema.Finite),
    stored: "'[1, 2]'",
    sent: [1, 2],
    near: [1],
  },
  {
    column: 'JSON kept as bytes',
    type: 'blob',
    table: liteTable(lite.blob('v', { mode: 'json' }).notNull()),
    held: Schema.Array(Schema.Finite),
    // Six bytes, which SQLite would take for a list in its own binary JSON.
    stored: "cast('[1, 2]' as blob)",
    sent: [1, 2],
    near: [2, 1],
  },
  {
    column: 'a real of seventeen digits',
    type: 'real',
    table: liteTable(lite.real('v').notNull()),
    held: Real,
    stored: '0.1 + 0.2',
    sent: 0.1 + 0.2,
    near: 0.3,
  },
  {
    column: 'milliseconds',
    type: 'integer',
    table: liteTable(lite.integer('v', { mode: 'timestamp_ms' }).notNull()),
    held: Text,
    stored: '1700000000123',
    sent: at,
    near: beside,
  },
  {
    column: 'nothing',
    type: 'text',
    table: liteTable(lite.text('v')),
    held: Schema.NullOr(Schema.String).check(stated),
    stored: 'null',
    moved: "'refused'",
    sent: null,
    near: 'null',
  },
]

describe('SQLite', () => {
  judged(async (each, before) => {
    const client = new DatabaseSync(':memory:')
    client.exec(create(each))
    return {
      layer: databaseLayer(
        drizzle({ client, logger: meddling(before, change => client.exec(change)) }),
      ),
      rows: async () => client.prepare('select * from t').all(),
    }
  }, onSqlite)
})

describe('D1', () => {
  const miniflare = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  beforeAll(async () => {
    await miniflare.ready
  }, 60_000)
  afterAll(() => miniflare.dispose())
  judged(async (each, before) => {
    const client = await miniflare.getD1Database('DB')
    await client.batch(
      `drop table if exists t;${create(each)}`.split(';').map(one => client.prepare(one)),
    )
    return {
      layer: databaseLayer(
        drizzleD1(client, {
          logger: meddling(before, change => void client.prepare(change).run()),
        }),
      ),
      rows: async () => (await client.prepare('select * from t').all()).results,
    }
  }, onSqlite)
})

const pgTable = (v: pg.AnyPgColumnBuilder) =>
  pg.pgTable('t', { id: pg.text('id').primaryKey(), v, n: pg.integer('n').notNull() })
const onPostgres: ReadonlyArray<Case> = [
  {
    column: 'text under a collation that folds case',
    type: 'text collate folded',
    table: pgTable(pg.text('v').notNull()),
    held: Text,
    stored: "'Refused'",
    moved: "'refused'",
    sent: 'Refused',
    near: 'REFUSED',
  },
  {
    column: 'a timestamp with microseconds',
    type: 'timestamp',
    table: pgTable(pg.timestamp('v').notNull()),
    held: Text,
    stored: "'2023-11-14 22:13:20.123456'",
    sent: at,
    near: beside,
  },
  {
    column: 'a timestamptz its database set to now()',
    type: 'timestamptz default now()',
    table: pgTable(pg.timestamp('v', { withTimezone: true }).notNull()),
    held: Text,
    stored: 'default',
    near: beside,
  },
  {
    column: 'a timestamptz with microseconds',
    type: 'timestamptz',
    table: pgTable(pg.timestamp('v', { withTimezone: true }).notNull()),
    held: Text,
    stored: "'2023-11-14 22:13:20.123456+00'",
    sent: at,
    near: beside,
  },
  {
    column: 'a timestamp of the year 50',
    type: 'timestamp',
    table: pgTable(pg.timestamp('v').notNull()),
    held: Text,
    stored: "'0050-01-01 00:00:00'",
  },
  {
    column: 'a numeric past what a number holds',
    type: 'numeric',
    table: pgTable(pg.numeric('v', { mode: 'number' }).notNull()),
    held: Real,
    stored: '0.30000000000000004000001',
  },
  {
    column: 'a bigint past what a number holds',
    type: 'bigint',
    table: pgTable(pg.bigint('v', { mode: 'number' }).notNull()),
    held: Real,
    stored: '9007199254740993',
  },
  {
    column: 'json',
    type: 'json',
    table: pgTable(pg.json('v').notNull()),
    held: Pair,
    stored: `'{"b": 1.0, "a": 2}'`,
    swapped: `'{"b": 2, "a": 1}'`,
    sent: { a: 2, b: 1 },
    near: { a: 1, b: 2 },
  },
  {
    column: 'JSON holding a NUL, which is never sent',
    type: 'json',
    table: pgTable(pg.json('v').notNull()),
    held: Said,
    stored: `'{"says":"a\\u0000b"}'`,
    near: { says: 'ab' },
  },
  {
    column: 'JSON holding the letters of a NUL',
    type: 'json',
    table: pgTable(pg.json('v').notNull()),
    held: Said,
    stored: `'{"says":"a\\\\u0000b"}'`,
    sent: { says: 'a\\u0000b' },
    near: { says: 'a\\u0000c' },
  },
  {
    column: 'a point',
    type: 'point',
    table: pgTable(pg.point('v').notNull()),
    held: Schema.Tuple([Schema.Finite, Schema.Finite]).check(stated),
    stored: "'(1.50, 2)'",
    sent: [1.5, 2],
    near: [2, 1.5],
  },
  {
    column: 'a list of JSON',
    type: 'json[]',
    table: pgTable(pg.json('v').array().notNull()),
    held: Schema.Array(Pair).check(stated),
    stored: `array['{"b": 1.0, "a": 2}'::json]`,
    sent: [{ a: 2, b: 1 }],
    near: [{ a: 1, b: 2 }],
  },
  {
    column: 'a JSON number past what a number holds',
    type: 'jsonb',
    table: pgTable(pg.jsonb('v').notNull()),
    held: Pair,
    stored: `'{"a": 9007199254740993, "b": 0.30000000000000004000001}'`,
    sent: { a: 9007199254740992, b: 0.30000000000000004 },
    near: { a: 9007199254740994, b: 0.3 },
  },
  {
    column: 'no json',
    type: 'json',
    table: pgTable(pg.json('v')),
    held: Schema.NullOr(Pair),
    stored: 'null',
    sent: null,
    near: { a: 1, b: 2 },
  },
  {
    column: 'a json null',
    type: 'json',
    table: pgTable(pg.json('v')),
    held: Schema.NullOr(Pair),
    stored: "'null'",
    sent: null,
    near: { a: 1, b: 2 },
  },
  {
    column: 'jsonb',
    type: 'jsonb',
    table: pgTable(pg.jsonb('v').notNull()),
    held: Pair,
    stored: `'{"b": 1.0, "a": 2}'`,
    swapped: `'{"b": 2, "a": 1}'`,
    sent: { a: 2, b: 1 },
    near: { a: 1, b: 2 },
  },
  {
    column: 'nothing',
    type: 'text',
    table: pgTable(pg.text('v')),
    held: Schema.NullOr(Schema.String).check(stated),
    stored: 'null',
    moved: "'refused'",
    sent: null,
    near: 'null',
  },
]

describe('Postgres', () => {
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(
      "create collation folded (provider = icu, locale = '@colStrength=secondary', deterministic = false)",
    )
  }, 60_000)
  afterAll(() => client.close())
  judged(async (each, before) => {
    await client.exec(`drop table if exists t; ${create(each)}`)
    return {
      layer: databaseLayer(
        drizzlePg({ client, logger: meddling(before, change => void client.exec(change)) }),
      ),
      rows: async () => (await client.query<Record<string, unknown>>('select * from t')).rows,
    }
  }, onPostgres)
})
