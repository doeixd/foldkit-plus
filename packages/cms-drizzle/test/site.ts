/**
 * A site for the tests that run whole operations against its tables: people of
 * three roles, a type of content that can be unpublished and one that cannot,
 * and the server over a store of either dialect.
 */
import { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Exit, Option, Schema, type Layer } from 'effect'
import { Cms, type Transition } from 'foldkit-cms'
import { Entity, Expr } from 'foldkit-entity'
import { Form } from 'foldkit-form'
import { Guards } from 'foldkit-guard'
import { GuardDrizzle } from 'foldkit-guard/drizzle'
import { GuardPolicy } from 'foldkit-guard/policy'
import { Diagnostics, Mutation, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { DrizzleDatabase, bind, databaseLayer } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import {
  CmsServer,
  Transaction,
  pgTables,
  sqliteSchema,
  sqliteTables,
  type CmsTables,
} from '../src/index.js'

const Person = Schema.Struct({
  name: Schema.String,
  role: Schema.Literals(['editor', 'writer', 'reviewer']),
})
type Person = typeof Person.Type
export type Principal = Option.Option<Person>
/** An editor does everything, a writer shows nothing to a visitor, a reviewer only reads. */
export const people: Readonly<Record<string, Person>> = {
  ed: { name: 'ed', role: 'editor' },
  eve: { name: 'eve', role: 'editor' },
  wes: { name: 'wes', role: 'writer' },
  rex: { name: 'rex', role: 'reviewer' },
}
export const reads = (who: Principal) => Option.isSome(who)
export const writes = (who: Principal) => Option.exists(who, ({ role }) => role !== 'reviewer')
export const editorsOnly: ReadonlyArray<Transition> = [
  'publish',
  'unpublish',
  'schedule',
  'unschedule',
]
export const lets = (who: Principal, transition: Transition) =>
  !editorsOnly.includes(transition) || Option.exists(who, ({ role }) => role === 'editor')

const Post = Entity.define(
  'Post',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    slug: Schema.String,
    publishedAt: Schema.NullOr(Schema.String),
  }),
).pipe(Cms.roles({ label: 'title', slug: 'slug', published: 'publishedAt' }))
/** A type of content with no `published` role: what is there is seen. */
const Page = Entity.define('Page', Schema.Struct({ id: Schema.String, title: Schema.String }))

const G = Guards.declare(
  'Torture',
  Person,
  guard => ({
    isAuthor: guard.principal(),
    isEditor: guard.principal(),
    isPublished: guard.row(Post, () => Expr.isNotNull(Post.fields.publishedAt)),
  }),
  { key: person => person.name, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  isAuthor: (who, { interaction }) => (interaction === 'Read' ? reads(who) : writes(who)),
  isEditor: who => Option.exists(who, ({ role }) => role === 'editor'),
})
const GuardedPost = Post.pipe(Guards.attach(G, { row: { Read: [G.isPublished, G.isAuthor] } }))

export const PostInput = Schema.Struct({ title: Schema.String, slug: Schema.String })
export const PageInput = Schema.Struct({ title: Schema.String })
export const declared = {
  posts: Cms.content('posts', {
    entity: Post,
    form: Form.make('postsForm', Entity.input(Post, PostInput)),
    publish: {
      create: Mutation.make('CreatePost', { Input: PostInput, Output: { id: Schema.String } }),
      update: Mutation.make('UpdatePost', {
        Input: { ...PostInput.fields, id: Schema.String },
        Output: {},
      }),
    },
    words: { one: 'post', many: 'posts' },
  }),
  pages: Cms.content('pages', {
    entity: Page,
    form: Form.make('pagesForm', Entity.input(Page, PageInput)),
    publish: {
      create: Mutation.make('CreatePage', { Input: PageInput, Output: { id: Schema.String } }),
      update: Mutation.make('UpdatePage', {
        Input: { ...PageInput.fields, id: Schema.String },
        Output: {},
      }),
    },
    words: { one: 'page', many: 'pages' },
  }),
}
export type Type = keyof typeof declared

// ---- The server.

type Writes = {
  insert: (table: unknown) => { values: (values: object) => PromiseLike<unknown> }
  update: (table: unknown) => {
    set: (values: object) => { where: (where: unknown) => PromiseLike<unknown> }
  }
}
const lite = {
  posts: sqliteTable('posts', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    slug: text('slug').notNull().unique(),
    publishedAt: text('published_at'),
  }),
  pages: sqliteTable('pages', { id: text('id').primaryKey(), title: text('title').notNull() }),
}

const pg = {
  posts: pgTable('posts', {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
    slug: pgText('slug').notNull().unique(),
    publishedAt: pgText('published_at'),
  }),
  pages: pgTable('pages', { id: pgText('id').primaryKey(), title: pgText('title').notNull() }),
}

export interface Store {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly rows: (statement: string) => Promise<ReadonlyArray<Record<string, unknown>>>
  readonly close: () => unknown
  readonly tables: CmsTables
  readonly content: typeof lite | typeof pg
  readonly transaction: Transaction
}
export const openLite = async (): Promise<Store> => {
  const client = new DatabaseSync(':memory:')
  client.exec(`${sqliteSchema}
    create table posts (id text primary key, title text not null, slug text not null unique, published_at text);
    create table pages (id text primary key, title text not null);`)
  return {
    layer: databaseLayer(drizzle({ client })),
    rows: async statement => client.prepare(statement).all() as Array<Record<string, unknown>>,
    close: () => client.close(),
    tables: sqliteTables(),
    content: lite,
    transaction: Transaction.statements,
  }
}

/** A Postgres that `run` reaches, its tables made anew. */
export const openPostgres = async (layer: Store['layer'], run: Store['rows']): Promise<Store> => {
  const names = 'cms_entries, cms_drafts, cms_revisions, posts, pages'
  for (const each of [
    `drop table if exists ${names}`,
    `create table cms_entries (
      id text primary key, type text not null, target_id text, label text not null,
      created_by text, created_at text not null, archived_at text, revision integer,
      version text not null, last_change text not null, changed_by text, changed_at text not null)`,
    `create table cms_drafts (
      id text primary key, "values" jsonb, model jsonb, form text not null,
      updated_at text not null, updated_by text,
      scheduled_for text, scheduled_by text, schedule_error text)`,
    `create table cms_revisions (
      id text primary key, entry_id text not null, n integer not null, "values" jsonb,
      published_at text not null, published_by text)`,
    'create table posts (id text primary key, title text not null, slug text not null unique, published_at text)',
    'create table pages (id text primary key, title text not null)',
  ])
    await run(each)
  return {
    layer,
    rows: run,
    close: () => undefined,
    tables: pgTables(),
    content: pg,
    transaction: Transaction.drizzle,
  }
}

export const serve = (store: Store, now: () => Date) => {
  const { content, tables, transaction } = store
  const Db = bind(
    { Post: GuardedPost, Page },
    {
      Post: { table: content.posts, visible: GuardDrizzle.visible(Policy, [GuardedPost]).Post },
      Page: { table: content.pages },
    },
  )
  let made = 0
  const handlers = (type: Type) => ({
    create: RemoteServer.mutation<
      Principal,
      DrizzleDatabase,
      string,
      { title: string },
      { id: string }
    >(
      declared[type].publish.create as never, // cast: one shape of handler for both types
      ({ input }) =>
        Effect.gen(function* () {
          const database = (yield* DrizzleDatabase) as unknown as Writes
          const id = `made${made + 1}`
          yield* Effect.promise(async () => database.insert(content[type]).values({ ...input, id }))
          made++
          return { output: { id } }
        }),
    ),
    update: RemoteServer.mutation<Principal, DrizzleDatabase, string, { id: string }, {}>(
      declared[type].publish.update as never, // cast: as above
      ({ input: { id, ...input } }) =>
        Effect.gen(function* () {
          const database = (yield* DrizzleDatabase) as unknown as Writes
          yield* Effect.promise(async () =>
            database.update(content[type]).set(input).where(eq(content[type].id, id)),
          )
          return { output: {} }
        }),
    ),
  })
  const editors = [G.isEditor]
  const cms = CmsServer.make({
    tables,
    content: [
      { type: declared.posts, entity: GuardedPost, binding: Db.Post, ...handlers('posts') },
      { type: declared.pages, entity: Page, binding: Db.Page, ...handlers('pages') },
    ],
    transaction,
    policy: Policy,
    authors: [G.isAuthor],
    transitions: Object.fromEntries(editorsOnly.map(each => [each, editors])),
    now,
    nameOf: who => Option.getOrNull(Option.map(who, ({ name }) => name)),
  })
  const server = RemoteServer.make({
    entities: [...cms.sources],
    queries: [...cms.queries],
    mutations: [...cms.mutations],
  })
  const quiet = Diagnostics.collect()
  let requests = 0
  const run = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
    Effect.runPromise(
      Effect.exit(
        effect.pipe(
          Effect.provide(store.layer),
          Effect.provideService(Diagnostics.Reporter, quiet.report),
        ),
      ),
    )
  return {
    due: (at = now()) =>
      run(cms.due(at, { as: name => Option.fromUndefinedOr(people[name ?? '']) })),
    mutate: (who: Principal, mutation: string, input: unknown) =>
      run(
        RemoteServer.handlers(server, who).FoldkitRemoteMutate({
          requestId: `r${++requests}`,
          mutation,
          input,
        }),
      ),
    list: (who: Principal, input: object) =>
      run(
        RemoteServer.handlers(server, who).FoldkitRemoteQuery({
          query: 'CmsEntries',
          input,
          window: { first: 50 },
        }),
      ),
    bySlug: (who: Principal, slug: string) =>
      run(
        RemoteServer.handlers(server, who).FoldkitRemoteQuery({
          query: 'postsBySlug',
          input: { slug },
          window: { first: 50 },
        }),
      ),
    read: (
      who: Principal,
      entity: string,
      ids: ReadonlyArray<string>,
      fields: ReadonlyArray<string>,
    ) =>
      run(
        RemoteServer.handlers(server, who).FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: ids.map(id => ({ entity, id, fields: [...fields] })),
        }),
      ),
    /** What the server told no caller: a failure of its own. */
    reported: quiet.reported,
  }
}

// ---- An entry two operations meet on.

const at = '2026-06-01T00:00:00.000Z'
export type Ask = readonly [who: string, operation: string, input: object]
const alone = { entry: 'n0' }
export const asks = (title: string): ReadonlyArray<Ask> => {
  const draft = {
    type: 'posts',
    label: title,
    values: { title, slug: 'a' },
    model: null,
    form: 'f',
  }
  return [
    ['wes', 'CmsSaveDraft', { ...alone, ...draft }],
    ['ed', 'CmsSaveDraft', { ...alone, ...draft }],
    ['wes', 'CmsDiscardDraft', alone],
    ['ed', 'CmsPublish', alone],
    ['ed', 'CmsUnpublish', alone],
    ['ed', 'CmsSchedule', { ...alone, at: '2026-06-02T00:00:00.000Z' }],
    ['ed', 'CmsUnschedule', alone],
    ['ed', 'CmsArchive', alone],
    ['wes', 'CmsUnarchive', alone],
    ['wes', 'CmsRestore', { ...alone, revision: 1 }],
  ]
}
const [, first, , publish, , schedule, , archive] = asks('First')
/** What was done to the entry before the two meet. */
export const befores: Readonly<Record<string, ReadonlyArray<Ask>>> = {
  'nothing yet': [],
  'a draft': [first!],
  'a scheduled draft': [first!, schedule!],
  published: [first!, publish!],
  'published, with a draft': [first!, publish!, asks('Second')[1]!],
  'an archived draft': [first!, archive!],
  'archived, published': [first!, publish!, archive!],
}

/** A site of its own, `before` done to it, and what two operations meeting on it need. */
export const site = async (before: ReadonlyArray<Ask>, open: () => Promise<Store> = openLite) => {
  const store = await open()
  let clock = Date.parse(at)
  const over = (through: Store, transaction = store.transaction) =>
    serve({ ...through, transaction }, () => new Date(clock))
  const plain = over(store)
  /** The entry's version, as an editor that has just read it holds it; none of one that is not there. */
  const look = async () => {
    const [entry] = await store.rows('select version from cms_entries')
    return entry === undefined ? null : String(entry['version'])
  }
  let answered: unknown
  const ask = async (
    server: ReturnType<typeof serve>,
    [who, operation, input]: Ask,
    version: string | null,
  ) => {
    const exit = await server.mutate(Option.some(people[who]!), operation, { ...input, version })
    if (Exit.isSuccess(exit)) answered = exit.value.output
    return Exit.isSuccess(exit) ? 'done' : 'refused'
  }
  for (const each of before) {
    clock += 1000
    if ((await ask(plain, each, await look())) !== 'done') throw new Error(`setup: ${each[1]}`)
  }
  clock += 1000
  return {
    store,
    over,
    plain,
    ask,
    seen: await look(),
    /** What the last operation that was made answered. */
    said: () => answered,
    // The versions are random: that each is new is asked where one operation is made alone.
    left: async () =>
      JSON.stringify(
        await Promise.all(
          [
            'select id, target_id, label, archived_at, revision, last_change from cms_entries',
            'select id, "values", updated_by, scheduled_for, scheduled_by from cms_drafts',
            'select n, "values", published_by from cms_revisions order by n',
            'select title, slug, published_at from posts',
          ].map(store.rows),
        ),
      ),
  }
}
