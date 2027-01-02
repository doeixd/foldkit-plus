// @vitest-environment node
/**
 * A list of values bound as one parameter finds the rows a parameter each
 * would, for every kind of column a list is asked of, on SQLite and Postgres.
 * `pnpm mutate packages/remote-drizzle/test/among.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { asc, inArray, type AnyColumn, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { among } from '../src/among.js'

const NUL = String.fromCharCode(0)
const odd = `q"u,o{t}e\\d ' NULL`
const uuid = (at: number) => `00000000-0000-4000-8000-00000000000${at}`

const liteRows = lite.sqliteTable('held', {
  at: lite.integer('at').primaryKey(),
  text: lite.text('text'),
  folded: lite.text('folded'),
  whole: lite.integer('whole'),
  real: lite.real('real'),
  truth: lite.integer('truth', { mode: 'boolean' }),
  when: lite.integer('when', { mode: 'timestamp_ms' }),
  bytes: lite.blob('bytes', { mode: 'bigint' }),
})
const pgRows = pg.pgTable('held', {
  at: pg.integer('at').primaryKey(),
  text: pg.text('text'),
  id: pg.uuid('id'),
  whole: pg.integer('whole'),
  wide: pg.bigint('wide', { mode: 'bigint' }),
  exact: pg.numeric('exact'),
  real: pg.doublePrecision('real'),
  truth: pg.boolean('truth'),
  when: pg.timestamp('when'),
  short: pg.varchar('short', { length: 3 }),
})

const client = new DatabaseSync(':memory:')
const onLite = drizzle({ client })
let server: PGlite
let onPg: ReturnType<typeof drizzlePg>

beforeAll(async () => {
  client.exec(
    'create table held (at integer primary key, text text, folded text collate nocase, whole integer, real real, truth integer, "when" integer, bytes blob)',
  )
  onLite
    .insert(liteRows)
    .values([
      {
        at: 1,
        text: '1',
        folded: 'Ab',
        whole: 1,
        real: 1.5,
        truth: true,
        when: new Date(5),
        bytes: 7n,
      },
      {
        at: 2,
        text: '01',
        folded: 'ab',
        whole: 2 ** 53 - 1,
        real: 2,
        truth: false,
        when: new Date(6),
        bytes: 8n,
      },
      { at: 3, text: odd, folded: 'é' },
      { at: 4, text: 'null' },
    ])
    .run()
  server = new PGlite()
  await server.exec(
    'create table held (at integer primary key, text text, id uuid, whole integer, wide bigint, exact numeric, "real" double precision, truth boolean, "when" timestamp, short varchar(3))',
  )
  onPg = drizzlePg({ client: server })
  await onPg.insert(pgRows).values([
    {
      at: 1,
      text: '1',
      id: uuid(1),
      whole: 1,
      wide: 2n ** 60n,
      exact: '1.50',
      real: 1.5,
      truth: true,
      when: new Date(5),
      short: 'a',
    },
    {
      at: 2,
      text: '01',
      id: uuid(2),
      whole: 2,
      wide: 2n,
      exact: '2',
      real: 0.1,
      truth: false,
      when: new Date(6),
      short: 'b',
    },
    { at: 3, text: odd },
    { at: 4, text: 'NULL' },
  ])
}, 60_000)
afterAll(() => server.close())

const found = async (on: 'SQLite' | 'Postgres', where: SQL) =>
  (on === 'SQLite'
    ? onLite.select({ at: liteRows.at }).from(liteRows).where(where).orderBy(asc(liteRows.at)).all()
    : await onPg.select({ at: pgRows.at }).from(pgRows).where(where).orderBy(asc(pgRows.at))
  ).map(({ at }) => at)

const cases: ReadonlyArray<
  readonly [
    on: 'SQLite' | 'Postgres',
    what: string,
    column: AnyColumn,
    values: ReadonlyArray<unknown>,
    rows: ReadonlyArray<number>,
  ]
> = [
  ['SQLite', 'text that reads as a number', liteRows.text, ['1'], [1]],
  ['SQLite', 'text no list syntax splits', liteRows.text, [odd, 'x'], [3]],
  ['SQLite', 'text under a collation', liteRows.folded, ['AB'], [1, 2]],
  ['SQLite', 'integers up to the last safe one', liteRows.whole, [1, 2 ** 53 - 1], [1, 2]],
  ['SQLite', 'fractions', liteRows.real, [1.5, 2], [1, 2]],
  ['SQLite', 'a truth held as 0 or 1', liteRows.truth, [false], [2]],
  ['SQLite', 'a time held as a number', liteRows.when, [new Date(6)], [2]],
  ['SQLite', 'bytes', liteRows.bytes, [7n], [1]],
  ['Postgres', 'text that reads as a number', pgRows.text, ['1'], [1]],
  ['Postgres', 'text no list syntax splits', pgRows.text, [odd, 'x'], [3]],
  ['Postgres', 'the text NULL', pgRows.text, ['NULL'], [4]],
  ['Postgres', 'uuids', pgRows.id, [uuid(2), uuid(9)], [2]],
  ['Postgres', 'integers', pgRows.whole, [1, 2], [1, 2]],
  ['Postgres', 'integers past 2^53', pgRows.wide, [2n ** 60n], [1]],
  ['Postgres', 'exact decimals', pgRows.exact, ['1.5'], [1]],
  ['Postgres', 'fractions', pgRows.real, [0.1], [2]],
  ['Postgres', 'truths', pgRows.truth, [true], [1]],
  ['Postgres', 'times', pgRows.when, [new Date(6)], [2]],
  ['Postgres', 'text of a bounded length', pgRows.short, ['a'], [1]],
]

describe('A list bound as one parameter', () => {
  it.each(cases)(
    'finds on %s what a parameter each would: %s',
    async (on, _, column, values, rows) => {
      expect(await found(on, among(column, values))).toEqual(rows)
      expect(await found(on, inArray(column, [...values]))).toEqual(rows)
    },
  )

  it.each([
    ['SQLite', liteRows.text],
    ['Postgres', pgRows.text],
  ] as const)('finds nothing for a null or for no value, on %s', async (on, column) => {
    expect(await found(on, among(column, []))).toEqual([])
    expect(await found(on, among(column, [null, undefined]))).toEqual([])
    expect(await found(on, among(column, [null, '1']))).toEqual([1])
    const asked = on === 'SQLite' ? onLite.select().from(liteRows) : onPg.select().from(pgRows)
    expect(asked.where(among(column, [null, '1', '2'])).toSQL().params).toHaveLength(1)
  })

  it('takes text holding a NUL on SQLite as other text than what is before it', async () => {
    expect(await found('SQLite', among(liteRows.text, [`1${NUL}`]))).toEqual([])
  })

  it('is one parameter, which an index serves', async () => {
    const many = Array.from({ length: 5000 }, (_, at) => `t${at}`)
    client.exec('create index held_text on held (text)')
    const asked = onLite
      .select({ at: liteRows.at })
      .from(liteRows)
      .where(among(liteRows.text, many))
      .toSQL()
    expect(asked.params).toHaveLength(1)
    const plan = client.prepare(`explain query plan ${asked.sql}`).all(JSON.stringify(many))
    expect(JSON.stringify(plan)).toContain('held_text')
    const onServer = onPg.select().from(pgRows).where(among(pgRows.text, many)).toSQL()
    expect(onServer.params).toHaveLength(1)
    await server.exec('create index held_text on held (text); set enable_seqscan = off')
    const { rows } = await server.query(`explain ${onServer.sql}`, onServer.params)
    expect(JSON.stringify(rows)).toContain('held_text')
  })
})
