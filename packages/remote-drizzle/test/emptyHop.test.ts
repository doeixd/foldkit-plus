// @vitest-environment node
/**
 * An exists asked of the row a link reaches is unknown where the link is null
 * or its row is gone, whatever its filter: a rule "their org has no such doc"
 * must not pass a user who has no org. Compiled for SQLite and Postgres, and
 * held to what `Judge` says of the same rows.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Held,
  Judge,
  Order,
  Query as Relational,
  Relation,
} from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, query } from '../src/index.js'

postgres()

const Org = Entity.define('Org', Schema.Struct({ id: Schema.String }))
const optional = { optional: true } as const
const Domain = Entity.relate(
  {
    Org,
    User: Entity.define('User', Schema.Struct({ id: Schema.String })),
    Doc: Entity.define(
      'Doc',
      Schema.Struct({ id: Schema.String, m: Schema.NullOr(Schema.Int), n: Schema.Int }),
    ),
  },
  {
    User: { org: Relation.one(Org, optional) },
    Doc: { org: Relation.one(Org, optional) },
  },
)
const { User, Doc } = Domain

const orgs = [{ id: 'full' }, { id: 'bare' }]
const users = [
  { id: 'unlinked', org: null },
  { id: 'gone', org: 'lost' },
  { id: 'full', org: 'full' },
  { id: 'bare', org: 'bare' },
]
// The last two point where the first two users do, at no org: they are nobody's docs.
const docs = [
  { id: 'd1', org: 'full', m: 1, n: 1 },
  { id: 'd2', org: 'lost', m: 1, n: 1 },
  { id: 'd3', org: null, m: 1, n: 1 },
]

const create = [
  'create table hop_orgs (id text primary key)',
  'create table hop_users (id text primary key, org text)',
  'create table hop_docs (id text primary key, org text, m integer, n integer not null)',
  "insert into hop_orgs values ('full'), ('bare')",
  "insert into hop_users values ('unlinked', null), ('gone', 'lost'), ('full', 'full'), ('bare', 'bare')",
  "insert into hop_docs values ('d1', 'full', 1, 1), ('d2', 'lost', 1, 1), ('d3', null, 1, 1)",
]

const sqliteUsers = sqliteTable('hop_users', { id: text('id').primaryKey(), org: text('org') })
const sqliteDocs = sqliteTable('hop_docs', {
  id: text('id').primaryKey(),
  org: text('org'),
  m: integer('m'),
  n: integer('n').notNull(),
})
const sqliteBound = bind(Domain, {
  Org: { table: sqliteTable('hop_orgs', { id: text('id').primaryKey() }) },
  User: { table: sqliteUsers, relations: { org: { field: sqliteUsers.org } } },
  Doc: { table: sqliteDocs, relations: { org: { field: sqliteDocs.org } } },
})
const pgUsers = pgTable('hop_users', { id: pgText('id').primaryKey(), org: pgText('org') })
const pgDocs = pgTable('hop_docs', {
  id: pgText('id').primaryKey(),
  org: pgText('org'),
  m: pgInteger('m'),
  n: pgInteger('n').notNull(),
})
const pgBound = bind(Domain, {
  Org: { table: pgTable('hop_orgs', { id: pgText('id').primaryKey() }) },
  User: { table: pgUsers, relations: { org: { field: pgUsers.org } } },
  Doc: { table: pgDocs, relations: { org: { field: pgDocs.org } } },
})

const { m, n } = Doc.fields
const some = [
  ['any doc', Expr.exists(Doc.relations.org)],
  ['a filter', Expr.exists(Doc.relations.org, Expr.gte(m, 1))],
  // Arithmetic can be refused, and the lowering then asks each row whether it is.
  ['a filter that may be refused', Expr.exists(Doc.relations.org, Expr.gte(m, Expr.sub(m, n)))],
] as const
const rules = some.flatMap(([name, exists]) => {
  const has = Expr.path(User.relations.org, exists)
  return [
    [`${name}`, has, ['full']],
    [`not ${name}`, Expr.not(has), ['bare']],
    [`${name}, unknown`, Expr.isNull(has), ['gone', 'unlinked']],
  ] as const
})

const listed = (
  body: ReturnType<typeof bodyOf>,
  bound: typeof sqliteBound | typeof pgBound,
  layer: ReturnType<typeof databaseLayer>,
) =>
  Effect.runPromise(
    query(
      { ...Query.make('Hop', { Input: {}, Result: Query.connection(User) }), body },
      { entity: bound.User },
    )
      .run({ input: {}, window: { first: 50 }, principal: null })
      .pipe(
        Effect.map(page => page.edges.map(edge => edge.id)),
        Effect.provide(layer),
      ),
  )
const bodyOf = (rule: (typeof rules)[number][1]) =>
  Relational.from(User).pipe(
    Relational.where(rule),
    Relational.orderBy(Order.asc(User.fields.id, { collation: Collation.binary })),
  )

const sqlite = new DatabaseSync(':memory:')
let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  for (const statement of create) {
    sqlite.exec(statement)
    await pglite.exec(statement)
  }
}, 60_000)
afterAll(async () => {
  sqlite.close()
  await pglite.close()
})

describe('an exists asked of the row a link reaches', () => {
  it.each(rules)('%s, on SQLite', async (_, rule, expected) => {
    const layer = databaseLayer(drizzle({ client: sqlite }))
    expect(await listed(bodyOf(rule), sqliteBound, layer)).toEqual(expected)
  })

  it.each(rules)('%s, on Postgres', async (_, rule, expected) => {
    const layer = databaseLayer(drizzlePg({ client: pglite }))
    expect(await listed(bodyOf(rule), pgBound, layer)).toEqual(expected)
  })

  it.each(rules)('%s, by the reference interpreter', (_, rule, expected) => {
    const held = Held.rows([
      { entity: Org, rows: orgs },
      { entity: User, rows: users },
      { entity: Doc, rows: docs },
    ])
    const passing = held
      .rows(User)
      .filter(row => Judge.query(bodyOf(rule), {}, row, { rows: held })._tag === 'True')
      .map(row => Held.match(row.field('id'), { onHeld: id => id, onUnheld: () => '' }))
      .sort()
    expect(passing).toEqual(expected)
  })
})
