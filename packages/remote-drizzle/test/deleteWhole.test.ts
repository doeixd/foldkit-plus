/**
 * A delete that takes rows or clears links is judged once, over the rows as
 * they were, and lands whole or not at all; it is answered as done only when
 * the store reports the rows it judged. On SQLite, Postgres and D1, whose
 * batch cannot stop between two statements. No table has a foreign key.
 * Broken in turn: `pnpm mutate packages/remote-drizzle/test/deleteWhole.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, type Layer } from 'effect'
import { Entity, Expr, Query as Body, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer, RowRequirement } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../src/index.js'

postgres()

const id = Schema.String
const Bare = {
  // Rows that go with the row they point at, through either of two links.
  Post: Entity.define('Post', Schema.Struct({ id })),
  Like: Entity.define('Like', Schema.Struct({ id })),
  // Rows whose links are cleared.
  Folder: Entity.define('Folder', Schema.Struct({ id, name: id })),
  Note: Entity.define('Note', Schema.Struct({ id, name: id })),
  // Rows that go by one link, and whose other is cleared.
  Label: Entity.define('Label', Schema.Struct({ id })),
}
const { Post, Like, Folder, Note, Label } = Entity.relate(Bare, {
  Post: {
    up: Relation.one(Bare.Post, { optional: true, onDelete: 'cascade' }),
    quoted: Relation.one(Bare.Post, { optional: true, onDelete: 'cascade' }),
  },
  Like: { post: Relation.one(Bare.Post, { onDelete: 'cascade' }) },
  Folder: { inside: Relation.one(Bare.Folder, { optional: true, onDelete: 'setNull' }) },
  Note: { folder: Relation.one(Bare.Folder, { optional: true, onDelete: 'setNull' }) },
  Label: {
    folder: Relation.one(Bare.Folder, { onDelete: 'cascade' }),
    also: Relation.one(Bare.Folder, { optional: true, onDelete: 'setNull' }),
  },
})

Folder.pipe(
  Entity.invariant(
    'rootNamed',
    ({ after }) => Expr.or(Expr.isNotNull(after.inside), Expr.eq(after.name, 'named')),
    { message: 'A folder inside none is named' },
  ),
)
Label.pipe(
  Entity.invariant('alsoSet', ({ after }) => Expr.isNotNull(after.also), {
    message: 'A label is on two folders',
  }),
)

const keyed = Schema.Struct({ id })
const deletes = {
  Post: Mutation.write('DeletePost', Write.delete(Entity.input(Post, keyed), { id: 'id' })),
  Like: Mutation.write('DeleteLike', Write.delete(Entity.input(Like, keyed), { id: 'id' })),
  Folder: Mutation.write('DeleteFolder', Write.delete(Entity.input(Folder, keyed), { id: 'id' })),
  Nested: Mutation.write(
    'DeleteNested',
    Write.delete(Entity.input(Folder, keyed), {
      id: 'id',
      when: () => Expr.isNotNull(Folder.relations.inside),
    }),
  ),
}

const lite = {
  posts: sqliteTable('posts', {
    id: text('id').primaryKey(),
    up: text('up'),
    quoted: text('quoted'),
  }),
  likes: sqliteTable('likes', { id: text('id').primaryKey(), post: text('post').notNull() }),
  labels: sqliteTable('labels', {
    id: text('id').primaryKey(),
    folder: text('folder').notNull(),
    also: text('also'),
  }),
  folders: sqliteTable('folders', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    inside: text('inside'),
  }),
  notes: sqliteTable('notes', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    folder: text('folder'),
  }),
}
const pg = {
  posts: pgTable('posts', {
    id: pgText('id').primaryKey(),
    up: pgText('up'),
    quoted: pgText('quoted'),
  }),
  likes: pgTable('likes', { id: pgText('id').primaryKey(), post: pgText('post').notNull() }),
  labels: pgTable('labels', {
    id: pgText('id').primaryKey(),
    folder: pgText('folder').notNull(),
    also: pgText('also'),
  }),
  folders: pgTable('folders', {
    id: pgText('id').primaryKey(),
    name: pgText('name').notNull(),
    inside: pgText('inside'),
  }),
  notes: pgTable('notes', {
    id: pgText('id').primaryKey(),
    name: pgText('name').notNull(),
    folder: pgText('folder'),
  }),
}
const tables = ['posts', 'likes', 'folders', 'notes', 'labels'] as const
const SCHEMA = [
  ...tables.map(table => `drop table if exists ${table}`),
  'create table posts (id text primary key, up text, quoted text)',
  'create table likes (id text primary key, post text not null)',
  'create table labels (id text primary key, folder text not null, also text)',
  'create table folders (id text primary key, name text not null, inside text)',
  'create table notes (id text primary key, name text not null, folder text)',
]

const bindOn = ({ posts, likes, folders, notes, labels }: typeof lite | typeof pg) =>
  bind(
    { Post, Like, Folder, Note, Label },
    {
      Post: {
        table: posts,
        relations: { up: { field: posts.up }, quoted: { field: posts.quoted } },
      },
      Like: { table: likes, relations: { post: { field: likes.post } } },
      Label: {
        table: labels,
        relations: { folder: { field: labels.folder }, also: { field: labels.also } },
      },
      Folder: { table: folders, relations: { inside: { field: folders.inside } } },
      Note: { table: notes, relations: { folder: { field: notes.folder } } },
    },
  )

interface Store {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly Db: ReturnType<typeof bindOn>
  readonly exec: (statement: string) => Promise<unknown>
  readonly all: (statement: string) => Promise<ReadonlyArray<object>>
  readonly writing: { readonly isolation?: 'serializable' }
  /** Has the store pass over the delete of a row of `table`, and report nothing of it. */
  readonly ignoring: (table: string, id: string) => ReadonlyArray<string>
}

const liteIgnoring = (table: string, id: string) => [
  `create trigger ignoring before delete on ${table} when old.id = '${id}' begin select raise(ignore); end`,
]

let pglite: PGlite
let miniflare: Miniflare
beforeAll(async () => {
  pglite = await PGlite.create()
  miniflare = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  // Its first statement starts the worker, which no test should wait for.
  await (await miniflare.getD1Database('DB')).prepare('select 1').run()
}, 60_000)
afterAll(async () => {
  await pglite.close()
  await miniflare.dispose()
})

const stores: ReadonlyArray<readonly [string, () => Promise<Store>]> = [
  [
    'SQLite',
    async () => {
      const sqlite = new DatabaseSync(':memory:')
      return {
        layer: databaseLayer(drizzle({ client: sqlite })),
        Db: bindOn(lite),
        exec: async statement => sqlite.exec(statement),
        all: async statement => sqlite.prepare(statement).all(),
        writing: {},
        ignoring: liteIgnoring,
      }
    },
  ],
  [
    'Postgres',
    async () => ({
      layer: databaseLayer(drizzlePg({ client: pglite })),
      Db: bindOn(pg),
      exec: statement => pglite.exec(statement),
      all: async statement => (await pglite.query<object>(statement)).rows,
      writing: { isolation: 'serializable' },
      ignoring: (table, id) => [
        'create or replace function ignoring() returns trigger language plpgsql as $$ begin return null; end $$',
        `create trigger ignoring before delete on ${table} for each row when (old.id = '${id}') execute function ignoring()`,
      ],
    }),
  ],
  [
    'D1',
    async () => {
      const d1 = await miniflare.getD1Database('DB')
      return {
        layer: databaseLayer(drizzleD1(d1)),
        Db: bindOn(lite),
        exec: statement => d1.prepare(statement).run(),
        all: async statement =>
          (await d1.prepare(statement).all<Record<string, unknown>>()).results,
        writing: {},
        ignoring: liteIgnoring,
      }
    },
  ],
]

const opened = async (open: () => Promise<Store>, rows: ReadonlyArray<string>) => {
  const store = await open()
  for (const statement of [...SCHEMA, ...rows]) await store.exec(statement)
  const { Db, writing } = store
  if (writing.isolation !== undefined)
    await store.exec("set default_transaction_isolation to 'serializable'")
  const server = RemoteServer.make<string, DrizzleDatabase>({
    entities: [
      source(Db.Post),
      source(Db.Like),
      source(Db.Folder),
      source(Db.Note),
      source(Db.Label),
    ],
    queries: [],
    mutations: [
      RemoteServer.write(deletes.Post, writer(Db.Post, writing)),
      RemoteServer.write(deletes.Like, writer(Db.Like, writing)),
      RemoteServer.write(deletes.Folder, writer(Db.Folder, writing)),
      RemoteServer.write(deletes.Nested, writer(Db.Folder, writing)),
    ],
  })
  const left = async () => {
    const found: Record<string, ReadonlyArray<string>> = {}
    for (const table of tables)
      found[table] = (await store.all(`select * from ${table} order by id`)).map(row =>
        Object.values(row).join(' '),
      )
    return found
  }
  return {
    ...store,
    left,
    send: (mutation: string, id: string) =>
      Effect.runPromise(
        RemoteServer.handlers(server, 'ada')
          .FoldkitRemoteMutate({ requestId: 'r1', mutation, input: { id } })
          .pipe(
            Effect.match({
              onFailure: failure => ({ refused: failure, deleted: [] }),
              onSuccess: ({ deleted = [] }) => ({
                refused: undefined,
                deleted: deleted.map(row => `${row.entity}:${row.id}`).sort(),
              }),
            }),
            Effect.provide(store.layer),
          ),
      ),
  }
}

/** Posts that come back to p1, each with a like, beside p8 and its like, which nothing of theirs reaches. */
const cycles: ReadonlyArray<readonly [string, ReadonlyArray<string>, string]> = [
  ['itself', ['p1'], "('p1', 'p1', null)"],
  ['a second', ['p1', 'p2'], "('p1', 'p2', null), ('p2', 'p1', null)"],
  ['a third', ['p1', 'p2', 'p3'], "('p1', 'p3', null), ('p2', 'p1', null), ('p3', 'p2', null)"],
  ['a second through another link', ['p1', 'p2'], "('p1', 'p2', null), ('p2', null, 'p1')"],
  ['itself through both links', ['p1'], "('p1', 'p1', 'p1')"],
  [
    'a cycle it is not in',
    ['p1', 'p2', 'p3'],
    "('p1', null, null), ('p2', 'p1', 'p3'), ('p3', 'p2', null)",
  ],
]

describe.each(stores)('%s', (name, open) => {
  it.each(cycles)('a cascade that comes back by %s takes each row once', async (_, gone, rows) => {
    const store = await opened(open, [
      `insert into posts values ${rows}, ('p8', null, null)`,
      `insert into likes values ${[...gone, 'p8'].map(post => `('of-${post}', '${post}')`).join(', ')}`,
    ])
    expect(await store.send('DeletePost', 'p1')).toEqual({
      refused: undefined,
      deleted: [...gone.map(post => `Like:of-${post}`), ...gone.map(post => `Post:${post}`)],
    })
    expect(await store.left()).toMatchObject({ posts: ['p8  '], likes: ['of-p8 p8'] })
  })

  it('a condition over a link the delete clears is judged as the link was', async () => {
    const store = await opened(open, [
      "insert into folders values ('f1', 'named', 'f1'), ('f2', 'named', 'f1')",
      "insert into notes values ('n1', 'note', 'f1')",
    ])
    expect(await store.send('DeleteNested', 'f1')).toEqual({
      refused: undefined,
      deleted: ['Folder:f1'],
    })
    expect(await store.left()).toMatchObject({ folders: ['f2 named '], notes: ['n1 note '] })
  })

  it('a refused delete changes nothing', async () => {
    const store = await opened(open, [
      "insert into folders values ('f1', 'named', null), ('f2', 'named', 'f1')",
      "insert into notes values ('n1', 'note', 'f1')",
    ])
    const before = await store.left()
    expect((await store.send('DeleteNested', 'f1')).refused).toMatchObject({
      refusal: { _tag: 'Unmet' },
    })
    expect(await store.left()).toEqual(before)
  })

  it('a row that is not there is gone, and what points at its id stays as it is', async () => {
    const store = await opened(open, [
      "insert into folders values ('f2', 'named', 'f1')",
      "insert into notes values ('n1', 'note', 'f1')",
    ])
    const before = await store.left()
    expect(await store.send('DeleteFolder', 'f1')).toEqual({
      refused: undefined,
      deleted: ['Folder:f1'],
    })
    expect(await store.left()).toEqual(before)
  })

  it('a row that goes is not one whose link is cleared, so no rule keeps it', async () => {
    const store = await opened(open, [
      // Each would break its invariant with the link cleared, and goes instead.
      "insert into folders values ('f1', 'nameless', 'f1')",
      "insert into labels values ('l1', 'f1', 'f1')",
    ])
    expect(await store.send('DeleteFolder', 'f1')).toEqual({
      refused: undefined,
      deleted: ['Folder:f1', 'Label:l1'],
    })
    expect(await store.left()).toMatchObject({ folders: [], labels: [] })
  })

  it('a rule over a row whose link the delete clears is judged as the link was', async () => {
    const store = await opened(open, [
      "insert into folders values ('f1', 'named', null)",
      "insert into notes values ('n1', 'note', 'f1')",
    ])
    const holding = Body.from(Folder).pipe(
      Body.where(Expr.exists(Note.relations.folder, Expr.eq(Note.fields.name, 'note'))),
    )
    const done = await Effect.runPromise(
      writer(store.Db.Folder, store.writing)
        .delete({
          id: 'f1',
          expect: Option.none(),
          when: Option.none(),
          requires: {
            holds: RowRequirement.Body({
              query: holding,
              input: {},
              context: { viewer: Option.none(), now: Option.none() },
            }),
            reason: Option.none(),
          },
          principal: 'ada',
        })
        .pipe(Effect.result, Effect.provide(store.layer)),
    )
    expect(done).toMatchObject({ _tag: 'Success', success: { _tag: 'Deleted' } })
    expect(await store.left()).toMatchObject({ folders: [], notes: ['n1 note '] })
  })

  it('a row the store keeps is not told as gone with the one it goes with', async () => {
    const store = await opened(open, [
      "insert into posts values ('p1', null, null), ('p2', 'p1', null)",
      "insert into likes values ('l2', 'p2')",
    ])
    for (const statement of store.ignoring('likes', 'l2')) await store.exec(statement)
    const before = await store.left()
    expect((await store.send('DeletePost', 'p1')).refused).toBeDefined()
    expect(await store.left()).toEqual(before)
  })

  it('a delete the store passes over is not told as done, and changes nothing', async () => {
    const store = await opened(open, [
      "insert into folders values ('f1', 'named', null), ('f2', 'named', 'f1')",
      "insert into likes values ('l1', 'p1')",
    ])
    for (const statement of store.ignoring('folders', 'f1')) await store.exec(statement)
    const before = await store.left()
    expect((await store.send('DeleteFolder', 'f1')).refused).toBeDefined()
    await store.exec(
      name === 'Postgres' ? 'drop trigger ignoring on folders' : 'drop trigger ignoring',
    )
    // One statement, which takes and clears nothing beside its row.
    for (const statement of store.ignoring('likes', 'l1')) await store.exec(statement)
    expect((await store.send('DeleteLike', 'l1')).refused).toBeDefined()
    expect(await store.left()).toEqual(before)
  })
})
