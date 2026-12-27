/**
 * What a ledger tells a retry by is its input's JSON: the same value is a
 * retry and another value under the id is refused, whatever the input's Schema
 * holds (#1017); and an input that is JSON already is digested as it was.
 */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { kinds } from '../../../test-support/kinds.mjs'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../src/index.js'

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, stock: Schema.Int }))
const items = sqliteTable('items', {
  id: text('id').primaryKey(),
  stock: integer('stock').notNull(),
})
const ledger = sqliteTable(
  'write_ledger',
  {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: integer('at').notNull(),
    request: text('request'),
  },
  table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
)
const Db = bind({ Item }, { Item: { table: items } })

/** A server with one ledgered increment whose input also carries `extra`. */
const serving = (extra: Schema.Struct.Fields) => {
  const restock = Mutation.write(
    'Restock',
    Write.update(
      Entity.input(
        Item,
        Schema.Struct({ id: Schema.String, quantity: Schema.Int, ...extra }),
        Object.fromEntries(
          ['quantity', ...Object.keys(extra)].map(key => [key, Entity.unmapped]),
        ) as never,
      ),
      { id: 'id', increment: { stock: 'quantity' } } as never,
    ),
  )
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    create table items (id text primary key, stock integer not null);
    create table write_ledger (
      scope text not null, operation text not null, target text not null, answer text not null,
      at integer not null, request text, primary key (scope, operation, target));
    insert into items values ('i1', 10);`)
  const server = RemoteServer.make<string, DrizzleDatabase>({
    entities: [source(Db.Item)],
    mutations: [
      RemoteServer.write(
        restock,
        writer<string>(Db.Item, { ledger: { table: ledger, scope: principal => principal } }),
      ),
    ],
  })
  const encode = Schema.encodeSync(restock.Input as unknown as Schema.Codec<unknown, unknown>)
  const send = async (value: object) => {
    const answer = await Effect.runPromise(
      RemoteServer.handlers(server, 'ada')
        .FoldkitRemoteMutate({
          requestId: 'r',
          mutation: 'Restock',
          input: encode({ id: 'i1', quantity: 2, ...value }) as never,
          operation: 'op1',
        })
        .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client: sqlite })))),
    )
    return Result.isSuccess(answer) ? 'answered' : answer.failure.message
  }
  const stored = () => ({
    stock: sqlite.prepare('select stock from items').get()?.['stock'],
    request: sqlite.prepare('select request from write_ledger').get()?.['request'],
  })
  return { send, stored }
}

describe('a ledger’s request', () => {
  it.each(kinds)('tells two values of $name apart', async ({ schema, one, other }) => {
    const { send, stored } = serving({ value: schema })
    expect(await send({ value: one() })).toBe('answered')
    expect(await send({ value: one() })).toBe('answered')
    expect(await send({ value: other() })).toMatch(/cannot be sent again/)
    expect(stored().stock).toBe(12)
  })

  it('is digested as before where the input is JSON already', async () => {
    const { send, stored } = serving({ note: Schema.optional(Schema.String) })
    await send({})
    const sent = JSON.stringify(['Restock', null, { id: 'i1', quantity: 2 }])
    expect(stored().request).toBe(createHash('sha256').update(sent).digest('hex'))
  })
})
