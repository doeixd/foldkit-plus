// @vitest-environment node
/**
 * A rule the statement judges reads the row's own link as it is stored, too: a
 * rule over a link and another row at once, and each row a cascade takes. Eve
 * may not see Ann, who owns `owned`; nobody owns `free`.
 * Broken in turn: `pnpm mutate packages/guard/test/storedLink.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Exit, Option, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()
const base = {
  User: Entity.define('User', Schema.Struct({ id: Schema.String })),
  Room: Entity.define('Room', Schema.Struct({ id: Schema.String, open: Schema.String })),
  Folder: Entity.define('Folder', Schema.Struct({ id: Schema.String })),
  Doc: Entity.define('Doc', Schema.Struct({ id: Schema.String, title: Schema.String })),
}
const E = Entity.relate(base, {
  Doc: {
    owner: Relation.one(base.User, { optional: true }),
    room: Relation.one(base.Room, { optional: true }),
    folder: Relation.one(base.Folder, { onDelete: 'cascade', authorizedBy: 'child' }),
  },
})
const D = E.Doc
const inOpenRoom = Expr.eq(Expr.path(D.relations.room, E.Room.fields.open), 'yes')
const G = Guards.declare(
  'Statement',
  Schema.Struct({ id: Schema.String }),
  guard => ({
    boss: guard.principal(),
    unowned: guard.row(D, () => Expr.isNull(D.relations.owner)),
    'unowned, in an open room': guard.row(D, () =>
      Expr.and(Expr.isNull(D.relations.owner), inOpenRoom),
    ),
    'unowned, or in no open room': guard.row(D, () =>
      Expr.or(Expr.isNull(D.relations.owner), Expr.not(inOpenRoom)),
    ),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const eve = Option.some({ id: 'eve' })
type Who = typeof eve | Option.None<{ readonly id: string }>

const lite = {
  User: sqliteTable('users', { id: text('id').primaryKey() }),
  Room: sqliteTable('rooms', { id: text('id').primaryKey(), open: text('open').notNull() }),
  Folder: sqliteTable('folders', { id: text('id').primaryKey() }),
  Doc: sqliteTable('docs', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    owner: text('owner'),
    room: text('room'),
    folder: text('folder').notNull(),
  }),
}
const pg = {
  User: pgTable('users', { id: pgText('id').primaryKey() }),
  Room: pgTable('rooms', { id: pgText('id').primaryKey(), open: pgText('open').notNull() }),
  Folder: pgTable('folders', { id: pgText('id').primaryKey() }),
  Doc: pgTable('docs', {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
    owner: pgText('owner'),
    room: pgText('room'),
    folder: pgText('folder').notNull(),
  }),
}
const rows = `
  drop table if exists users; drop table if exists rooms; drop table if exists folders; drop table if exists docs;
  create table users (id text primary key);
  create table rooms (id text primary key, open text not null);
  create table folders (id text primary key);
  create table docs (id text primary key, title text not null, owner text, room text, folder text not null);
  insert into users values ('ann'); insert into rooms values ('r', 'yes');
  insert into folders values ('of owned'), ('of free');
  insert into docs values ('owned', 'old', 'ann', 'r', 'of owned'), ('free', 'old', null, 'r', 'of free');`
const client = startPglite(PGlite)
afterAll(() => client.close())
const stores = {
  sqlite: async () => {
    const lone = new DatabaseSync(':memory:')
    lone.exec(rows)
    return {
      layer: databaseLayer(drizzle({ client: lone })),
      titles: async () => lone.prepare('select id, title from docs').all(),
    }
  },
  postgres: async () => {
    await client.exec(rows)
    return {
      layer: databaseLayer(drizzlePg({ client })),
      titles: async () => (await client.query('select id, title from docs')).rows,
    }
  },
}

type Rule = 'unowned' | 'unowned, in an open room' | 'unowned, or in no open room'
const site = (tables: typeof lite, rule: Rule) => {
  const User = E.User.pipe(Guards.attach(G, { row: { Read: [G.boss] } }))
  const Doc = D.pipe(Guards.attach(G, { row: { Update: [G[rule]], Delete: [G[rule]] } }))
  const Folder = E.Folder.pipe(Guards.attach(G, { row: { Read: [Guards.anyone] } }))
  const visible = GuardDrizzle.visible(Policy, [Doc, User, Folder])
  const Db = bind(
    { User, Room: E.Room, Folder, Doc },
    {
      User: { table: tables.User, visible: visible.User },
      Room: { table: tables.Room },
      Folder: { table: tables.Folder, visible: visible.Folder },
      Doc: {
        table: tables.Doc,
        visible: visible.Doc,
        relations: {
          owner: { field: tables.Doc.owner },
          room: { field: tables.Doc.room },
          folder: { field: tables.Doc.folder },
        },
      },
    },
  )
  // A rule over another row is kept from a concurrent write by the isolation on Postgres.
  const held = tables === lite ? {} : ({ isolation: 'serializable' } as const)
  const docs = GuardServer.writer(Doc, Policy, writer(Db.Doc, held))
  const byId = Schema.Struct({ id: Schema.String })
  const ofDoc = Entity.input(Doc, Schema.Struct({ id: Schema.String, title: Schema.String }))
  const Rename = Mutation.write('Rename', Write.update(ofDoc, { id: 'id' }))
  const Remove = Mutation.write('Remove', Write.delete(Entity.input(Doc, byId), { id: 'id' }))
  const Empty = Mutation.write('Empty', Write.delete(Entity.input(Folder, byId), { id: 'id' }))
  return RemoteServer.make<Who, DrizzleDatabase>({
    entities: [source(Db.User), source(Db.Room), source(Db.Folder), source(Db.Doc)],
    mutations: [
      RemoteServer.write(Rename, docs),
      RemoteServer.write(Remove, docs),
      RemoteServer.write(
        Empty,
        GuardServer.writer(Folder, Policy, writer(Db.Folder, held), { children: [Doc] }),
      ),
    ],
  })
}

describe.each(['sqlite', 'postgres'] as const)('a rule the statement judges, on %s', at => {
  it.each(['unowned', 'unowned, in an open room', 'unowned, or in no open room'] as const)(
    '%s: takes the doc nobody owns, and not the one whose owner is hidden',
    async rule => {
      // cast: the two sets of tables have the same columns
      const server = site(at === 'sqlite' ? lite : (pg as unknown as typeof lite), rule)
      const landed: Array<string> = []
      for (const doc of ['owned', 'free'])
        for (const [mutation, input] of [
          ['Rename', { id: doc, title: 'new' }],
          ['Remove', { id: doc }],
          ['Empty', { id: `of ${doc}` }],
        ] as const) {
          const { layer, titles } = await stores[at]()
          const before = await titles()
          const exit = await Effect.runPromise(
            Effect.exit(
              RemoteServer.handlers(server, eve).FoldkitRemoteMutate({
                requestId: 'r',
                mutation,
                input,
              }),
            ).pipe(Effect.provide(layer)),
          )
          const changed = JSON.stringify(await titles()) !== JSON.stringify(before)
          expect(Exit.isSuccess(exit)).toBe(changed)
          if (changed) landed.push(`${mutation} ${doc}`)
        }
      expect(landed).toEqual(['Rename free', 'Remove free', 'Empty free'])
    },
  )
})
