// @vitest-environment node
/**
 * A JSON column holds nothing in two ways, SQL's null and the JSON text `null`,
 * and the reader of a row is given null for both. Every term that asks whether
 * such a field is null says what the reader is given: of the row itself, of a
 * row a link reaches, of a related row, and of the row a write would leave.
 * `pnpm mutate packages/remote-drizzle/test/nullAsSent.mutations.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Order,
  Query as Relational,
  Relation,
  Write,
} from 'foldkit-entity'
import { Mutation, Query } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, query, writer } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

const optional = { optional: true } as const
const Fields = {
  Doc: Entity.define(
    'Doc',
    Schema.Struct({ id: Schema.String, v: Schema.NullOr(Schema.Json), n: Schema.Int }),
  ),
  Note: Entity.define('Note', Schema.Struct({ id: Schema.String, v: Schema.NullOr(Schema.Json) })),
}
const Domain = Entity.relate(Fields, { Note: { doc: Relation.one(Fields.Doc, optional) } })
const { Note } = Domain
/** A row that says something counts up from nothing; one that says nothing may count below it. */
const counted = Entity.invariant<typeof Domain.Doc>(
  'counted',
  ({ after }) => Expr.or(Expr.isNull(after.v), Expr.gte(after.n, 0)),
  { message: 'Say nothing first', path: ['n'] },
)
const Doc = Domain.Doc.pipe(counted)

/** What each row's column is given as text, or no value at all; those that hold nothing first. */
const held = {
  none: null,
  null: 'null',
  spaced: ' null\n',
  text: '"null"',
  empty: '""',
  zero: '0',
  no: 'false',
  list: '[null]',
  struct: '{"a":null}',
}
const nothing = ['none', 'null', 'spaced']
const something = Object.keys(held).filter(id => !nothing.includes(id))
const quoted = (value: string | null) => (value === null ? 'null' : `'${value}'`)

const declaredJson = pg.customType<{ data: unknown }>({ dataType: () => 'jsonb' })
const onPostgres = <C extends pg.PgColumnBuilder>(make: () => C) => {
  const docs = pg.pgTable('docs', {
    id: pg.text('id').primaryKey(),
    v: make(),
    n: pg.integer('n').notNull(),
  })
  const notes = pg.pgTable('notes', {
    id: pg.text('id').primaryKey(),
    doc: pg.text('doc'),
    v: make(),
  })
  return bind(
    { Doc, Note },
    { Doc: { table: docs }, Note: { table: notes, relations: { doc: { field: notes.doc } } } },
  )
}
const onSqlite = <C extends lite.SQLiteColumnBuilder>(make: () => C) => {
  const docs = lite.sqliteTable('docs', {
    id: lite.text('id').primaryKey(),
    v: make(),
    n: lite.integer('n').notNull(),
  })
  const notes = lite.sqliteTable('notes', {
    id: lite.text('id').primaryKey(),
    doc: lite.text('doc'),
    v: make(),
  })
  return bind(
    { Doc, Note },
    { Doc: { table: docs }, Note: { table: notes, relations: { doc: { field: notes.doc } } } },
  )
}

const sqlite = new DatabaseSync(':memory:')
let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
}, 60_000)
afterAll(async () => {
  sqlite.close()
  await pglite.close()
})
const postgresBackend = {
  exec: async (statement: string) => void (await pglite.exec(statement)),
  texts: async (id: string) =>
    (await pglite.query<{ v: string | null }>(`select v::text as v from docs where id = '${id}'`))
      .rows[0]?.v,
  layer: () => databaseLayer(drizzlePg({ client: pglite })),
}
const sqliteBackend = {
  exec: async (statement: string) => sqlite.exec(statement),
  texts: async (id: string) =>
    sqlite.prepare('select cast(v as text) as v from docs where id = ?').get(id)?.['v'],
  layer: () => databaseLayer(drizzle({ client: sqlite })),
}
const cases = [
  {
    name: 'jsonb',
    type: 'jsonb',
    as: 'jsonb',
    ...postgresBackend,
    db: onPostgres(() => pg.jsonb('v')),
  },
  {
    name: 'json',
    type: 'json',
    as: 'json',
    ...postgresBackend,
    db: onPostgres(() => pg.json('v')),
  },
  {
    name: 'a type declared jsonb',
    type: 'jsonb',
    as: 'jsonb',
    ...postgresBackend,
    db: onPostgres(() => declaredJson('v')),
  },
  {
    name: 'SQLite text',
    type: 'text',
    as: 'text',
    ...sqliteBackend,
    db: onSqlite(() => lite.text('v', { mode: 'json' })),
  },
  {
    name: 'SQLite blob',
    type: 'blob',
    as: 'blob',
    ...sqliteBackend,
    db: onSqlite(() => lite.blob('v', { mode: 'json' })),
  },
]

const { doc } = Note.relations
const { v } = Doc.fields
const docRules = [
  ['is null', Expr.isNull(v), nothing],
  ['is not null', Expr.isNotNull(v), something],
  ['is not, that it is null', Expr.not(Expr.isNull(v)), something],
  ['has a note that is null', Expr.exists(doc, Expr.isNull(Note.fields.v)), nothing],
  ['has a note that is not null', Expr.exists(doc, Expr.isNotNull(Note.fields.v)), something],
] as const
const noteRules = [
  ['its note is null', Expr.path(doc, Expr.exists(doc, Expr.isNull(Note.fields.v))), nothing],
  ['reached and null', Expr.isNull(Expr.path(doc, v)), [...nothing, 'unlinked']],
  ['reached and not null', Expr.isNotNull(Expr.path(doc, v)), something],
] as const

const Set = Mutation.write(
  'Set',
  Write.update(
    Entity.input(Doc, Schema.Struct({ id: Schema.String, v: Schema.NullOr(Schema.Json) })),
    {
      id: 'id',
    },
  ),
)
const Count = Mutation.write(
  'Count',
  Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, n: Schema.Int })), {
    id: 'id',
  }),
)
const Make = Mutation.write('Make', Write.insert(Entity.input(Doc, Doc.schema), { id: 'id' }))

describe.each(cases)('$name', ({ type, as, exec, texts, layer, db }) => {
  beforeAll(async () => {
    await exec('drop table if exists notes')
    await exec('drop table if exists docs')
    await exec(`create table docs (id text primary key, v ${type}, n integer not null)`)
    await exec(`create table notes (id text primary key, doc text, v ${type})`)
    for (const [id, value] of Object.entries(held)) {
      const stored = `cast(${quoted(value)} as ${as})`
      await exec(`insert into docs values ('${id}', ${stored}, 1)`)
      await exec(`insert into notes values ('${id}', '${id}', ${stored})`)
    }
    await exec(`insert into notes values ('unlinked', null, null)`)
  })
  const id = { collation: Collation.binary }

  it.each(docRules)('its row %s', async (_, rule, expected) => {
    const body = Relational.from(Doc).pipe(
      Relational.where(rule),
      Relational.orderBy(Order.asc(Doc.fields.id, id)),
    )
    const listed = query(
      { ...Query.make('Docs', { Input: {}, Result: Query.connection(Doc) }), body },
      { entity: db.Doc },
    ).run({ input: {}, window: { first: 50 }, principal: null })
    const page = await Effect.runPromise(listed.pipe(Effect.provide(layer())))
    expect(page.edges.map(edge => edge.id)).toEqual([...expected].sort())
  })

  it.each(noteRules)('the row a link reaches: %s', async (_, rule, expected) => {
    const body = Relational.from(Note).pipe(
      Relational.where(rule),
      Relational.orderBy(Order.asc(Note.fields.id, id)),
    )
    const listed = query(
      { ...Query.make('Notes', { Input: {}, Result: Query.connection(Note) }), body },
      { entity: db.Note },
    ).run({ input: {}, window: { first: 50 }, principal: null })
    const page = await Effect.runPromise(listed.pipe(Effect.provide(layer())))
    expect(page.edges.map(edge => edge.id)).toEqual([...expected].sort())
  })

  const handlers = RemoteServer.handlers(
    RemoteServer.make({
      entities: [],
      mutations: [Set, Count, Make].map(mutation => RemoteServer.write(mutation, writer(db.Doc))),
    }),
    undefined,
  )
  let requests = 0
  const send = async (mutation: string, input: unknown) => {
    const answer = await Effect.runPromise(
      handlers
        .FoldkitRemoteMutate({ requestId: `r${++requests}`, mutation, input })
        .pipe(Effect.result, Effect.provide(layer())),
    )
    return answer._tag
  }

  it.each(Object.keys(held))('a write is judged by the row it would leave: %s', async held => {
    const allowed = nothing.includes(held) ? 'Success' : 'Failure'
    expect(await send('Count', { id: held, n: -1 })).toBe(allowed)
  })

  it('a value written is judged as it is stored, null among them', async () => {
    expect(await send('Make', { id: 'made', v: null, n: -1 })).toBe('Success')
    expect(await texts('made')).toBeNull()
    expect(await send('Set', { id: 'made', v: 0 })).toBe('Failure')
    expect(await send('Set', { id: 'made', v: null })).toBe('Success')
    expect(await texts('made')).toBeNull()
    await exec("delete from docs where id = 'made'")
  })
})

/** A null test of a column is `nullAsSent`'s; these ask it, or ask of something else. */
const elsewhere = [
  // A value a client gives back, of a column its own equality tells: never a JSON one.
  'compile.ts: if (value === null) return sql`${column} is null`',
  // Where a page goes on: `readOf` is a JSON column as `nullAsSent` reads it.
  'cursor.ts: if (value === null) return isNull(readOf(term))',
  'cursor.ts: if (value === null) return forward === last ? sql`false` : isNotNull(readOf(term))',
  'cursor.ts: return forward === last && mayBeNull(term) ? or(beyond, isNull(readOf(term)))! : beyond',
  // A computed value, of a field that may not be null.
  'index.ts: holds.push(sql`${left} is not null`)',
  // The text a column stores, which JSON's null has.
  'keyForm.ts: was === null ? sql`${storedText(column)} is null` : sql`${storedText(column)} = ${was}`',
  // A comparison's truth.
  'pointsAt.ts: isPostgresColumn(link) ? sql`(case when ${held} then 1 end) is not null` : held',
  "render.ts: if (asks === 'isNull') return sql`(${nullAsSent(column, read)} is null)`",
]
it('no module writes a null test of a column beside the one', () => {
  const src = new URL('../src/', import.meta.url)
  const written = readdirSync(src)
    .filter(name => name.endsWith('.ts'))
    .flatMap(name =>
      readFileSync(new URL(name, src), 'utf8')
        .split('\n')
        .filter(line => /\bsql`[^`]* is (?:not )?null\b|\bisN(?:otN)?ull\(/i.test(line))
        .filter(line => !/^\s*(?:\*|\/[/*])/.test(line))
        .map(line => `${name}: ${line.trim()}`),
    )
  expect(written.sort()).toEqual([...elsewhere].sort())
})
