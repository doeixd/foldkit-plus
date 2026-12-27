// @vitest-environment node
/**
 * A column with two names: a field and a `one` relation, or two fields, may be
 * stored in one, and writing either writes both. So the rules of each name are
 * asked of a write through any of them.
 */
import { postgres } from 'foldkit-remote-drizzle/pg'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, Struct } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

postgres()

const User = Schema.Struct({ id: Schema.String })
type Who = Option.Option<typeof User.Type>
const Nullable = Schema.NullOr(Schema.String)
const base = {
  Folder: Entity.define('Folder', Schema.Struct({ id: Schema.String })),
  Bin: Entity.define('Bin', Schema.Struct({ id: Schema.Int })),
  Doc: Entity.define(
    'Doc',
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      revision: Schema.Int,
      folderId: Nullable,
      binId: Schema.Int,
      ownerId: Nullable,
      code: Schema.String,
      label: Schema.String,
      placeId: Nullable,
    }),
  ),
  Shelf: Entity.define('Shelf', Schema.Struct({ id: Schema.String })),
  Book: Entity.define('Book', Schema.Struct({ id: Schema.String, shelfId: Nullable })),
  /** A profile's id is its folder's: one row beside another. */
  Profile: Entity.define('Profile', Schema.Struct({ id: Schema.String, title: Schema.String })),
}
const E = Entity.relate(base, {
  Doc: {
    folder: Relation.one(base.Folder, { optional: true }),
    bin: Relation.one(base.Bin),
    owner: Relation.one(base.Folder, { optional: true }),
    place: Relation.one(base.Folder, { optional: true }),
  },
  Profile: { folder: Relation.one(base.Folder) },
  Book: { shelf: Relation.one(base.Shelf, { optional: true, onDelete: 'setNull' }) },
})
const G = Guards.declare(
  'Shared',
  User,
  guard => ({
    boss: guard.principal(),
    coder: guard.principal(),
    fresh: guard.row(E.Doc, () => Expr.eq(E.Doc.fields.title, 'B')),
    owned: guard.row(E.Doc, p => Expr.eq(E.Doc.relations.owner, p.id)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
  coder: user => Option.exists(user, ({ id }) => id === 'fay'),
})
const bossOnly = { Link: [G.boss], Unlink: [G.boss] }
const Doc = E.Doc.pipe(
  Guards.attach(G, {
    row: { Read: [Guards.anyone], Update: [G.owned, G.boss], Create: [Guards.anyone] },
    relations: { folder: bossOnly, bin: { Link: [G.fresh, G.boss] } },
    members: {
      code: { Update: [G.boss], Create: [G.coder, G.boss] },
      placeId: { Update: [G.boss], Create: [G.boss] },
    },
  }),
)
const Shelf = E.Shelf.pipe(
  Guards.attach(G, { row: { Read: [Guards.anyone], Delete: [Guards.anyone] } }),
)
/** Its rule is of the field, and a delete of its shelf clears the link. */
const Book = E.Book.pipe(
  Guards.attach(G, {
    row: { Read: [Guards.anyone], Update: [Guards.anyone] },
    members: { shelfId: { Update: [G.boss] } },
  }),
)
const Profile = E.Profile.pipe(
  Guards.attach(G, { row: { Read: [Guards.anyone] }, relations: { folder: bossOnly } }),
)

const lite = {
  folders: sqliteTable('folders', { id: text('id').primaryKey() }),
  bins: sqliteTable('bins', { id: integer('id').primaryKey() }),
  docs: sqliteTable('docs', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    revision: integer('revision').notNull(),
    folderId: text('folder_id'),
    binId: integer('bin_id').notNull(),
    ownerId: text('owner_id'),
    code: text('code').notNull(),
    placeId: text('place_id'),
  }),
  shelves: sqliteTable('shelves', { id: text('id').primaryKey() }),
  books: sqliteTable('books', { id: text('id').primaryKey(), shelfId: text('shelf_id') }),
  profiles: sqliteTable('profiles', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
  }),
}
const pg = {
  folders: pgTable('folders', { id: pgText('id').primaryKey() }),
  bins: pgTable('bins', { id: pgInteger('id').primaryKey() }),
  docs: pgTable('docs', {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
    revision: pgInteger('revision').notNull(),
    folderId: pgText('folder_id'),
    binId: pgInteger('bin_id').notNull(),
    ownerId: pgText('owner_id'),
    code: pgText('code').notNull(),
    placeId: pgText('place_id'),
  }),
  shelves: pgTable('shelves', { id: pgText('id').primaryKey() }),
  books: pgTable('books', { id: pgText('id').primaryKey(), shelfId: pgText('shelf_id') }),
  profiles: pgTable('profiles', {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
  }),
}
const visible = GuardDrizzle.visible(Policy, [Doc, Profile, Shelf, Book])
const bound = ({ folders, bins, docs, profiles, shelves, books }: typeof lite | typeof pg) =>
  bind(
    { Folder: E.Folder, Bin: E.Bin, Doc, Profile, Shelf, Book },
    {
      Folder: { table: folders },
      Bin: { table: bins },
      Doc: {
        table: docs,
        visible: visible.Doc,
        fields: { label: docs.code },
        relations: {
          folder: { field: docs.folderId },
          bin: { field: docs.binId },
          owner: { field: docs.ownerId },
          place: { field: docs.placeId },
        },
      },
      Shelf: { table: shelves, visible: visible.Shelf },
      Book: {
        table: books,
        visible: visible.Book,
        relations: { shelf: { field: books.shelfId } },
      },
      Profile: {
        table: profiles,
        visible: visible.Profile,
        relations: { folder: { field: profiles.id } },
      },
    },
  )

const key = { id: Schema.String }
const by = Entity.input(Doc, Schema.Struct({ ...key, by: Schema.Int, revision: Schema.Int }), {
  by: Entity.unmapped,
})
const mutations = {
  Title: Mutation.write(
    'Title',
    Write.update(Entity.input(Doc, Schema.Struct({ ...key, title: Schema.String })), { id: 'id' }),
  ),
  FolderField: Mutation.write(
    'FolderField',
    Write.update(Entity.input(Doc, Schema.Struct({ ...key, folderId: Nullable })), { id: 'id' }),
  ),
  FolderLink: Mutation.write(
    'FolderLink',
    Write.update(
      Entity.input(Doc, Schema.Struct({ ...key, folder: Nullable }), {
        folder: Relation.input(Doc.relations.folder),
      }),
      { id: 'id' },
    ),
  ),
  OwnerField: Mutation.write(
    'OwnerField',
    Write.update(Entity.input(Doc, Schema.Struct({ ...key, ownerId: Nullable })), { id: 'id' }),
  ),
  Label: Mutation.write(
    'Label',
    Write.update(Entity.input(Doc, Schema.Struct({ ...key, label: Schema.String })), { id: 'id' }),
  ),
  PlaceLink: Mutation.write(
    'PlaceLink',
    Write.update(
      Entity.input(Doc, Schema.Struct({ ...key, place: Nullable }), {
        place: Relation.input(Doc.relations.place),
      }),
      { id: 'id' },
    ),
  ),
  BinMoved: Mutation.write(
    'BinMoved',
    Write.update(by, { id: 'id', expect: 'revision', increment: { binId: 'by' } }),
  ),
  BinRetitled: Mutation.write(
    'BinRetitled',
    Write.update(
      Entity.input(
        Doc,
        Schema.Struct({ ...key, by: Schema.Int, revision: Schema.Int, title: Schema.String }),
        { by: Entity.unmapped },
      ),
      { id: 'id', expect: 'revision', increment: { binId: 'by' } },
    ),
  ),
  BinLowered: Mutation.write(
    'BinLowered',
    Write.update(by, { id: 'id', expect: 'revision', decrement: { binId: 'by' } }),
  ),
  BinComputed: Mutation.write(
    'BinComputed',
    Write.update(by, {
      expect: 'revision',
      id: 'id',
      compute: { binId: ({ row, input }) => Expr.add(row.binId, input.by) },
    }),
  ),
  Add: Mutation.write(
    'Add',
    Write.insert(
      Entity.input(Doc, Schema.Struct(Struct.omit(base.Doc.schema.fields, ['code', 'placeId']))),
      { id: 'id' },
    ),
  ),
}
const RenameProfile = Mutation.write(
  'RenameProfile',
  Write.update(
    Entity.input(Profile, Schema.Struct({ ...key, to: Schema.String }), { to: Profile.fields.id }),
    { id: 'id' },
  ),
)
const DeleteShelf = Mutation.write(
  'DeleteShelf',
  Write.delete(Entity.input(Shelf, Schema.Struct(key)), { id: 'id' }),
)
const AddProfile = Mutation.write(
  'AddProfile',
  Write.insert(Entity.input(Profile, base.Profile.schema), { id: 'id' }),
)

const tables = (int: string) => `
  create table folders (id text primary key);
  create table bins (id ${int} primary key);
  create table docs (id text primary key, title text not null, revision integer not null, folder_id text,
    bin_id integer not null, owner_id text, code text not null, place_id text);
  create table shelves (id text primary key);
  create table books (id text primary key, shelf_id text);
  create table profiles (id text primary key, title text not null);`
const rows = `
  insert into folders values ('f1'), ('f2'), ('ann'), ('eve');
  insert into bins values (1), (2);
  insert into docs values ('d1', 'A', 1, 'f1', 1, 'ann', 'c1', 'f1');
  insert into profiles values ('f2', 'P');
  insert into shelves values ('s1');
  insert into books values ('b1', 's1');`

const served = (
  Db: ReturnType<typeof bound>,
  writing: { readonly isolation?: 'serializable' } = {},
) => {
  const profiles = GuardServer.writer(Profile, Policy, writer<Who>(Db.Profile))
  const shelves = GuardServer.writer(Shelf, Policy, writer<Who>(Db.Shelf, writing), {
    children: [Book],
  })
  const docs = GuardServer.writer(Doc, Policy, writer<Who>(Db.Doc), { revision: 'revision' })
  return RemoteServer.make<Who, DrizzleDatabase>({
    entities: [source<Who>(Db.Doc, { filter: GuardServer.filter(Doc, Policy) })],
    mutations: [
      ...Object.values(mutations).map(mutation => RemoteServer.write(mutation, docs)),
      RemoteServer.write(AddProfile, profiles),
      RemoteServer.write(RenameProfile, profiles),
      RemoteServer.write(DeleteShelf, shelves),
    ],
  })
}

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(tables('integer'))
}, 60_000)
afterAll(() => pglite.close())

const read = 'select folder_id, bin_id, owner_id, code, place_id from docs order by id'
const profileIds = 'select id from profiles order by id'
const bookLinks = 'select shelf_id from books'
const held = { folder_id: 'f1', bin_id: 1, owner_id: 'ann', code: 'c1', place_id: 'f1' }
const backends = [
  {
    name: 'SQLite',
    send: async (who: string, mutation: string, input: unknown) => {
      const client = new DatabaseSync(':memory:')
      client.exec(tables('integer') + rows)
      const answer = await Effect.runPromise(
        RemoteServer.handlers(served(bound(lite)), Option.some({ id: who }))
          .FoldkitRemoteMutate({ requestId: 'r1', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      )
      const all = (statement: string) => client.prepare(statement).all()
      return { answer, left: all(read), profiles: all(profileIds), books: all(bookLinks) }
    },
  },
  {
    name: 'Postgres',
    send: async (who: string, mutation: string, input: unknown) => {
      await pglite.exec(
        `delete from folders; delete from bins; delete from docs; delete from profiles; delete from shelves; delete from books; ${rows}`,
      )
      const answer = await Effect.runPromise(
        RemoteServer.handlers(
          served(bound(pg), { isolation: 'serializable' }),
          Option.some({ id: who }),
        )
          .FoldkitRemoteMutate({ requestId: 'r1', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzlePg({ client: pglite })))),
      )
      const all = async (statement: string) => (await pglite.query(statement)).rows
      return {
        answer,
        left: await all(read),
        profiles: await all(profileIds),
        books: await all(bookLinks),
      }
    },
  },
]

const added = {
  id: 'd2',
  title: 'B',
  revision: 1,
  folderId: null,
  binId: 2,
  ownerId: null,
  code: 'c',
  label: 'c',
  placeId: null,
}

describe.each(backends)('a column with two names, on $name', ({ send }) => {
  it.each([
    ['a link, by its relation', 'FolderLink', { folder: 'f2' }, { folder_id: 'f2' }],
    ['a link, by its field', 'FolderField', { folderId: 'f2' }, { folder_id: 'f2' }],
    ['no link, by its field', 'FolderField', { folderId: null }, { folder_id: null }],
    ['a link, by an increment of its field', 'BinMoved', { by: 1, revision: 1 }, { bin_id: 2 }],
    ['a link, by a decrement of its field', 'BinLowered', { by: -1, revision: 1 }, { bin_id: 2 }],
    ['a link, by a computation of its field', 'BinComputed', { by: 1, revision: 1 }, { bin_id: 2 }],
    ['a field, by the other field', 'Label', { label: 'c2' }, { code: 'c2' }],
    ['a field, by its relation', 'PlaceLink', { place: 'f2' }, { place_id: 'f2' }],
  ])('is written by none its rules refuse: %s', async (_, mutation, input, change) => {
    const refused = await send('ann', mutation, { id: 'd1', ...input })
    expect(refused.left).toEqual([held])
    expect(refused.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
    const landed = await send('boss', mutation, { id: 'd1', ...input })
    expect(landed.answer).toMatchObject({ _tag: 'Success' })
    expect(landed.left).toEqual([{ ...held, ...change }])
  })

  it('is moved by a sum only where its link’s rule holds of the row before the write', async () => {
    // The rule asks a title of B, which the write sets with the link it moves.
    const input = { id: 'd1', by: 1, revision: 1, title: 'B' }
    const refused = await send('ann', 'BinRetitled', input)
    expect(refused.left).toEqual([held])
    expect(refused.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
    expect((await send('boss', 'BinRetitled', input)).left).toMatchObject([{ bin_id: 2 }])
  })

  it('is judged, in the row a write leaves, under the name a rule reads', async () => {
    const { answer, left } = await send('ann', 'OwnerField', { id: 'd1', ownerId: 'eve' })
    expect(left).toEqual([held])
    expect(answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
  })

  const byLabel = Struct.omit(added, ['code', 'placeId'])
  it.each([
    ['a link, by its field', 'fay', { ...byLabel, title: 'A' }],
    ['a field, by the other field', 'ann', byLabel],
  ])('is given a new row by none its rules refuse: %s', async (_, who, input) => {
    const refused = await send(who, 'Add', input)
    expect(refused.left).toEqual([held])
    expect(refused.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
    expect((await send('boss', 'Add', input)).left).toHaveLength(2)
  })

  it.each([
    ['a new row', 'AddProfile', { id: 'f1', title: 'T' }, ['f1', 'f2']],
    ['a row given another id', 'RenameProfile', { id: 'f2', to: 'f1' }, ['f1']],
  ])('is linked by the id of %s by none its rules refuse', async (_, mutation, input, ids) => {
    const refused = await send('ann', mutation, input)
    expect(refused.profiles).toEqual([{ id: 'f2' }])
    expect(refused.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
    expect((await send('boss', mutation, input)).profiles).toEqual(ids.map(id => ({ id })))
  })

  it('is cleared, by a delete of the row it links to, by none the field’s rule refuses', async () => {
    const refused = await send('ann', 'DeleteShelf', { id: 's1' })
    expect(refused.books).toEqual([{ shelf_id: 's1' }])
    expect(refused.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
    expect((await send('boss', 'DeleteShelf', { id: 's1' })).books).toEqual([{ shelf_id: null }])
  })
})
