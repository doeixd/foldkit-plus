// @vitest-environment node
/**
 * A field that is text may be stored in a Postgres column that is not: an enum,
 * a uuid, a date the driver gives as text. Its rules are held of the text the
 * driver gives, as a CHECK of the table and by the statement of an update.
 */
import { postgres } from '../src/pg.js'
import { PGlite } from '@electric-sql/pglite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Effect, Logger, Result, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, checkConstraints, databaseLayer, source, writer } from '../src/index.js'

postgres()

const mood = pg.pgEnum('mood', ['worst', 'best'])
const citext = pg.customType<{ data: string }>({ dataType: () => 'citext' })
const uuid = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

const Entry = Entity.define(
  'Entry',
  Schema.Struct({
    id: Schema.String,
    note: Schema.String,
    feels: Schema.Literals(['worst', 'best']),
    maybe: Schema.NullOr(Schema.Literals(['worst'])),
    named: Schema.String.check(Schema.isStartingWith('be'), Schema.isMaxCodePoints(4)),
    key: Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/), Schema.isMinLength(36)),
    day: Schema.String.check(Schema.isStartingWith('2026-')),
    at: Schema.String.check(Schema.isStartingWith('2026-01-02 ')),
    cost: Schema.String.check(Schema.isEndingWith('0')),
    revision: Schema.Int,
  }),
)
const columns = {
  id: pg.text('id').primaryKey(),
  note: pg.text('note').notNull(),
  feels: mood('feels').notNull(),
  maybe: mood('maybe'),
  named: mood('named').notNull(),
  key: pg.uuid('key').notNull(),
  day: pg.date('day').notNull(),
  at: pg.timestamp('at', { mode: 'string' }).notNull(),
  cost: pg.numeric('cost').notNull(),
  revision: pg.integer('revision').notNull(),
}
const plain = pg.pgTable('plain', columns)
const Bound = bind({ Entry }, { Entry: { table: plain } }).Entry

const held = {
  id: 'e1',
  note: 'a',
  feels: 'best',
  maybe: null,
  named: 'best',
  key: uuid,
  day: '2026-01-02',
  at: '2026-01-02 03:04:05',
  cost: '1.50',
  revision: 1,
}
/** A row that breaks one rule, in values its column takes. */
const broken = [
  ['maybe', 'best'],
  ['named', 'worst'],
  ['day', '2025-12-31'],
  ['at', '2026-01-03 03:04:05'],
  ['cost', '1.5'],
] as const

const create = (name: string, checks: string) =>
  `create table ${name} (id text primary key, note text not null, feels mood not null, maybe mood, named mood not null,
    key uuid not null, day date not null, at timestamp not null, cost numeric not null, revision integer not null${checks})`

let client: PGlite
beforeAll(async () => {
  client = await PGlite.create()
  await client.exec(`create type mood as enum ('worst', 'best')`)
}, 60_000)
afterAll(() => client.close())

const insert = (name: string, row: Readonly<Record<string, unknown>>) =>
  client.query(
    `insert into ${name} values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    Object.keys(held).map(key => row[key]),
  )

describe('a text rule over a Postgres column that is not text', () => {
  it('is a CHECK the table takes, and one that holds the rule', async () => {
    const { constraints, serverOnly } = checkConstraints(Bound)
    expect(serverOnly).toEqual([])
    const clauses = constraints.map(
      ({ constraint }) => `, ${constraint.replaceAll('"plain".', '')}`,
    )
    expect(clauses).toHaveLength(8)
    await client.exec(create('entries', clauses.join('')))
    await insert('entries', held)
    for (const [field, value] of broken) {
      await expect(
        insert('entries', { ...held, id: field, [field]: value }),
        field,
      ).rejects.toThrow('violates check constraint')
    }
  })

  it('is held by an update, of the fields it writes and those it leaves', async () => {
    await client.exec(create('plain', ''))
    const Renote = Mutation.write(
      'Renote',
      Write.update(Entity.input(Entry, Schema.Struct({ id: Schema.String, note: Schema.String })), {
        id: 'id',
      }),
    )
    const server = RemoteServer.make({
      entities: [source<undefined>(Bound)],
      mutations: [RemoteServer.write(Renote, writer<undefined>(Bound))],
    })
    const renote = (id: string) =>
      Effect.runPromise(
        RemoteServer.handlers(server, undefined)
          .FoldkitRemoteMutate({ requestId: id, mutation: 'Renote', input: { id, note: 'b' } })
          .pipe(
            Effect.result,
            Effect.map(Result.isSuccess),
            Effect.provide(databaseLayer(drizzle({ client }))),
            Effect.provide(Logger.layer([])),
          ),
      )
    await insert('plain', held)
    expect(await renote('e1')).toBe(true)
    for (const [field, value] of broken) {
      await insert('plain', { ...held, id: field, [field]: value })
      expect(await renote(field), field).toBe(false)
    }
    const { rows } = await client.query<{ id: string }>(`select id from plain where note = 'b'`)
    expect(rows).toEqual([{ id: 'e1' }])
  })

  it('is left to the server where SQL has no such text of the column', () => {
    const starts = Schema.String.check(Schema.isStartingWith('20'))
    const Kept = Entity.define(
      'Kept',
      Schema.Struct({
        id: Schema.String,
        at: starts,
        zoned: starts,
        folded: starts,
        big: starts,
        padded: Schema.Literals(['20']),
      }),
    )
    const kept = pg.pgTable('kept', {
      id: pg.text('id').primaryKey(),
      at: pg.timestamp('at').notNull(),
      zoned: pg.timestamp('zoned', { withTimezone: true, mode: 'string' }).notNull(),
      folded: citext('folded').notNull(),
      big: pg.bigint('big', { mode: 'string' }).notNull(),
      padded: pg.char('padded', { length: 3 }).notNull(),
    })
    const { constraints, serverOnly } = checkConstraints(
      bind({ Kept }, { Kept: { table: kept } }).Kept,
    )
    // A `Date` is sent as text, which SQL can write.
    expect(constraints.map(({ name }) => name)).toEqual(['kept_at_check'])
    expect(serverOnly).toEqual([
      expect.stringMatching(/^Kept\.zoned: .*a timestamp with time zone column/),
      expect.stringMatching(/^Kept\.folded: .*a citext column/),
      expect.stringMatching(/^Kept\.big: .*a bigint column/),
      expect.stringMatching(/^Kept\.padded: .*a char\(3\) column/),
    ])
  })
})
