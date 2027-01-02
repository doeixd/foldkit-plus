// @vitest-environment node
/**
 * A value a database hands back is the one it was given, whatever order its
 * keys come back in: Postgres `jsonb` keeps a record's keys by their length,
 * and writes a number its own way. So a write sent again after its answer was
 * lost is answered as landed, and one that misses is told why: not that the
 * row moved, when it holds the revision expected.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { integer as pgInteger, json, jsonb, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Expr, Write } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer } from '../src/index.js'

postgres()

const Meta = Schema.Struct({
  zeta: Schema.Finite,
  a: Schema.Record(Schema.String, Schema.NullOr(Schema.Finite)),
  tags: Schema.Array(Schema.Struct({ name: Schema.String, n: Schema.Finite })),
})
const Doc = Entity.define(
  'Doc',
  Schema.Struct({
    id: Schema.String,
    state: Schema.String,
    meta: Meta,
    version: Meta,
    revision: Schema.Int,
  }),
)

const given: typeof Meta.Type = {
  zeta: 1,
  a: { longest: 5, b: 100, none: null },
  tags: [
    { name: 'one', n: 1 },
    { name: 'two', n: 1e21 },
  ],
}
const other: typeof Meta.Type = { ...given, a: { longest: 5, b: 101, none: null } }
/** The same value as a database may hold it: its keys in another order, its numbers written otherwise. */
const heldText =
  '{"a":{"b":1e2,"none":null,"longest":5},"tags":[{"n":1.0,"name":"one"},{"n":1e21,"name":"two"}],"zeta":1.0}'

const revised = Entity.input(
  Doc,
  Schema.Struct({ id: Schema.String, meta: Meta, revision: Schema.Int }),
)
const Pinned = Mutation.write('Pinned', Write.update(revised, { id: 'id', expect: 'revision' }))
const WhileDraft = Mutation.write(
  'WhileDraft',
  Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, meta: Meta })), {
    id: 'id',
    when: () => Expr.eq(Doc.fields.state, 'draft'),
  }),
)
const versioned = Entity.input(
  Doc,
  Schema.Struct({ id: Schema.String, state: Schema.String, version: Meta }),
)
const Rename = Mutation.write(
  'Rename',
  Write.update(versioned, {
    id: 'id',
    expect: 'version',
    when: () => Expr.eq(Doc.fields.state, 'draft'),
  }),
)
const Discard = Mutation.write(
  'Discard',
  Write.delete(Entity.input(Doc, Schema.Struct({ id: Schema.String, version: Meta })), {
    id: 'id',
    expect: 'version',
    when: () => Expr.eq(Doc.fields.state, 'draft'),
  }),
)
const mutations = [Pinned, WhileDraft, Rename, Discard]

const lite = sqliteTable('docs', {
  id: text('id').primaryKey(),
  state: text('state').notNull(),
  meta: text('meta', { mode: 'json' }).notNull(),
  version: text('version', { mode: 'json' }).notNull(),
  revision: integer('revision').notNull(),
})
const pgColumns = {
  id: pgText('id').primaryKey(),
  state: pgText('state').notNull(),
  version: jsonb('version').notNull(),
  revision: pgInteger('revision').notNull(),
}
const binary = pgTable('docs_b', { ...pgColumns, meta: jsonb('meta').notNull() })
const textual = pgTable('docs_t', { ...pgColumns, meta: json('meta').notNull() })

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  for (const [table, type] of [
    ['docs_b', 'jsonb'],
    ['docs_t', 'json'],
  ])
    await pglite.exec(
      `create table ${table} (id text primary key, state text not null, meta ${type} not null, version jsonb not null, revision integer not null)`,
    )
}, 60_000)
afterAll(() => pglite.close())

const values = `('d1', 'live', '${heldText}', '${heldText}', 2)`
const served = (table: typeof lite | typeof binary | typeof textual) => {
  const through = writer<undefined>(bind({ Doc }, { Doc: { table } }).Doc)
  return RemoteServer.make({
    entities: [],
    mutations: mutations.map(mutation => RemoteServer.write(mutation, through)),
  })
}
const sent = (mutation: string, input: unknown) => ({ requestId: 'r1', mutation, input })

const onPostgres =
  (name: string, table: typeof binary | typeof textual) =>
  async (mutation: string, input: unknown) => {
    await pglite.exec(
      `delete from ${name}; insert into ${name} (id, state, meta, version, revision) values ${values}`,
    )
    return Effect.runPromise(
      RemoteServer.handlers(served(table), undefined)
        .FoldkitRemoteMutate(sent(mutation, input))
        .pipe(Effect.result, Effect.provide(databaseLayer(drizzlePg({ client: pglite })))),
    )
  }

const backends = [
  {
    name: 'the memory writer',
    send: (mutation: string, input: unknown) => {
      const backend = RemoteServer.memory({
        domain: Remote.define({ entities: [Doc], mutations }),
        rows: {
          Doc: [
            {
              id: 'd1',
              state: 'live',
              meta: Schema.decodeUnknownSync(Meta)(JSON.parse(heldText)),
              version: Schema.decodeUnknownSync(Meta)(JSON.parse(heldText)),
              revision: 2,
            },
          ],
        },
        mutations: store =>
          mutations.map(each => RemoteServer.write(each, RemoteServer.memoryWriter(store, Doc))),
      })
      return Effect.runPromise(
        RemoteServer.handlers(backend.server, undefined)
          .FoldkitRemoteMutate(sent(mutation, input))
          .pipe(Effect.result),
      )
    },
  },
  {
    name: 'SQLite json text',
    send: (mutation: string, input: unknown) => {
      const client = new DatabaseSync(':memory:')
      client.exec(
        `create table docs (id text primary key, state text not null, meta text not null, version text not null, revision integer not null);
         insert into docs values ${values}`,
      )
      return Effect.runPromise(
        RemoteServer.handlers(served(lite), undefined)
          .FoldkitRemoteMutate(sent(mutation, input))
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      )
    },
  },
  { name: 'Postgres jsonb', send: onPostgres('docs_b', binary) },
  { name: 'Postgres json', send: onPostgres('docs_t', textual) },
]

const refused = (tag: string) => ({ _tag: 'Failure', failure: { refusal: { _tag: tag } } })

describe.each(backends)('a record held in another key order, by $name', ({ send }) => {
  it('is what a pinned write sent again finds landed, and another value is not', async () => {
    expect(await send('Pinned', { id: 'd1', meta: given, revision: 1 })).toMatchObject({
      _tag: 'Success',
    })
    const turned = { ...given, tags: [...given.tags].reverse() }
    for (const [meta, revision] of [
      [other, 1],
      [turned, 1],
      // Another write came between: the row is two on.
      [given, 0],
    ])
      expect(await send('Pinned', { id: 'd1', meta, revision })).toMatchObject(refused('Conflict'))
  })

  it('is what a write under a precondition, sent again, finds landed, and another value is not', async () => {
    expect(await send('WhileDraft', { id: 'd1', meta: given })).toMatchObject({ _tag: 'Success' })
    expect(await send('WhileDraft', { id: 'd1', meta: other })).toMatchObject(refused('Unmet'))
  })

  it('is the revision expected, so a miss is told as the precondition it did not meet', async () => {
    expect(await send('Rename', { id: 'd1', state: 'done', version: given })).toMatchObject(
      refused('Unmet'),
    )
    expect(await send('Rename', { id: 'd1', state: 'done', version: other })).toMatchObject(
      refused('Conflict'),
    )
    expect(await send('Discard', { id: 'd1', version: given })).toMatchObject(refused('Unmet'))
    expect(await send('Discard', { id: 'd1', version: other })).toMatchObject(refused('Conflict'))
  })
})
