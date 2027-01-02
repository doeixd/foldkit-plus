// @vitest-environment node
/**
 * An update moves each of its row's revisions on by one, once (#942): the
 * field it `expect`s and the one its writer keeps, which may be one field or
 * two, through the Drizzle writer and the memory writer. A write that names
 * either as a value of its own is refused where it is served, so no writer has
 * to choose between that value and the one it moves to.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Expr, Write, type AnyWrite } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { databaseLayer, entity, source, writer, type DrizzleDatabase } from '../src/index.js'

const Fields = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.Int,
  revision: Schema.Int,
})
const Part = Entity.define('Part', Fields)
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  revision: integer('revision').notNull(),
})
const start = { id: 'p1', name: 'Bolt', version: 7, revision: 3 }

const key = { id: Schema.String, name: Schema.String }
const Rename = Mutation.write(
  'Rename',
  Write.update(Entity.input(Part, Schema.Struct(key)), { id: 'id' }),
)
const RenameAtVersion = Mutation.write(
  'RenameAtVersion',
  Write.update(Entity.input(Part, Schema.Struct({ ...key, version: Schema.Int })), {
    id: 'id',
    expect: 'version',
  }),
)
const RenameAtRevision = Mutation.write(
  'RenameAtRevision',
  Write.update(Entity.input(Part, Schema.Struct({ ...key, revision: Schema.Int })), {
    id: 'id',
    expect: 'revision',
  }),
)
const renames = [Rename, RenameAtVersion, RenameAtRevision]

interface Opened {
  readonly send: (mutation: string, input: unknown) => Promise<unknown>
  readonly row: () => unknown
}
const overDrizzle = (): Opened => {
  const client = new DatabaseSync(':memory:')
  client.exec(
    'create table parts (id text primary key, name text not null, version integer not null, revision integer not null)',
  )
  client
    .prepare('insert into parts values (?, ?, ?, ?)')
    .run(start.id, start.name, start.version, start.revision)
  const binding = entity('Part', parts)
  const through = writer<null>(binding, { revision: 'revision' })
  const server = RemoteServer.make<null, DrizzleDatabase>({
    entities: [source(binding)],
    mutations: renames.map(rename => RemoteServer.write(rename, through)),
  })
  return {
    send: (mutation, input) =>
      Effect.runPromise(
        RemoteServer.handlers(server, null)
          .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      ),
    row: () => ({ ...client.prepare('select * from parts').get() }),
  }
}
const inMemory = (): Opened => {
  const backend = RemoteServer.memory({
    domain: Remote.define({ entities: [Part], mutations: renames }),
    rows: { Part: [start] },
    mutations: store =>
      renames.map(rename =>
        RemoteServer.write(
          rename,
          RemoteServer.memoryWriter(store, Part, { revision: 'revision' }),
        ),
      ),
  })
  return {
    send: (mutation, input) =>
      Effect.runPromise(
        RemoteServer.handlers(backend.server, undefined)
          .FoldkitRemoteMutate({ requestId: 'r', mutation, input })
          .pipe(Effect.result),
      ),
    row: () => backend.rows('Part')[0],
  }
}

describe.each([
  { through: 'the Drizzle writer', open: overDrizzle },
  { through: 'the memory writer', open: inMemory },
])('an update through $through', ({ open }) => {
  it.each([
    {
      expects: 'no revision',
      mutation: 'Rename',
      input: {},
      moved: { revision: 4 },
    },
    {
      expects: 'another field than the writer’s revision',
      mutation: 'RenameAtVersion',
      input: { version: 7 },
      moved: { version: 8, revision: 4 },
    },
    {
      expects: 'the writer’s revision',
      mutation: 'RenameAtRevision',
      input: { revision: 3 },
      moved: { revision: 4 },
    },
  ])('that expects $expects moves each on once', async ({ mutation, input, moved }) => {
    const { send, row } = open()
    const sent = { id: 'p1', name: 'Nut', ...input }
    expect(await send(mutation, sent)).toMatchObject({
      _tag: 'Success',
      success: { entities: [{ id: 'p1', values: { name: 'Nut', ...moved }, revision: 4 }] },
    })
    expect(row()).toEqual({ ...start, name: 'Nut', ...moved })
  })

  it('sent again after its answer was lost answers the row, and moves nothing', async () => {
    const { send, row } = open()
    const sent = { id: 'p1', name: 'Nut', version: 7 }
    await send('RenameAtVersion', sent)
    expect(await send('RenameAtVersion', sent)).toMatchObject({ _tag: 'Success' })
    expect(row()).toEqual({ ...start, name: 'Nut', version: 8, revision: 4 })
  })
})

const by = Entity.input(
  Part,
  Schema.Struct({ id: Schema.String, version: Schema.Int, by: Schema.Int }),
  { by: Entity.unmapped },
)
const Stamped = Entity.define('Part', Fields).pipe(
  Entity.sets({ revision: Expr.now }, { on: 'write' }),
)
const atVersion = { id: 'id', expect: 'version' } as const
const naming: ReadonlyArray<{ readonly how: string; readonly write: AnyWrite }> = [
  {
    how: 'sets it',
    write: Write.update(
      Entity.input(Part, Schema.Struct({ ...key, version: Schema.Int, revision: Schema.Int })),
      atVersion,
    ),
  },
  {
    how: 'moves it by an amount',
    write: Write.update(by, { ...atVersion, increment: { revision: 'by' } }),
  },
  {
    how: 'computes it',
    write: Write.update(by, { ...atVersion, compute: { revision: ({ input }) => input.by } }),
  },
  {
    how: 'has it set by its Entity',
    write: Write.update(
      Entity.input(Stamped, Schema.Struct({ ...key, version: Schema.Int })),
      atVersion,
    ),
  },
]

describe.each(naming)('a write that names the revision: it $how', ({ write }) => {
  const mutation = Mutation.write('Go', write)
  const refusal =
    'write "Go" writes "revision", the revision an update of Part moves on by one itself'

  it('is refused where it is served, by either writer', () => {
    expect(() =>
      RemoteServer.write(mutation, writer<null>(entity('Part', parts), { revision: 'revision' })),
    ).toThrow(refusal)
    const store = { rows: () => [], write: () => {}, remove: () => {} }
    expect(() =>
      RemoteServer.write(
        mutation,
        RemoteServer.memoryWriter(store, write.input.entity, { revision: 'revision' }),
      ),
    ).toThrow(refusal)
  })

  it('is served by a writer that keeps no revision', () => {
    expect(() => RemoteServer.write(mutation, writer<null>(entity('Part', parts)))).not.toThrow()
  })
})

it('a write that sets the revision it expects, under another key, is refused by any writer', () => {
  const twice = Entity.input(
    Part,
    Schema.Struct({ id: Schema.String, version: Schema.Int, to: Schema.Int }),
    { to: 'version' },
  )
  expect(() =>
    RemoteServer.write(
      Mutation.write('Go', Write.update(twice, atVersion)),
      writer<null>(entity('Part', parts)),
    ),
  ).toThrow('write "Go" writes "version", the revision an update of Part moves on by one itself')
})
