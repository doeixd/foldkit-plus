// @vitest-environment node
/**
 * A rule that follows an Entity back to its own table, which SQL needs an alias
 * for: refused where a source, a query or a writer is made of it, and by whatever
 * compiles it.
 * `pnpm mutate packages/guard/test/selfLink.mutations.ts`.
 */
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity, Expr, Order, Relation, type Predicate } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { bind, compileWhere, query, source, writer } from 'foldkit-remote-drizzle'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const User = Schema.Struct({ id: Schema.String })
const FolderBase = Entity.define(
  'Folder',
  Schema.Struct({ id: Schema.String, open: Schema.String }),
)
const PageBase = Entity.define('Page', Schema.Struct({ id: Schema.String, open: Schema.String }))
const MemberBase = Entity.define(
  'Member',
  Schema.Struct({ id: Schema.String, name: Schema.String }),
)
const optional = { optional: true } as const
const Related = Entity.relate(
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
const { Folder, Page, Member } = Related

const folders = sqliteTable('folders', {
  id: text('id').primaryKey(),
  open: text('open').notNull(),
  parent: text('parent'),
  owner: text('owner'),
})
const pages = sqliteTable('pages', {
  id: text('id').primaryKey(),
  open: text('open').notNull(),
  folder: text('folder').notNull(),
})
const members = sqliteTable('members', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  home: text('home'),
  boss: text('boss'),
})

const viewers = {
  key: (user: { readonly id: string }) => user.id,
  unguarded: 'allow',
  viewer: Member,
} as const
const root = Expr.path(Folder.relations.parent, Folder.fields.open)
const cases: ReadonlyArray<readonly [string, Predicate, RegExp]> = [
  ['a path', Expr.eq(root, 'yes'), /"Folder\.ruled" reaches Folder's table twice/],
  ['a path asked whether it is null', Expr.isNull(root), /reaches Folder's table twice/],
  ['an exists', Expr.not(Expr.exists(Folder.relations.parent)), /reaches Folder's table twice/],
  [
    'a path that comes back through another Entity',
    Expr.eq(
      Expr.path(Folder.relations.owner, Expr.path(Member.relations.home, Folder.fields.open)),
      'yes',
    ),
    /reaches Folder's table twice/,
  ],
  [
    'a path from the viewer that comes back to its own table',
    Expr.eq(
      Folder.fields.open,
      Expr.path(Expr.viewer(Member), Expr.path(Member.relations.boss, Member.fields.name)),
    ),
    /reaches Member's table twice/,
  ],
]
const storage = {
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
}
const ruledBy = (rule: Predicate) =>
  Guards.declare('Set', User, guard => ({ ruled: guard.row(Folder, () => rule) }), viewers)

describe.each(cases)('a rule by %s', (_, rule, twice) => {
  const G = ruledBy(rule)
  const Policy = GuardPolicy.implement(G, {})

  it('is no Read rule: neither a source nor a query is made of it, nor of what inherits it', () => {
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
    expect(() => source(Db.Folder)).toThrow(twice)
    expect(() => source(Db.Page)).toThrow(twice)
    expect(() => source(Db.Member)).not.toThrow()
    const All = Query.define('All', {}, () =>
      Query.from(Read).pipe(Query.orderBy(Order.asc(Read.fields.id))),
    )
    expect(() => query(All, { entity: Db.Folder })).toThrow(twice)
    // What a request compiles is refused too, whoever made the rule.
    expect(() =>
      compileWhere(Query.from(Read).pipe(Query.where(rule)), Db.Folder, {}, 'Folder.ruled'),
    ).toThrow(twice)
  })

  it.each(['Update', 'Delete'] as const)('is no %s rule of a writer', interaction => {
    const Ruled = Folder.pipe(Guards.attach(G, { row: { [interaction]: [G.ruled] } }))
    const Taken = Page.pipe(Guards.attach(G, {}))
    const Db = bind({ Folder: Ruled, Page: Taken, Member }, storage)
    expect(() =>
      GuardServer.writer(Ruled, Policy, writer(Db.Folder), { children: [Taken] }),
    ).toThrow(twice)
  })
})

it("a child's Delete rule is asked over the child's table", () => {
  const siblings = Expr.exists(Page.relations.folder, Expr.eq(Page.fields.open, 'yes'))
  const G = Guards.declare(
    'Set',
    User,
    guard => ({
      ruled: guard.row(Page, () => Expr.path(Page.relations.folder, siblings)),
      open: guard.row(Page, () =>
        Expr.eq(Expr.path(Page.relations.folder, Folder.fields.open), 'yes'),
      ),
    }),
    viewers,
  )
  const Policy = GuardPolicy.implement(G, {})
  const guarded = (rule: typeof G.ruled | typeof G.open) => {
    const Child = Page.pipe(Guards.attach(G, { row: { Delete: [rule] } }))
    const Root = Folder.pipe(Guards.attach(G, {}))
    const Db = bind({ Folder: Root, Page: Child, Member }, storage)
    return GuardServer.writer(Root, Policy, writer(Db.Folder), { children: [Child] })
  }
  expect(() => guarded(G.ruled)).toThrow(/"Page\.ruled" reaches Page's table twice/)
  expect(() => guarded(G.open)).not.toThrow()
})

it('a table is met twice by its name, whichever object declares it', () => {
  // SQLite folds the case of a name; one table may be declared once per Entity.
  const again = sqliteTable('Folders', {
    id: text('id').primaryKey(),
    name: text('open').notNull(),
    home: text('parent'),
    boss: text('owner'),
  })
  const rule = Expr.eq(Expr.path(Folder.relations.owner, Member.fields.name), 'yes')
  const over = (table: typeof members | typeof again) => {
    const G = ruledBy(rule)
    const Ruled = Folder.pipe(Guards.attach(G, { row: { Read: [G.ruled] } }))
    const visible = GuardDrizzle.visible(GuardPolicy.implement(G, {}), [Ruled]).Folder
    return bind(
      { Folder: Ruled, Page, Member },
      {
        ...storage,
        Folder: { ...storage.Folder, visible },
        Member: { table, relations: { home: { field: table.home }, boss: { field: table.boss } } },
      },
    ).Folder
  }
  expect(() => source(over(again))).toThrow(/"Folder\.ruled" reaches Member's table twice/)
  expect(() => source(over(members))).not.toThrow()
})
