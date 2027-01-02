// @vitest-environment node
/**
 * A rule that follows an Entity back to its own table: a folder judged by its
 * parent folder, by the folders in it, through another Entity, or from the
 * viewer. Each subquery's table has a name of its own, so the rule reads the
 * row it says, in a source, a query and a write; and a rule that cannot be
 * compiled is refused where any of them is made.
 * `pnpm mutate packages/guard/test/selfLink.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, type Layer } from 'effect'
import { Entity, Expr, Order, Relation, Write, type Predicate } from 'foldkit-entity'
import { Mutation, Query } from 'foldkit-remote'
import {
  bind,
  compileWhere,
  databaseLayer,
  entity,
  one,
  query,
  queryPlans,
  source,
  writer,
  type DrizzleDatabase,
  type Visible,
} from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const FolderBase = Entity.define(
  'Folder',
  Schema.Struct({ id: Schema.String, open: Schema.String }),
)
const PageBase = Entity.define('Page', Schema.Struct({ id: Schema.String, open: Schema.String }))
const MemberBase = Entity.define(
  'Member',
  Schema.Struct({ id: Schema.String, open: Schema.String }),
)
const optional = { optional: true } as const
const { Folder, Page, Member } = Entity.relate(
  { Folder: FolderBase, Page: PageBase, Member: MemberBase },
  {
    Folder: {
      parent: Relation.one(FolderBase, optional),
      owner: Relation.one(MemberBase, optional),
    },
    Page: { folder: Relation.one(FolderBase, { onDelete: 'cascade' }) },
    Member: { home: Relation.one(FolderBase, optional), boss: Relation.one(MemberBase, optional) },
  },
)

const lite = {
  folders: sqliteTable('folders', {
    id: text('id').primaryKey(),
    open: text('open').notNull(),
    parent: text('parent'),
    owner: text('owner'),
  }),
  pages: sqliteTable('pages', {
    id: text('id').primaryKey(),
    open: text('open').notNull(),
    folder: text('folder').notNull(),
  }),
  members: sqliteTable('members', {
    id: text('id').primaryKey(),
    open: text('open').notNull(),
    home: text('home'),
    boss: text('boss'),
  }),
}
const pg = {
  folders: pgTable('folders', {
    id: pgText('id').primaryKey(),
    open: pgText('open').notNull(),
    parent: pgText('parent'),
    owner: pgText('owner'),
  }),
  pages: pgTable('pages', {
    id: pgText('id').primaryKey(),
    open: pgText('open').notNull(),
    folder: pgText('folder').notNull(),
  }),
  members: pgTable('members', {
    id: pgText('id').primaryKey(),
    open: pgText('open').notNull(),
    home: pgText('home'),
    boss: pgText('boss'),
  }),
}
/** The same tables, the members declared as another object over the folders' table. */
const oneName = {
  ...lite,
  members: sqliteTable('Folders', {
    id: text('id').primaryKey(),
    open: text('open').notNull(),
    home: text('parent'),
    boss: text('owner'),
  }),
}
type Tables = typeof lite | typeof pg | typeof oneName

// A tree: root, with kid (open) in it, grand in kid, and self, which is its own parent.
const SEED = `
  drop table if exists folders; drop table if exists pages; drop table if exists members;
  create table folders (id text primary key, open text not null, parent text, owner text);
  create table pages (id text primary key, open text not null, folder text not null);
  create table members (id text primary key, open text not null, home text, boss text);
  insert into folders values ('grand', 'no', 'kid', 'bo'), ('kid', 'yes', 'root', 'ada'),
    ('root', 'no', null, null), ('self', 'yes', 'self', 'cy');
  insert into members values ('ada', 'yes', 'kid', 'bo'), ('bo', 'no', 'root', null), ('cy', 'yes', null, 'cy');
  insert into pages values ('p-kid', 'no', 'kid'), ('q-kid', 'yes', 'kid'), ('p-root', 'no', 'root')`

const { parent, owner } = Folder.relations
const parentOpen = Expr.path(parent, Folder.fields.open)
const bossOf = Expr.path(Expr.viewer(Member), Expr.path(Member.relations.boss, Member.fields.id))

/** Each rule over a folder, and the folders that hold it, asked by Ada. */
const cases: ReadonlyArray<readonly [string, Predicate, ReadonlyArray<string>]> = [
  ['its parent is open', Expr.eq(parentOpen, 'yes'), ['grand', 'self']],
  ['its parent says nothing', Expr.isNull(parentOpen), ['root']],
  [
    'its parent is itself',
    Expr.eq(Folder.fields.id, Expr.path(parent, Folder.fields.id)),
    ['self'],
  ],
  [
    "its parent's parent is closed",
    Expr.eq(Expr.path(parent, Expr.path(parent, Folder.fields.open)), 'no'),
    ['grand'],
  ],
  ['no folder is in it', Expr.not(Expr.exists(parent)), ['grand']],
  [
    'an open folder is in it',
    Expr.exists(parent, Expr.eq(Folder.fields.open, 'yes')),
    ['root', 'self'],
  ],
  [
    'a closed folder is in its parent',
    Expr.path(parent, Expr.exists(parent, Expr.eq(Folder.fields.open, 'no'))),
    ['grand'],
  ],
  [
    "its owner's home is open",
    Expr.eq(Expr.path(owner, Expr.path(Member.relations.home, Folder.fields.open)), 'yes'),
    ['kid'],
  ],
  ["its owner is the asker's boss", Expr.eq(owner, bossOf), ['grand']],
]

const viewers = {
  key: (user: { readonly id: string }) => user.id,
  unguarded: 'allow',
  viewer: Member,
} as const
const User = Schema.Struct({ id: Schema.String })
const ruledBy = (rule: Predicate) => {
  const G = Guards.declare(
    'Set',
    User,
    guard => ({ ruled: guard.row(Folder, () => rule) }),
    viewers,
  )
  return { G, Policy: GuardPolicy.implement(G, {}) }
}
const storageOf = ({ folders, pages, members }: Tables) => ({
  Folder: {
    table: folders,
    relations: { parent: { field: folders.parent }, owner: { field: folders.owner } },
    visible: () => undefined,
  },
  Page: { table: pages, relations: { folder: { field: pages.folder } } },
  Member: {
    table: members,
    relations: { home: { field: members.home }, boss: { field: members.boss } },
  },
})

interface Store {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly ids: () => Promise<ReadonlyArray<string>>
}
const sqlite = async (): Promise<Store> => {
  const client = new DatabaseSync(':memory:')
  client.exec(SEED)
  return {
    layer: databaseLayer(drizzle({ client })),
    ids: async () =>
      client
        .prepare('select id from folders order by id')
        .all()
        .map(row => String(row.id)),
  }
}
// One database, seeded anew: each takes seconds to start.
const client = startPglite(PGlite)
afterAll(() => client.close())
const pglite = async (): Promise<Store> => {
  await client.exec(SEED)
  return {
    layer: databaseLayer(drizzlePg({ client })),
    ids: async () =>
      (await client.query<{ id: string }>('select id from folders order by id')).rows.map(
        row => row.id,
      ),
  }
}
const all = ['grand', 'kid', 'root', 'self']
const ada = Option.some({ id: 'ada' })

describe.each([
  ['SQLite', lite, sqlite],
  ['Postgres', pg, pglite],
] as ReadonlyArray<readonly [string, Tables, () => Promise<Store>]>)('on %s', (_, tables, open) => {
  const storage = storageOf(tables)

  it.each(cases)('%s: read, and by a page through its folder', async (_, rule, holds) => {
    const { G, Policy } = ruledBy(rule)
    const Ruled = Folder.pipe(Guards.attach(G, { row: { Read: [G.ruled] } }))
    const Within = Page.pipe(Guards.attach(G, { row: { Read: [Guards.inherit('folder')] } }))
    const visible = GuardDrizzle.visible(Policy, [Ruled, Within])
    const Db = bind(
      { Folder: Ruled, Page: Within, Member },
      {
        ...storage,
        Folder: { ...storage.Folder, visible: visible.Folder },
        Page: { ...storage.Page, visible: visible.Page },
      },
    )
    const { layer } = await open()
    const listed = (ids: ReadonlyArray<string>, of: typeof Db.Folder | typeof Db.Page) =>
      Effect.runPromise(
        source(of)
          .read({ ids, fields: ['id'], principal: ada })
          .pipe(Effect.provide(layer)),
      ).then(rows => rows.map(row => row.id).sort())
    expect(await listed(all, Db.Folder)).toEqual(holds)
    const pages = [
      ['p-kid', 'kid'],
      ['p-root', 'root'],
      ['q-kid', 'kid'],
    ] as const
    expect(
      await listed(
        pages.map(([id]) => id),
        Db.Page,
      ),
    ).toEqual(pages.filter(([, folder]) => holds.includes(folder)).map(([id]) => id))
  })

  it.each(cases)('%s: asked in a query, whose rows hold it', async (_, rule, holds) => {
    const Asked = Query.define('Asked', {}, () =>
      Query.from(Folder).pipe(Query.where(rule), Query.orderBy(Order.asc(Folder.fields.id))),
    )
    const Db = bind({ Folder, Page, Member }, storage)
    const { layer } = await open()
    const page = await Effect.runPromise(
      query(Asked, { entity: Db.Folder })
        .run({
          input: {},
          window: { first: 9 },
          principal: ada,
          viewer: Option.some({ entity: 'Member', id: 'ada' }),
        })
        .pipe(Effect.provide(layer)),
    )
    expect(page.edges.map(edge => edge.id)).toEqual(holds)
  })

  it.each(cases)(
    '%s: a delete takes the rows that hold it, and no other',
    async (_, rule, holds) => {
      const { G, Policy } = ruledBy(rule)
      const Ruled = Folder.pipe(Guards.attach(G, { row: { Delete: [G.ruled] } }))
      const Taken = Page.pipe(Guards.attach(G, {}))
      const Db = bind({ Folder: Ruled, Page: Taken, Member }, storage)
      const Drop = Mutation.write(
        'Drop',
        Write.delete(Entity.input(Ruled, Schema.Struct({ id: Schema.String })), { id: 'id' }),
      )
      const guarded = GuardServer.writer(
        Ruled,
        Policy,
        writer(Db.Folder, { isolation: 'serializable' }),
        { children: [Taken] },
      )
      const handlers = RemoteServer.handlers(
        RemoteServer.make({ entities: [], mutations: [RemoteServer.write(Drop, guarded)] }),
        ada,
      )
      const gone: Array<string> = []
      for (const id of all) {
        // Each asked of the whole tree.
        const { layer, ids } = await open()
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({ requestId: id, mutation: 'Drop', input: { id } })
            .pipe(Effect.result, Effect.provide(layer)),
        )
        const left = await ids()
        gone.push(...all.filter(each => !left.includes(each)))
      }
      expect(gone).toEqual(holds)
    },
    60_000,
  )
})

it('two declarations of one table are told apart by where each is read', async () => {
  // A member here is a folder, and an owner's boss a folder's owner.
  const Db = bind({ Folder, Page, Member }, storageOf(oneName))
  const Asked = Query.define('Asked', {}, () =>
    Query.from(Folder).pipe(
      Query.where(Expr.eq(Expr.path(owner, Member.fields.open), 'yes')),
      Query.orderBy(Order.asc(Folder.fields.id)),
    ),
  )
  const client = new DatabaseSync(':memory:')
  client.exec(`${SEED}; update folders set owner = 'kid' where id = 'root'`)
  const page = await Effect.runPromise(
    query(Asked, { entity: Db.Folder })
      .run({ input: {}, window: { first: 9 }, principal: null })
      .pipe(Effect.provide(databaseLayer(drizzle({ client })))),
  )
  expect(page.edges.map(edge => edge.id)).toEqual(['root'])
})

it('a table under a rule is still found by its index', async () => {
  const visible = { ...storageOf(lite) }
  const { G, Policy } = ruledBy(Expr.eq(Folder.fields.open, 'yes'))
  const Ruled = Folder.pipe(Guards.attach(G, { row: { Read: [G.ruled] } }))
  const Db = bind(
    { Folder: Ruled, Page, Member },
    {
      ...visible,
      Folder: { ...visible.Folder, visible: GuardDrizzle.visible(Policy, [Ruled]).Folder },
    },
  )
  const Asked = Query.define('Asked', {}, () =>
    Query.from(Page).pipe(
      Query.where(
        Expr.eq(Expr.path(Page.relations.folder, Expr.path(parent, Folder.fields.open)), 'yes'),
      ),
      Query.orderBy(Order.asc(Page.fields.id)),
    ),
  )
  const { layer } = await sqlite()
  const [plan] = await Effect.runPromise(
    queryPlans([{ source: query(Asked, { entity: Db.Page }), input: {}, principal: ada }]).pipe(
      Effect.provide(layer),
    ),
  )
  const steps = plan!.plan.join('\n')
  expect(steps.match(/SEARCH folders USING INDEX/g)).toHaveLength(2)
  expect(steps).not.toMatch(/MATERIALIZE|SCAN folders/)
})

describe('a rule through a link its own table does not hold', () => {
  const rule = Expr.eq(Expr.path(owner, Member.fields.open), 'yes')
  const unbound =
    /"Folder\.ruled" goes through Folder\.owner, which is not stored on Folder's own table/
  const { G, Policy } = ruledBy(rule)
  // A folder's owner is the member whose home it is.
  const homes = sqliteTable('homes', {
    id: text('id').primaryKey(),
    open: text('open').notNull(),
    home: text('home').notNull().unique(),
    boss: text('boss'),
  })
  const { Folder: folder, Page: page } = storageOf(lite)
  const storage = {
    Folder: { ...folder, relations: { ...folder.relations, owner: { foreignKey: homes.home } } },
    Page: page,
    Member: {
      table: homes,
      relations: { home: { field: homes.home }, boss: { field: homes.boss } },
    },
  }
  const Alone = { Folder: Folder.pipe(Guards.attach(G, {})), Page: Page.pipe(Guards.attach(G, {})) }

  it('makes no source and no query, nor one of what inherits it', () => {
    const Read = Folder.pipe(Guards.attach(G, { row: { Read: [G.ruled] } }))
    const Inherits = Page.pipe(Guards.attach(G, { row: { Read: [Guards.inherit('folder')] } }))
    const visible = GuardDrizzle.visible(Policy, [Read, Inherits])
    const Db = bind(
      { Folder: Read, Page: Inherits, Member },
      {
        ...storage,
        Folder: { ...storage.Folder, visible: visible.Folder },
        Page: { ...storage.Page, visible: visible.Page },
      },
    )
    expect(() => source(Db.Folder)).toThrow(unbound)
    expect(() => source(Db.Page)).toThrow(unbound)
    const All = Query.define('All', {}, () =>
      Query.from(Read).pipe(Query.orderBy(Order.asc(Read.fields.id))),
    )
    expect(() => query(All, { entity: Db.Folder })).toThrow(unbound)
    // Whatever compiles it asks, whoever made the rule.
    expect(() =>
      compileWhere(Query.from(Read).pipe(Query.where(rule)), Db.Folder, {}, 'Folder.ruled'),
    ).toThrow(unbound)
  })

  it.each(['Update', 'Delete'] as const)('makes no writer by its %s rule', interaction => {
    const Ruled = Folder.pipe(Guards.attach(G, { row: { [interaction]: [G.ruled] } }))
    const Db = bind({ Folder: Ruled, Page: Alone.Page, Member }, storage)
    expect(() =>
      GuardServer.writer(Ruled, Policy, writer(Db.Folder), { children: [Alone.Page] }),
    ).toThrow(unbound)
  })

  it("makes no writer of what takes a child by the child's Delete rule", () => {
    const Set = Guards.declare(
      'Set',
      User,
      guard => ({
        far: guard.row(Page, () =>
          Expr.eq(Expr.path(Page.relations.folder, Expr.path(owner, Member.fields.open)), 'yes'),
        ),
        near: guard.row(Page, () =>
          Expr.path(Page.relations.folder, Expr.exists(Page.relations.folder)),
        ),
      }),
      viewers,
    )
    const guarded = (each: typeof Set.far | typeof Set.near) => {
      const Child = Page.pipe(Guards.attach(Set, { row: { Delete: [each] } }))
      const Db = bind({ Folder: Alone.Folder, Page: Child, Member }, storage)
      return GuardServer.writer(Alone.Folder, GuardPolicy.implement(Set, {}), writer(Db.Folder), {
        children: [Child],
      })
    }
    expect(() => guarded(Set.far)).toThrow(/"Page\.far" goes through Folder\.owner/)
    expect(() => guarded(Set.near)).not.toThrow()
  })

  it('names the Entity a rule is over where that is bound nowhere beside', () => {
    const { folders, pages } = lite
    const near = Expr.path(Page.relations.folder, Expr.exists(Page.relations.folder))
    const Set = Guards.declare(
      'Set',
      User,
      guard => ({ near: guard.row(Page, () => near) }),
      viewers,
    )
    const SetPolicy = GuardPolicy.implement(Set, {})
    const Child = Page.pipe(Guards.attach(Set, { row: { Delete: [Set.near] } }))
    const Root = Folder.pipe(Guards.attach(Set, {}))
    const alone = entity('Folder', folders, { visible: () => undefined })
    expect(() => GuardServer.writer(Root, SetPolicy, writer(alone), { children: [Child] })).toThrow(
      /"Page\.near" reaches Page, which is not bound beside it/,
    )

    const Read = Folder.pipe(Guards.attach(G, { row: { Read: [G.ruled] } }))
    const Inherits = Page.pipe(Guards.attach(G, { row: { Read: [Guards.inherit('folder')] } }))
    const within = (visible: Visible) =>
      source(
        entity('Page', pages, {
          fields: { id: Schema.String, open: Schema.String },
          relations: { folder: one(entity('Folder', folders), { field: pages.folder }) },
          visible,
        }),
      )
    expect(() => within(GuardDrizzle.visible(Policy, [Read, Inherits]).Page)).toThrow(
      /"Folder\.ruled" reaches Member, which is not bound beside it/,
    )
    // One that reads its own row alone needs nothing bound beside it.
    const own = ruledBy(Expr.eq(Folder.fields.open, 'yes'))
    const Plain = Folder.pipe(Guards.attach(own.G, { row: { Read: [own.G.ruled] } }))
    const Under = Page.pipe(Guards.attach(own.G, { row: { Read: [Guards.inherit('folder')] } }))
    expect(() => within(GuardDrizzle.visible(own.Policy, [Plain, Under]).Page)).not.toThrow()
  })
})
