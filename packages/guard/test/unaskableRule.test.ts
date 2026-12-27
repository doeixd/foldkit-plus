// @vitest-environment node
/**
 * A rule that reads a field of the principal's no database takes (NaN, an
 * infinity, text holding a NUL) cannot be asked, so the policy leaves it out.
 * What stands in its place holds for no row: a list of that rule alone is a
 * refusal at every door, never a list without rules, and a rule beside it in
 * the list still lets through what it lets through.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Option, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const id = Schema.String
const Asker = Schema.Struct({ id, level: Schema.Number, word: Schema.String })
type Asker = typeof Asker.Type

const Folder = Entity.define('Folder', Schema.Struct({ id }))
const E = Entity.relate(
  {
    Folder,
    Doc: Entity.define('Doc', Schema.Struct({ id, title: Schema.String })),
    Page: Entity.define('Page', Schema.Struct({ id })),
  },
  {
    Doc: { folder: Relation.one(Folder, { optional: true, onDelete: 'setNull' }) },
    Page: { folder: Relation.one(Folder, { onDelete: 'cascade' }) },
  },
)
const G = Guards.declare(
  'Doors',
  Asker,
  guard => ({
    ranked: guard.row(E.Doc, p => Expr.and(Expr.gt(p.level, 3), Expr.eq(p.word, 'x'))),
    named: guard.row(E.Doc, () => Expr.isNotNull(E.Doc.fields.id)),
    pageRanked: guard.row(E.Page, p => Expr.and(Expr.gt(p.level, 3), Expr.eq(p.word, 'x'))),
    pageNamed: guard.row(E.Page, () => Expr.isNotNull(E.Page.fields.id)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {})
const Shelf = E.Folder.pipe(Guards.attach(G, { row: { Read: [Guards.anyone] } }))
const plain: Asker = { id: 'ada', level: 5, word: 'x' }

const tables = {
  Folder: sqliteTable('folders', { id: text('id').primaryKey() }),
  Doc: sqliteTable('docs', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    folder: text('folder'),
  }),
  Page: sqliteTable('pages', { id: text('id').primaryKey(), folder: text('folder').notNull() }),
}

/** f1 holds a doc, f2 a page; d2 is in no folder. */
const SCHEMA = `
  create table folders (id text primary key);
  create table docs (id text primary key, title text not null, folder text);
  create table pages (id text primary key, folder text not null);
  insert into folders values ('f1'), ('f2'), ('f3');
  insert into docs values ('d1', 'a', 'f1'), ('d2', 'a', null);
  insert into pages values ('p1', 'f2');`

const pageOf = (beside: boolean) =>
  E.Page.pipe(
    Guards.attach(G, {
      row: { Delete: beside ? [G.pageRanked, G.pageNamed] : [G.pageRanked] },
    }),
  )
const Lets = Schema.Record(Schema.String, Schema.Boolean)
/** The page's hint of what may be done, as the server sends it. */
const Hint = Schema.Struct({
  row: Lets,
  members: Lets,
  relations: Schema.Struct({ folder: Schema.optionalKey(Lets) }),
})

type Rules = ReadonlyArray<typeof G.ranked | typeof G.named>
/** The docs, with the rule on one surface of theirs, alone or beside a rule that holds for every doc. */
const surfaces = {
  Read: (rule: Rules) => ({ row: { Read: rule } }),
  'title.Read': (rule: Rules) => ({
    members: { title: { Read: rule } },
  }),
  Update: (rule: Rules) => ({ row: { Update: rule } }),
  'title.Update': (rule: Rules) => ({
    members: { title: { Update: rule } },
  }),
  Create: (rule: Rules) => ({ row: { Create: rule } }),
  Delete: (rule: Rules) => ({ row: { Delete: rule } }),
  'folder.Link': (rule: Rules) => ({
    relations: { folder: { Link: rule } },
  }),
  'folder.Unlink': (rule: Rules) => ({
    relations: { folder: { Unlink: rule } },
  }),
}
type Surface = keyof typeof surfaces

/** What `asker` may do, each door over rows of its own, with `surface` ruled. */
const doors = async (surface: Surface, beside: boolean, asker: Asker) => {
  const Doc = E.Doc.pipe(
    Guards.attach(G, surfaces[surface](beside ? [G.ranked, G.named] : [G.ranked])),
    Guards.may,
  )
  const Page = pageOf(beside)
  const visible = GuardDrizzle.visible(Policy, [Shelf, Doc])
  const Db = bind(
    { Folder: Shelf, Doc, Page },
    {
      Folder: { table: tables.Folder, visible: visible.Folder },
      Doc: {
        table: tables.Doc,
        visible: visible.Doc,
        relations: { folder: { field: tables.Doc.folder } },
        derived: { may: { supplied: true } },
      },
      Page: { table: tables.Page, relations: { folder: { field: tables.Page.folder } } },
    },
  )
  const guarded = GuardServer.writer(Doc, Policy, writer(Db.Doc))
  const Retitle = Mutation.write(
    'Retitle',
    Write.update(Entity.input(Doc, Schema.Struct({ id, title: Schema.String })), { id: 'id' }),
  )
  const Move = Mutation.write(
    'Move',
    Write.update(
      Entity.input(Doc, Schema.Struct({ id, folderId: Schema.NullOr(Schema.String) }), {
        folderId: Relation.input(Doc.relations.folder),
      }),
      { id: 'id' },
    ),
  )
  const Add = Mutation.write(
    'Add',
    Write.insert(
      Entity.input(
        Doc,
        Schema.Struct({ id, title: Schema.String, folderId: Schema.NullOr(Schema.String) }),
        { folderId: Relation.input(Doc.relations.folder) },
      ),
      { id: 'id' },
    ),
  )
  const Drop = Mutation.write(
    'Drop',
    Write.delete(Entity.input(Doc, Schema.Struct({ id })), { id: 'id' }),
  )
  const DropFolder = Mutation.write(
    'DropFolder',
    Write.delete(Entity.input(Shelf, Schema.Struct({ id })), { id: 'id' }),
  )
  const server = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
    entities: [source(Db.Doc, { filter: GuardServer.filter(Doc, Policy) })],
    mutations: [
      ...[Retitle, Move, Add, Drop].map(each => RemoteServer.write(each, guarded)),
      RemoteServer.write(
        DropFolder,
        GuardServer.writer(Shelf, Policy, writer(Db.Folder), { children: [Doc, Page] }),
      ),
    ],
  })
  const handlers = RemoteServer.handlers(server, Option.some(asker))
  const run = async <A, X>(effect: Effect.Effect<A, X, DrizzleDatabase>) => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec(SCHEMA)
    const held = () =>
      JSON.stringify(
        ['folders', 'docs', 'pages'].map(table => sqlite.prepare(`select * from ${table}`).all()),
      )
    const before = held()
    const answer = await Effect.runPromise(
      effect.pipe(
        Effect.provide(databaseLayer(drizzle({ client: sqlite }))),
        Effect.provide(Logger.layer([])),
        Effect.result,
      ),
    )
    return { answer, changed: held() !== before }
  }
  /** Done where the rows say so: a delete of a row its asker is not shown succeeds, and deletes nothing. */
  const send = async (mutation: string, input: Schema.Json) => {
    const { answer, changed } = await run(
      handlers.FoldkitRemoteMutate({ requestId: `r-${mutation}`, mutation, input }),
    )
    if (changed) return 'done'
    return answer._tag === 'Success' ? 'absent' : answer.failure._tag
  }
  const { answer: read } = await run(
    handlers.FoldkitRemoteRead({
      version: REMOTE_PROTOCOL_VERSION,
      requests: [{ entity: 'Doc', id: 'd1', fields: ['title', 'may'] }],
    }),
  )
  const values = read._tag === 'Success' ? read.success.entities[0]?.values : undefined
  const may = Schema.decodeUnknownOption(Hint)(values?.['may'])
  const hints = Option.match(may, {
    onNone: () => [],
    onSome: ({ row, members, relations }) =>
      Object.entries({ ...row, ...members, ...relations.folder }).map(([surface, lets]) => [
        `may ${surface}`,
        lets ? 'done' : 'no',
      ]),
  })
  return {
    read: values === undefined ? 'absent' : 'done',
    title: values?.['title'] === 'a' ? 'done' : 'absent',
    ...Object.fromEntries(hints),
    update: await send('Retitle', { id: 'd1', title: 'b' }),
    link: await send('Move', { id: 'd2', folderId: 'f3' }),
    unlink: await send('Move', { id: 'd1', folderId: null }),
    create: await send('Add', { id: 'd3', title: 'c', folderId: null }),
    createIn: await send('Add', { id: 'd4', title: 'c', folderId: 'f3' }),
    delete: await send('Drop', { id: 'd1' }),
    clear: await send('DropFolder', { id: 'f1' }),
    cascade: await send('DropFolder', { id: 'f2' }),
  }
}

/** The doors each surface's rule stands at. The page's rule stands at the cascade whatever the docs' is. */
const at: Readonly<Record<Surface, ReadonlyArray<string>>> = {
  // A row nobody shows its asker is one they change nothing of.
  Read: ['read', 'title', 'update', 'link', 'unlink', 'delete'],
  'title.Read': ['title'],
  Update: ['may Update', 'update', 'link', 'unlink', 'clear'],
  'title.Update': ['may title', 'update', 'create', 'createIn'],
  Create: ['create', 'createIn'],
  Delete: ['may Delete', 'delete'],
  'folder.Link': ['may Link', 'link', 'createIn'],
  'folder.Unlink': ['may Unlink', 'unlink', 'clear'],
}

describe('a rule the principal’s own field makes unaskable', () => {
  const faulty: ReadonlyArray<readonly [string, Asker]> = [
    ['NaN', { ...plain, level: Number.NaN }],
    ['Infinity', { ...plain, level: Infinity }],
    ['-Infinity', { ...plain, level: -Infinity }],
    ['a NUL', { ...plain, word: `x${String.fromCharCode(0)}` }],
  ]
  const cases = Object.keys(at).flatMap(surface =>
    faulty.map(([what, asker]) => ({ surface: surface as Surface, what, asker })),
  )
  it.each(cases)('on $surface, over $what, refuses alone and not beside', async each => {
    const allowed = await doors(each.surface, false, plain)
    const alone = await doors(each.surface, false, each.asker)
    // Asked of somebody whose fields can be, the same rule lets every door open.
    expect(new Set(Object.values(allowed))).toEqual(new Set(['done']))
    const closed = Object.entries(alone).flatMap(([door, said]) => (said === 'done' ? [] : [door]))
    expect(closed.sort()).toEqual([...at[each.surface], 'cascade'].sort())
    // Refused, not failed: no statement was written with the value.
    expect(['done', 'no', 'absent', 'Forbidden']).toEqual(
      expect.arrayContaining(Object.values(alone)),
    )
    expect(await doors(each.surface, true, each.asker)).toEqual(
      await doors(each.surface, true, plain),
    )
  })
})
