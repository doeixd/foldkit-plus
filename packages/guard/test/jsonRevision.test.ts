// @vitest-environment node
/**
 * A write expecting a revision that is a JSON value: a database that hands
 * the stored value back with its keys in another order (Postgres `jsonb`) has
 * not moved the row.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { bind, databaseLayer, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer, type EntityWriter } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const User = Schema.Struct({ id: Schema.String })
type User = typeof User.Type
const Version = Schema.Struct({ a: Schema.Number, b: Schema.Number })

const docs = sqliteTable('docs', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  version: text('version', { mode: 'json' }).notNull(),
})
const Fields = Entity.define(
  'Doc',
  Schema.Struct({ id: Schema.String, title: Schema.String, version: Version }),
)
const G = Guards.declare('JsonRevision', User, () => ({}), {
  key: user => user.id,
  unguarded: 'allow',
})
const Doc = Fields.pipe(
  Guards.attach(G, {
    row: {
      Read: [Guards.anyone],
      Create: [Guards.anyone],
      Update: [Guards.anyone],
      Delete: [Guards.anyone],
    },
  }),
)
const Policy = GuardPolicy.implement(G, {})
const Db = bind({ Doc }, { Doc: { table: docs, visible: GuardDrizzle.visible(Policy, [Doc]).Doc } })

const RetitleAt = Mutation.write(
  'RetitleAt',
  Write.update(
    Entity.input(Doc, Schema.Struct({ id: Schema.String, title: Schema.String, version: Version })),
    { id: 'id', expect: 'version' },
  ),
)

const open = () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    create table docs (id text primary key, title text not null, version text not null);
    insert into docs values ('d1', 'Own', '{"b":2,"a":1}');
  `)
  const bare = writer<Option.Option<User>>(Db.Doc)
  const landed: Array<unknown> = []
  // The SQL `where version = ?` compares text, which is the database's business
  // (jsonb compares values); the check under test is the guard's own.
  const watching: EntityWriter<Option.Option<User>, DrizzleDatabase> = {
    ...bare,
    update: context =>
      Effect.sync(() => landed.push(context.id)).pipe(
        Effect.andThen(bare.update({ ...context, expect: Option.none() })),
      ),
  }
  const server = RemoteServer.make<Option.Option<User>, DrizzleDatabase>({
    entities: [],
    mutations: [RemoteServer.write(RetitleAt, GuardServer.writer(Doc, Policy, watching))],
  })
  const layer = databaseLayer(drizzle({ client: sqlite }))
  const retitle = (version: unknown) =>
    Effect.runPromise(
      RemoteServer.handlers(server, Option.some({ id: 'ada' }))
        .FoldkitRemoteMutate({
          requestId: 'r',
          mutation: 'RetitleAt',
          input: { id: 'd1', title: 'Mine', version },
        })
        .pipe(Effect.result, Effect.provide(layer)),
    )
  return { retitle, landed }
}

describe('a write expecting a JSON revision', () => {
  it('is not a conflict when the stored value comes back with its keys reordered', async () => {
    const { retitle, landed } = open()
    expect(await retitle({ a: 1, b: 2 })).toMatchObject({ _tag: 'Success' })
    expect(landed).toEqual(['d1'])
  })

  it('is a conflict when the stored value really differs', async () => {
    const { retitle, landed } = open()
    expect(await retitle({ a: 1, b: 3 })).toMatchObject({
      _tag: 'Failure',
      failure: { refusal: { _tag: 'Conflict' } },
    })
    expect(landed).toEqual([])
  })
})
