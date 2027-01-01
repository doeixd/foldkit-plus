// @vitest-environment node
/**
 * A rule that reads a field of the principal's no database takes (NaN, an
 * infinity, text holding a NUL) cannot be asked, and one whose sum over their
 * fields alone is too large to add has no answer for any row, so the policy
 * leaves both out.
 * What stands in its place holds for no row: a list of that rule alone is a
 * refusal at every door, never a list without rules, and a rule beside it in
 * the list still lets through what it lets through.
 */
import { DatabaseSync } from 'node:sqlite'
import { Node, Path } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Option, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, Remote, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Condition, Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const id = Schema.String
const Asker = Schema.Struct({
  id,
  level: Schema.Number,
  word: Schema.String,
  paid: Schema.Int,
  owed: Schema.Int,
})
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
    ranked: guard.row(E.Doc, p =>
      Expr.and(Expr.gt(p.level, 3), Expr.eq(p.word, 'x'), Expr.lt(Expr.add(p.paid, p.owed), 9)),
    ),
    named: guard.row(E.Doc, () => Expr.isNotNull(E.Doc.fields.id)),
    pageRanked: guard.row(E.Page, p =>
      Expr.and(Expr.gt(p.level, 3), Expr.eq(p.word, 'x'), Expr.lt(Expr.add(p.paid, p.owed), 9)),
    ),
    pageNamed: guard.row(E.Page, () => Expr.isNotNull(E.Page.fields.id)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {})
const Shelf = E.Folder.pipe(
  Guards.attach(G, { row: { Read: [Guards.anyone], Delete: [Guards.anyone] } }),
)
const plain: Asker = { id: 'ada', level: 5, word: 'x', paid: 1, owed: 1 }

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
/** Anyone may write a doc, but where the one rule asked about says otherwise. */
const open = { Create: [Guards.anyone], Update: [Guards.anyone], Delete: [Guards.anyone] }
/** The docs, with the rule on one surface of theirs, alone or beside a rule that holds for every doc. */
const surfaces = {
  Read: (rule: Rules) => ({ row: { ...open, Read: rule } }),
  'title.Read': (rule: Rules) => ({
    row: open,
    members: { title: { Read: rule } },
  }),
  Update: (rule: Rules) => ({ row: { ...open, Update: rule } }),
  'title.Update': (rule: Rules) => ({
    row: open,
    members: { title: { Update: rule } },
  }),
  Create: (rule: Rules) => ({ row: { ...open, Create: rule } }),
  Delete: (rule: Rules) => ({ row: { ...open, Delete: rule } }),
  'folder.Link': (rule: Rules) => ({
    row: open,
    relations: { folder: { Link: rule } },
  }),
  'folder.Unlink': (rule: Rules) => ({
    row: open,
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
  // Every door below is one the server's start is satisfied applies its rules.
  GuardServer.validate(Policy, {
    entities: [Shelf, Doc, Page],
    domain: Remote.define({ entities: [Shelf, Doc, Page] }),
    server,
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
    ['a sum too large', { ...plain, paid: Number.MAX_SAFE_INTEGER }],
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

describe('a sum over the principal alone that is too large to add', () => {
  const { title } = E.Doc.fields
  const S = Guards.declare(
    'Sums',
    Asker,
    guard => ({
      alone: guard.row(E.Doc, p => Expr.gt(Expr.add(p.paid, p.owed), 0)),
      'or true of the row': guard.row(E.Doc, p =>
        Expr.or(Expr.eq(title, 'a'), Expr.gt(Expr.add(p.paid, p.owed), 0)),
      ),
      'and false of the row': guard.row(E.Doc, p =>
        Expr.not(Expr.and(Expr.eq(title, 'z'), Expr.gt(Expr.add(p.paid, p.owed), 0))),
      ),
      'under isNull': guard.row(E.Doc, p =>
        Expr.or(Expr.eq(title, 'a'), Expr.isNull(Expr.add(p.paid, p.owed))),
      ),
      'beside a null of the row': guard.row(E.Doc, p =>
        Expr.isNull(
          Expr.and(Expr.eq(E.Doc.relations.folder, 'f1'), Expr.gt(Expr.add(p.paid, p.owed), 0)),
        ),
      ),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const Sums = GuardPolicy.implement(S, {})
  const rich = Option.some<Asker>({ ...plain, paid: Number.MAX_SAFE_INTEGER })
  const names = [
    'alone',
    'or true of the row',
    'and false of the row',
    'under isNull',
    'beside a null of the row',
  ] as const

  it.each(names)(
    '%s is refused on every row, and takes nothing from a rule beside it',
    async name => {
      const rule = S[name]
      const node = Path.nodeOf(rule.body)
      const ruled = (Read: ReadonlyArray<typeof rule | typeof S.alone>) =>
        Effect.runSync(Sums.readable(E.Doc.pipe(Guards.attach(S, { row: { Read } })), rich))
      // What metakit's evaluator makes of it, over rows of each kind.
      for (const [said, folder] of [
        ['a', 'Folder:f1'],
        ['b', null],
      ]) {
        const env = { row: { id: 'd1', title: said, folder }, input: Sums.inputOf(rich) }
        expect(Node.isRefusal(evalNode(node, env))).toBe(true)
      }
      expect(ruled([rule])).toBe(Condition.never)
      expect(ruled([rule, S.alone])).toBe(Condition.never)
      expect(
        Effect.runSync(
          Sums.readable(
            E.Doc.pipe(Guards.attach(S, { row: { Read: [rule, Guards.anyone] } })),
            rich,
          ),
        ),
      ).toBe(Condition.always)
    },
  )
})

describe('what the page is told where the asker’s own fields decide', () => {
  const { title } = E.Doc.fields
  const H = Guards.declare(
    'Hidden',
    Asker,
    guard => ({
      nobody: guard.row(E.Folder, () => Expr.eq(E.Folder.fields.id, 'none')),
      // Reads the link: its answer alone would tell a link to a hidden folder from none.
      loose: guard.row(E.Doc, p =>
        Expr.and(Expr.isNull(E.Doc.relations.folder), Expr.gt(p.level, 3), Expr.eq(p.word, 'x')),
      ),
      titled: guard.row(E.Doc, () => Expr.eq(title, 'a')),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const Hides = GuardPolicy.implement(H, {})
  const Folders = E.Folder.pipe(Guards.attach(H, { row: { Read: [H.nobody] } }))

  /** What each doc's reader is told: d1's folder is hidden from them, d2 has none. */
  const told = async (Update: ReadonlyArray<typeof H.loose | typeof H.titled>, asker: Asker) => {
    const Doc = E.Doc.pipe(Guards.attach(H, { row: { Update } }), Guards.may)
    const visible = GuardDrizzle.visible(Hides, [Folders, Doc])
    const Db = bind(
      { Folder: Folders, Doc, Page: E.Page },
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
    const server = RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
      entities: [source(Db.Doc, { filter: GuardServer.filter(Doc, Hides) })],
      mutations: [],
    })
    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec(SCHEMA)
    const { entities } = await Effect.runPromise(
      RemoteServer.handlers(server, Option.some(asker))
        .FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: ['d1', 'd2'].map(each => ({
            entity: 'Doc',
            id: each,
            fields: ['folder', 'may'],
          })),
        })
        .pipe(
          Effect.provide(databaseLayer(drizzle({ client: sqlite }))),
          Effect.provide(Logger.layer([])),
        ),
    )
    return entities.map(({ values }) => ({
      folder: values['folder'],
      update: Schema.decodeUnknownSync(Schema.Struct({ row: Lets }))(values['may']).row['Update'],
    }))
  }
  const both = (update: boolean | undefined) => [
    { folder: null, update },
    { folder: null, update },
  ]

  it('is the same of a hidden folder and of none', async () => {
    const rich = { ...plain, level: Infinity }
    const nul = { ...plain, word: `x${String.fromCharCode(0)}` }
    // Asked, the rule would tell them apart, so nothing is said.
    expect(await told([H.loose], plain)).toEqual(both(undefined))
    // Not asked, it says no of every doc, which tells of none (the walk's seed 54305581, round 281).
    expect(await told([H.loose], rich)).toEqual(both(false))
    // And a rule beside it says what it says (round 286).
    expect(await told([H.loose, H.titled], nul)).toEqual(both(true))
    expect(await told([H.loose, H.titled], plain)).toEqual(both(undefined))
  })
})
