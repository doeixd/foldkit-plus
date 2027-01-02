/**
 * Text holding half of a surrogate pair, which no database stores in a text column: its driver writes
 * U+FFFD. A JSON column kept the half on SQLite and on a Postgres `json`, and refused the row on
 * `jsonb` as an internal error (#1013). `Write.bind` now makes every value a write holds the text a
 * store holds, so each writer is given the same. Here one input, a half in each place, is inserted
 * and written over a row through each kind of column and through the memory writer: every row, and
 * what every write answers, is the memory writer's, and holds no half. Two keys that become one text
 * are refused by name, and write nothing.
 * `pnpm mutate packages/remote-drizzle/test/heldText.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, json, jsonb, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { blob, integer as liteInteger, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { heldValue } from 'foldkit-entity/lowering'
import { Mutation, REMOTE_PROTOCOL_VERSION, Remote } from 'foldkit-remote'
import { RemoteServer, type MemoryStore } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { postgres } from '../src/pg.js'
import {
  applyEdits,
  bind,
  databaseLayer,
  source,
  writer,
  type DrizzleDatabase,
} from '../src/index.js'

postgres()

const HIGH = '\ud83d'
const LOW = '\ude00'
/** What a store holds in the place of a half. */
const HELD = '\ufffd'

const Doc = Schema.Struct({
  text: Schema.String,
  list: Schema.Array(Schema.String),
  byKey: Schema.Record(Schema.String, Schema.String),
  any: Schema.Json,
})
type Doc = typeof Doc.Type
const Item = Entity.define(
  'Item',
  Schema.Struct({ id: Schema.String, name: Schema.String, doc: Doc, at: Schema.Number }),
)
const Input = Entity.input(
  Item,
  Schema.Struct({ id: Schema.String, name: Schema.String, doc: Doc }),
)
const Create = Mutation.write('CreateItem', Write.insert(Input, { id: 'id' }))
const Edit = Mutation.write('EditItem', Write.update(Input, { id: 'id' }))

const plain: Doc = { text: 'a', list: [], byKey: {}, any: null }
const docs: Readonly<Record<string, Doc>> = {
  'no half': plain,
  'a pair': { ...plain, text: HIGH + LOW, byKey: { [HIGH + LOW]: 'a' } },
  'a high half': { ...plain, text: HIGH },
  'a low half inside text': { ...plain, text: `a${LOW}b` },
  'halves in the wrong order': { ...plain, text: LOW + HIGH },
  'a half in a list': { ...plain, list: ['a', HIGH] },
  'a half in a key': { ...plain, byKey: { [HIGH]: 'a', b: 'b' } },
  'a half deep in a value of no declared form': {
    ...plain,
    any: [{ in: [{ [`k${LOW}`]: [HIGH, 1, null, true] }] }],
  },
}
const heldDocs: Readonly<Record<string, Doc>> = {
  'no half': plain,
  'a pair': { ...plain, text: HIGH + LOW, byKey: { [HIGH + LOW]: 'a' } },
  'a high half': { ...plain, text: HELD },
  'a low half inside text': { ...plain, text: `a${HELD}b` },
  'halves in the wrong order': { ...plain, text: HELD + HELD },
  'a half in a list': { ...plain, list: ['a', HELD] },
  'a half in a key': { ...plain, byKey: { [HELD]: 'a', b: 'b' } },
  'a half deep in a value of no declared form': {
    ...plain,
    any: [{ in: [{ [`k${HELD}`]: [HELD, 1, null, true] }] }],
  },
}

const lite = new DatabaseSync(':memory:')
let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  for (const kind of ['json', 'jsonb'])
    await pglite.exec(
      `create table items_${kind} (id text primary key, name text not null, doc ${kind} not null, at integer not null default 0)`,
    )
  for (const kind of ['text', 'blob'])
    lite.exec(
      `create table items_${kind} (id text primary key, name text not null, doc ${kind} not null, at integer not null default 0)`,
    )
}, 60_000)
afterAll(() => pglite.close())

const pgColumns = {
  id: pgText('id').primaryKey(),
  name: pgText('name').notNull(),
  at: integer('at').notNull().default(0),
}
const liteColumns = {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  at: liteInteger('at').notNull().default(0),
}
const tables = {
  'Postgres json': pgTable('items_json', { ...pgColumns, doc: json('doc').$type<Doc>().notNull() }),
  'Postgres jsonb': pgTable('items_jsonb', {
    ...pgColumns,
    doc: jsonb('doc').$type<Doc>().notNull(),
  }),
  'SQLite text': sqliteTable('items_text', {
    ...liteColumns,
    doc: text('doc', { mode: 'json' }).$type<Doc>().notNull(),
  }),
  'SQLite blob': sqliteTable('items_blob', {
    ...liteColumns,
    doc: blob('doc', { mode: 'json' }).$type<Doc>().notNull(),
  }),
}
const layers = {
  'Postgres json': () => databaseLayer(drizzlePg({ client: pglite })),
  'Postgres jsonb': () => databaseLayer(drizzlePg({ client: pglite })),
  'SQLite text': () => databaseLayer(drizzle({ client: lite })),
  'SQLite blob': () => databaseLayer(drizzle({ client: lite })),
}
const kinds = ['Postgres json', 'Postgres jsonb', 'SQLite text', 'SQLite blob'] as const

/** What a client sends, and is told, through one kind of column. */
const over = (kind: (typeof kinds)[number]) => {
  const Db = bind({ Item }, { Item: { table: tables[kind] } })
  const writes = writer(Db.Item)
  const server = RemoteServer.make({
    entities: [source(Db.Item)],
    mutations: [RemoteServer.write(Create, writes), RemoteServer.write(Edit, writes)],
  })
  const handlers = RemoteServer.handlers(server, undefined)
  const run = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
    Effect.runPromise(effect.pipe(Effect.result, Effect.provide(layers[kind]())))
  const apply = applyEdits(Db.Item, { revision: 'at' })
  return {
    mutate: (mutation: string, input: unknown) =>
      run(handlers.FoldkitRemoteMutate({ requestId: 'r', mutation, input })),
    read: (id: string) => run(handlers.FoldkitRemoteRead(reading(id))),
    apply: (id: string, doc: Doc) => run(apply({ id, member: 'doc', value: doc }, 1)),
  }
}
const reading = (id: string) => ({
  version: REMOTE_PROTOCOL_VERSION,
  requests: [{ entity: 'Item', id, fields: ['name', 'doc'] }],
})

/** The same through the memory writer. */
const inMemory = () => {
  const backend = RemoteServer.memory({
    domain: Remote.define({ entities: [Item], mutations: [Create, Edit] }),
    rows: { Item: [] },
    mutations: (store: MemoryStore) =>
      [Create, Edit].map(mutation =>
        RemoteServer.write(mutation, RemoteServer.memoryWriter(store, Item)),
      ),
  })
  const handlers = RemoteServer.handlers(backend.server, undefined)
  return {
    mutate: (mutation: string, input: unknown) =>
      Effect.runPromise(
        handlers.FoldkitRemoteMutate({ requestId: 'r', mutation, input }).pipe(Effect.result),
      ),
    read: (id: string) =>
      Effect.runPromise(handlers.FoldkitRemoteRead(reading(id)).pipe(Effect.result)),
  }
}

const valuesOf = (answer: Result.Result<{ readonly entities: ReadonlyArray<unknown> }, unknown>) =>
  Result.map(answer, ({ entities }) => entities)
const rowIs = (id: string, doc: Doc) =>
  Result.succeed([
    expect.objectContaining({ id, values: expect.objectContaining({ name: HELD, doc }) }),
  ])

const memory = inMemory()
const stores = [
  ['the memory writer', () => memory] as const,
  ...kinds.map(kind => [kind, () => over(kind)] as const),
]

describe.each(stores)('%s', (_, open) => {
  it.each(Object.keys(docs))('an insert holds and answers %s as a store does', async name => {
    const { mutate, read } = open()
    const id = `insert ${name}`
    const answer = await mutate('CreateItem', { id, name: HIGH, doc: docs[name] })
    expect(valuesOf(answer)).toEqual(rowIs(id, heldDocs[name]!))
    expect(valuesOf(await read(id))).toEqual(rowIs(id, heldDocs[name]!))
  })

  it.each(Object.keys(docs))('an update holds and answers %s as a store does', async name => {
    const { mutate, read } = open()
    const id = `update ${name}`
    await mutate('CreateItem', { id, name: 'a', doc: { ...plain, text: 'before' } })
    const answer = await mutate('EditItem', { id, name: HIGH, doc: docs[name] })
    expect(valuesOf(answer)).toEqual(rowIs(id, heldDocs[name]!))
    expect(valuesOf(await read(id))).toEqual(rowIs(id, heldDocs[name]!))
  })

  it.each([
    ['a record', { ...plain, byKey: { [HIGH]: 'a', [LOW]: 'b' } }],
    ['a value deep in a list', { ...plain, any: [{ in: { [HIGH]: 1, [HELD]: 2 } }] }],
  ])('two keys that become one are refused by name, in %s', async (where, doc) => {
    const { mutate, read } = open()
    const id = `two keys in ${where}`
    const refused = Result.fail(
      expect.objectContaining({
        message: 'Item: doc would hold two keys that are the same text once stored',
      }),
    )
    expect(await mutate('CreateItem', { id, name: 'a', doc })).toEqual(refused)
    await mutate('CreateItem', { id, name: HIGH, doc: plain })
    expect(await mutate('EditItem', { id, name: 'b', doc })).toEqual(refused)
    expect(valuesOf(await read(id))).toEqual(rowIs(id, plain))
  })
})

describe.each(kinds)('a journal’s edit, %s', kind => {
  it.each(Object.keys(docs))('holds %s as a store does', async name => {
    const { mutate, read, apply } = over(kind)
    const id = `edit ${name}`
    await mutate('CreateItem', { id, name: HIGH, doc: plain })
    expect(await apply(id, docs[name]!)).toEqual(Result.succeed(undefined))
    expect(valuesOf(await read(id))).toEqual(rowIs(id, heldDocs[name]!))
  })

  it('refuses two keys that become one', async () => {
    const { mutate, read, apply } = over(kind)
    await mutate('CreateItem', { id: 'edit two', name: HIGH, doc: plain })
    const applied = await apply('edit two', { ...plain, byKey: { [HIGH]: 'a', [LOW]: 'b' } })
    expect(applied).toEqual(
      Result.fail(
        expect.objectContaining({
          message: 'Item: doc would hold two keys that are the same text once stored',
        }),
      ),
    )
    expect(valuesOf(await read('edit two'))).toEqual(rowIs('edit two', plain))
  })
})

it('a client shows what the store will hold, before the server answers', () => {
  for (const [name, doc] of Object.entries(docs))
    expect(
      Result.map(Write.bind(Create.write, { id: LOW, name: HIGH, doc }), ({ id, values }) => ({
        id,
        ...values,
      })),
    ).toEqual(Result.succeed({ id: HELD, name: HELD, doc: heldDocs[name] }))
})

it('a value with no half is given back as it is, a value of a class whole', () => {
  const doc = { ...plain, any: [new Date(0), new Uint8Array([1])] }
  const held = heldValue(doc)
  expect(Option.getOrThrow(held)).toBe(doc)
  // What a custom column type's driver takes, which a copy of its keys is not.
  class Money {
    constructor(readonly unit: string) {}
  }
  const money = new Money(HIGH)
  expect(Option.getOrThrow(heldValue(money))).toBe(money)
})
