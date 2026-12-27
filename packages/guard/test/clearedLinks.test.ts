// @vitest-environment node
/**
 * A delete that clears two links of one row is held to that row's rules as the
 * update that clears both is: the rule of each field over the row the delete
 * leaves, with that one link still there.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgSchema, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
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
const lite = {
  people: sqliteTable('people', { id: text('id').primaryKey() }),
  docs: sqliteTable('docs', {
    id: text('id').primaryKey(),
    authorId: text('author_id'),
    editorId: text('editor_id'),
  }),
}
// A table in a schema is named by it wherever its columns are.
const files = pgSchema('files')
const pg = {
  people: files.table('people', { id: pgText('id').primaryKey() }),
  docs: files.table('docs', {
    id: pgText('id').primaryKey(),
    authorId: pgText('author_id'),
    editorId: pgText('editor_id'),
  }),
}

type Rule = 'edited' | 'linked' | 'authored'
/** An author's field may change while `rule` holds; its editor's is cleared by leave of `editorBy`. */
const domainOf = (rule: Rule, editorBy: 'child' | 'parent') => {
  const base = {
    Person: Entity.define('Person', Schema.Struct({ id: Schema.String })),
    Doc: Entity.define(
      'Doc',
      Schema.Struct({ id: Schema.String, authorId: Nullable, editorId: Nullable }),
    ),
  }
  const E = Entity.relate(base, {
    Doc: {
      author: Relation.one(base.Person, { optional: true, onDelete: 'setNull' }),
      editor: Relation.one(base.Person, {
        optional: true,
        onDelete: 'setNull',
        authorizedBy: editorBy,
      }),
    },
  })
  const G = Guards.declare(
    'Cleared',
    User,
    guard => ({
      edited: guard.row(E.Doc, () => Expr.isNotNull(E.Doc.fields.editorId)),
      linked: guard.row(E.Doc, () => Expr.isNotNull(E.Doc.relations.editor)),
      authored: guard.row(E.Doc, () => Expr.isNotNull(E.Doc.fields.authorId)),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const Policy = GuardPolicy.implement(G, {})
  const Person = E.Person.pipe(
    Guards.attach(G, { row: { Read: [Guards.anyone], Delete: [Guards.anyone] } }),
  )
  const Doc = E.Doc.pipe(
    Guards.attach(G, {
      row: { Read: [Guards.anyone], Update: [Guards.anyone] },
      members: { authorId: { Update: [G[rule]] } },
    }),
  )
  const visible = GuardDrizzle.visible(Policy, [Person, Doc])
  const bound = ({ people, docs }: typeof lite | typeof pg) =>
    bind(
      { Person, Doc },
      {
        Person: { table: people, visible: visible.Person },
        Doc: {
          table: docs,
          visible: visible.Doc,
          relations: { author: { field: docs.authorId }, editor: { field: docs.editorId } },
        },
      },
    )
  const Leave = Mutation.write(
    'Leave',
    Write.delete(Entity.input(Person, Schema.Struct({ id: Schema.String })), { id: 'id' }),
  )
  const Clear = Mutation.write(
    'Clear',
    Write.update(Entity.input(Doc, base.Doc.schema), { id: 'id' }),
  )
  return { Person, Doc, Policy, bound, Leave, Clear }
}
type Domain = ReturnType<typeof domainOf>

const served = (
  { Person, Doc, Policy, bound, Leave, Clear }: Domain,
  tables: typeof lite | typeof pg,
  writing: { readonly isolation?: 'serializable' },
) => {
  const Db = bound(tables)
  const people = GuardServer.writer(Person, Policy, writer<Who>(Db.Person, writing), {
    children: [Doc],
  })
  return RemoteServer.make<Who, DrizzleDatabase>({
    entities: [source<Who>(Db.Person), source<Who>(Db.Doc)],
    mutations: [
      RemoteServer.write(Leave, people),
      RemoteServer.write(Clear, GuardServer.writer(Doc, Policy, writer<Who>(Db.Doc, writing))),
    ],
  })
}

const tables = (schema: string) => `
  create table ${schema}people (id text primary key);
  create table ${schema}docs (id text primary key, author_id text, editor_id text);`
const rows = (schema: string) => `
  insert into ${schema}people values ('ann'), ('bob'), ('eve');
  insert into ${schema}docs values ('both', 'ann', 'ann'), ('mixed', 'bob', 'eve');`
const read = (schema: string) => `select id, author_id, editor_id from ${schema}docs order by id`

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(`create schema files; ${tables('files.')}`)
}, 60_000)
afterAll(() => pglite.close())

const ann = Option.some({ id: 'ann' })
const backends = [
  {
    name: 'SQLite',
    send: async (domain: Domain, mutation: string, input: unknown) => {
      const client = new DatabaseSync(':memory:')
      client.exec(tables('') + rows(''))
      const answer = await Effect.runPromise(
        RemoteServer.handlers(served(domain, lite, {}), ann)
          .FoldkitRemoteMutate({ requestId: 'r1', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      )
      return {
        answer,
        left: client
          .prepare(read(''))
          .all()
          .map(row => Object.values(row)),
      }
    },
  },
  {
    name: 'Postgres',
    send: async (domain: Domain, mutation: string, input: unknown) => {
      await pglite.exec(`delete from files.people; delete from files.docs; ${rows('files.')}`)
      const answer = await Effect.runPromise(
        RemoteServer.handlers(served(domain, pg, { isolation: 'serializable' }), ann)
          .FoldkitRemoteMutate({ requestId: 'r1', mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzlePg({ client: pglite })))),
      )
      const { rows: left } = await pglite.query<Record<string, unknown>>(read('files.'))
      return { answer, left: left.map(row => Object.values(row)) }
    },
  },
]
const held = [
  ['both', 'ann', 'ann'],
  ['mixed', 'bob', 'eve'],
]

describe.each(backends)('a delete that clears two links of a row, on $name', ({ send }) => {
  it.each([
    ['reads the other link', 'edited', 'child'],
    ['reads the other link, cleared by leave of its target', 'edited', 'parent'],
    ['reads the other link by its relation', 'linked', 'child'],
  ] as const)(
    'is refused as the update clearing both is, where a field’s rule %s',
    async (_, rule, by) => {
      const domain = domainOf(rule, by)
      const update = await send(domain, 'Clear', { id: 'both', authorId: null, editorId: null })
      expect(update.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
      const removal = await send(domain, 'Leave', { id: 'ann' })
      expect(removal.answer).toMatchObject({ failure: { _tag: 'Forbidden' } })
      expect(removal.left).toEqual(held)
    },
  )

  it('is not refused for the link the rule is of, which it is judged with', async () => {
    const domain = domainOf('authored', 'child')
    const { answer, left } = await send(domain, 'Leave', { id: 'ann' })
    expect(answer).toMatchObject({ _tag: 'Success' })
    expect(left).toEqual([['both', null, null], held[1]])
  })

  it('leaves a link to another row as it is when it judges', async () => {
    const domain = domainOf('edited', 'child')
    const { answer, left } = await send(domain, 'Leave', { id: 'bob' })
    expect(answer).toMatchObject({ _tag: 'Success' })
    expect(left).toEqual([held[0], ['mixed', null, 'eve']])
  })
})

describe('GuardServer.validate, of a writer that clears links', () => {
  it('names one that says less than the Source of the rows it clears', () => {
    const { Person, Doc, Policy, bound, Leave } = domainOf('edited', 'child')
    const Db = bound(lite)
    const validating = (sharedMembers: ReturnType<typeof writer>['sharedMembers']) => () =>
      GuardServer.validate(Policy, {
        entities: [Person, Doc],
        domain: Remote.define({ entities: [Person, Doc] }),
        server: RemoteServer.make<Who, DrizzleDatabase>({
          entities: [
            source<Who>(Db.Person, { filter: GuardServer.filter(Person, Policy) }),
            source<Who>(Db.Doc, { filter: GuardServer.filter(Doc, Policy) }),
          ],
          mutations: [
            RemoteServer.write(
              Leave,
              GuardServer.writer(
                Person,
                Policy,
                { ...writer<Who>(Db.Person), sharedMembers },
                { children: [Doc] },
              ),
            ),
          ],
        }),
      })
    expect(validating(writer<Who>(Db.Person).sharedMembers)).not.toThrow()
    expect(validating(entity => (entity === 'Doc' ? [['authorId', 'author']] : []))).toThrow(
      "write Leave's writer keeps author and authorId as one value of Doc, and Doc's Source author and authorId, editor and editorId",
    )
  })
})
