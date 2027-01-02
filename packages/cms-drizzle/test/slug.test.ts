/**
 * A content type with an address: found by its slug behind the audience
 * boundary, and a taken slug refused by name, whether the check saw it or the
 * unique index did.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Cms } from 'foldkit-cms'
import { Entity, Expr } from 'foldkit-entity'
import { Guards } from 'foldkit-guard'
import { GuardDrizzle } from 'foldkit-guard/drizzle'
import { GuardPolicy } from 'foldkit-guard/policy'
import { Form } from 'foldkit-form'
import { Diagnostics, Mutation } from 'foldkit-remote'
import { DrizzleDatabase, bind, databaseLayer } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { CmsServer, Transaction, sqliteSchema, sqliteTables } from '../src/index.js'

const Author = Schema.Struct({ name: Schema.String })
type Principal = Option.Option<typeof Author.Type>
const author: Principal = Option.some({ name: 'ada' })
const visitor: Principal = Option.none()

const articles = sqliteTable('articles', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  publishedAt: text('published_at'),
})
const Article = Entity.define(
  'Article',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    slug: Schema.String,
    publishedAt: Schema.NullOr(Schema.String),
  }),
).pipe(Cms.roles({ label: 'title', slug: 'slug', published: 'publishedAt' }))

const Input = Schema.Struct({ title: Schema.String, slug: Schema.String })
const Articles = Cms.content('articles', {
  entity: Article,
  form: Form.make('ArticleForm', Entity.input(Article, Input)),
  publish: {
    create: Mutation.make('CreateArticle', { Input, Output: { id: Schema.String } }),
    update: Mutation.make('UpdateArticle', {
      Input: { ...Input.fields, id: Schema.String },
      Output: {},
    }),
  },
  words: { one: 'Article', many: 'Articles' },
})

type Writes = {
  insert: (table: unknown) => { values: (values: object) => unknown }
  update: (table: unknown) => { set: (values: object) => { where: (where: unknown) => unknown } }
}
const write = (run: (database: Writes) => unknown) =>
  Effect.gen(function* () {
    const database = (yield* DrizzleDatabase) as unknown as Writes
    yield* Effect.promise(() => Promise.resolve(run(database)))
  })

const G = Guards.declare(
  'Cms',
  Author,
  guard => ({
    isAuthor: guard.principal(),
    isPublished: guard.row(Article, () => Expr.isNotNull(Article.fields.publishedAt)),
  }),
  { key: author => author.name, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, { isAuthor: Option.isSome })
const GuardedArticle = Article.pipe(
  Guards.attach(G, { row: { Read: [G.isPublished, G.isAuthor] } }),
)
const Db = bind(
  { Article: GuardedArticle },
  { Article: { table: articles, visible: GuardDrizzle.visible(Policy, [GuardedArticle]).Article } },
)

const open = (ids = 'id text primary key', more = '') => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    ${sqliteSchema}
    create table articles (${ids}, title text not null, slug text not null unique, published_at text);
    insert into articles values ('a1', 'Live', 'live', '2026-01-01'), ('a2', 'Hidden', 'hidden', null);
    insert into cms_entries values
      ('e1', 'articles', 'a1', 'Live', null, '2026-01-01T00:00:00.000Z', null, null, 1, 'save', 'ada', '2026-01-01T00:00:00.000Z'),
      ('e5', 'articles', null, 'New', null, '2026-01-05T00:00:00.000Z', null, null, 1, 'save', 'ada', '2026-01-01T00:00:00.000Z');
    ${more}
  `)
  let made = 0
  const cms = CmsServer.make({
    tables: sqliteTables(),
    content: [
      {
        type: Articles,
        entity: GuardedArticle,
        binding: Db.Article,
        create: RemoteServer.mutation<
          Principal,
          DrizzleDatabase,
          string,
          typeof Input.Type,
          { id: string }
        >(Articles.publish.create, ({ input }) =>
          Effect.gen(function* () {
            // Someone else's publish, landing between the check and this one.
            if (input.title === 'Raced')
              yield* write(database =>
                database.insert(articles).values({ id: 'other', title: 'Other', slug: input.slug }),
              )
            // A unique index refusing, and not the slug's: the primary key.
            const id = input.title === 'Collides' ? 'a1' : `made${++made}`
            yield* write(database => database.insert(articles).values({ id, ...input }))
            return { output: { id } }
          }),
        ),
        update: RemoteServer.mutation<Principal, DrizzleDatabase>(Articles.publish.update, () =>
          Effect.die(new Error('the database is on fire')),
        ),
      },
    ],
    transaction: Transaction.statements,
    policy: Policy,
    authors: [G.isAuthor],
  })
  const server = RemoteServer.make({
    entities: [...cms.sources],
    queries: [...cms.queries],
    mutations: [...cms.mutations],
  })
  const layer = databaseLayer(drizzle({ client: sqlite }))
  const collected = Diagnostics.collect()
  let requests = 0
  /** An operation as somebody asks it who was just shown the entry, unless it names a version. */
  const shown = (input: object) => ({
    version: versionOf((input as { entry: string }).entry),
    ...input,
  })
  const versionOf = (entry: string) => {
    const held = sqlite.prepare('select version from cms_entries where id = ?').get(entry)
    return held === undefined ? null : String(held['version'])
  }
  const as = (principal: Principal) => {
    const handlers = RemoteServer.handlers(server, principal)
    const mutate = (mutation: string, input: object) =>
      Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({ requestId: `r${++requests}`, mutation, input: shown(input) })
          .pipe(
            Effect.provide(layer),
            Effect.provideService(Diagnostics.Reporter, collected.report),
          ),
      )
    return {
      mutate,
      /** The error a mutation is refused with, as the client receives it. */
      refused: (mutation: string, input: object) =>
        Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({ requestId: `r${++requests}`, mutation, input: shown(input) })
            .pipe(
              Effect.catchTags({
                Forbidden: Effect.die,
                Unauthenticated: Effect.die,
                PrincipalChanged: Effect.die,
              }),
              Effect.flip,
              Effect.provide(layer),
            ),
        ),
      bySlug: (slug: string) =>
        Effect.runPromise(
          handlers
            .FoldkitRemoteQuery({ query: 'articlesBySlug', input: { slug }, window: { first: 5 } })
            .pipe(Effect.provide(layer)),
        ).then(page => page.edges.map(edge => edge.id)),
      draft: (entry: string, values: object) =>
        mutate('CmsSaveDraft', {
          entry,
          type: 'articles',
          label: 'x',
          values,
          model: null,
          form: 'ArticleForm@1',
        }),
    }
  }
  const count = (where: string) =>
    Number((sqlite.prepare(`select count(*) as n from ${where}`).get() as { n: number }).n)
  return { as, count, reported: collected.reported }
}

describe('finding content by its slug', () => {
  it('finds the one row with that address, and none with another', async () => {
    const { as } = open()
    expect(await as(author).bySlug('live')).toEqual(['a1'])
    expect(await as(author).bySlug('liv')).toEqual([])
  })

  it('does not find, for a visitor, what is not published', async () => {
    const { as } = open()
    expect(await as(author).bySlug('hidden')).toEqual(['a2'])
    expect(await as(visitor).bySlug('hidden')).toEqual([])
    expect(await as(visitor).bySlug('live')).toEqual(['a1'])
  })

  it('is declared, never implied: a type with no slug role has no such query', () => {
    const Plain = Entity.define('Plain', Schema.Struct({ id: Schema.String, title: Schema.String }))
    const Plains = Cms.content('plains', {
      entity: Plain,
      form: Form.make('PlainForm', Entity.input(Plain, Schema.Struct({ title: Schema.String }))),
      publish: Articles.publish as never,
      words: { one: 'Plain', many: 'Plains' },
    })
    expect(() => Cms.bySlug(Plains)).toThrow('has no slug role')
  })
})

describe('publishing to a slug that is taken', () => {
  it('is refused by name, on the slug’s key, and nothing is published', async () => {
    const { as, count } = open()
    await as(author).draft('e5', { title: 'New', slug: 'hidden' })
    const refused = await as(author).refused('CmsPublish', { entry: 'e5' })
    expect(refused.refusal).toEqual({
      _tag: 'Field',
      key: 'slug',
      reason: 'That address is taken: "hidden" is already used',
    })
    expect(count('articles')).toBe(2)
    expect(count(`cms_drafts where id = 'e5'`)).toBe(1)
  })

  it('is the same news when the check passed and the unique index refused', async () => {
    const { as, count } = open()
    await as(author).draft('e5', { title: 'Raced', slug: 'fresh' })
    const refused = await as(author).refused('CmsPublish', { entry: 'e5' })
    expect(refused.refusal).toMatchObject({ _tag: 'Field', key: 'slug' })
    // The transaction took the other writer's row with it: in a real race that
    // row is another connection's, and stays.
    expect(count('articles')).toBe(2)
    expect(count('cms_revisions')).toBe(0)
  })

  it('does not blame the slug for another unique index', async () => {
    const { as, reported } = open()
    await as(author).draft('e5', { title: 'Collides', slug: 'fresh' })
    // A defect, not a refusal: nothing is said about the slug, or of the statement.
    const failed = as(author).mutate('CmsPublish', { entry: 'e5' })
    await expect(failed).rejects.toMatchObject({
      message: 'Internal error',
      incident: expect.stringMatching(/^[0-9a-f]{16}$/),
    })
    await failed.catch(error =>
      expect(JSON.stringify(error)).not.toMatch(/That address is taken|refusal|Failed query/),
    )
    // The driver's words are the report's.
    expect(reported).toContainEqual(
      expect.objectContaining({
        _tag: 'ServerDefect',
        during: 'mutate CmsPublish',
        message: expect.stringContaining('Failed query'),
      }),
    )
  })

  it('lets a row keep its own slug', async () => {
    const { as } = open()
    await as(author).draft('e1', { title: 'Live', slug: 'live' })
    // The update handler here always dies: reaching it means the check let the slug by.
    await expect(as(author).mutate('CmsPublish', { entry: 'e1' })).rejects.toThrow()
    const refused = await as(author)
      .mutate('CmsPublish', { entry: 'e1' })
      .catch((error: unknown) => String(error))
    expect(refused).not.toContain('That address is taken')
  })
})

describe('a content row whose id differs from another’s by its letters alone', () => {
  // The column finds "A1" by "a1"; the index keeps them two rows.
  const twins = () =>
    open(
      'id text collate nocase not null',
      `create unique index articles_id on articles (id collate binary);
       insert into articles values ('A1', 'Twin', 'twin', '2026-01-01');`,
    )
  it('stays on show when the other is taken off it', async () => {
    const { as, count } = twins()
    await as(author).mutate('CmsUnpublish', { entry: 'e1' })
    expect(count("articles where published_at is not null and slug = 'twin'")).toBe(1)
    expect(count("articles where published_at is not null and slug = 'live'")).toBe(0)
  })
  it('holds its address against the other', async () => {
    const { as } = twins()
    await as(author).draft('e1', { title: 'Live', slug: 'twin' })
    expect(await as(author).refused('CmsPublish', { entry: 'e1' })).toMatchObject({
      refusal: { _tag: 'Field', key: 'slug' },
    })
  })
})
