// @vitest-environment node
/**
 * A query's body reads a link as its reader does: a `one` relation pointing at
 * a row the target's `visible` hides is null to every operator, wherever the
 * body reads it, so no question asked of the link tells that the row is there.
 * On SQLite and Postgres, beside a world where the link points nowhere.
 * `pnpm mutate packages/remote-drizzle/test/hiddenLink.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { boolean as pgBoolean, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, type Layer } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Order,
  Query as Body,
  Relation,
  type Predicate,
} from 'foldkit-entity'
import { Query, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileWhere } from '../src/compile.js'
import {
  bind,
  databaseLayer,
  query,
  queryPlans,
  source,
  type DrizzleDatabase,
} from '../src/index.js'

postgres()

const id = Schema.String
const Bare = {
  Team: Entity.define('Team', Schema.Struct({ id })),
  Note: Entity.define('Note', Schema.Struct({ id })),
  Badge: Entity.define('Badge', Schema.Struct({ id })),
}
const { Team, Note, Badge } = Entity.relate(Bare, {
  Team: {},
  Note: {
    team: Relation.one(Bare.Team, { optional: true }),
    // A link to a row of the same table.
    about: Relation.one(Bare.Note, { optional: true }),
  },
  Badge: {
    note: Relation.one(Bare.Note),
    team: Relation.one(Bare.Team, { optional: true }),
  },
})

const { team, about } = Note.relations
const bodies: Readonly<Record<string, Predicate>> = {
  isNull: Expr.isNull(team),
  isNotNull: Expr.isNotNull(team),
  eq: Expr.eq(team, 'secret'),
  notEq: Expr.not(Expr.eq(team, 'secret')),
  in: Expr.in(team, ['secret', 'open']),
  and: Expr.and(Expr.eq(team, 'secret'), Expr.isNotNull(Note.fields.id)),
  or: Expr.or(Expr.eq(team, 'secret'), Expr.eq(Note.fields.id, 'n3')),
  viewer: Expr.eq(team, Expr.viewer(Team)),
  // An order of text is written for the column's own collation; the types take no link there.
  // @ts-expect-error a link is no ordered operand
  above: Expr.gt(team, 'p', { collation: Collation.binary }),
  // @ts-expect-error a link is no ordered operand
  notAbove: Expr.not(Expr.gt(team, 'z', { collation: Collation.asciiFold })),
  own: Expr.isNull(about),
  ownEq: Expr.eq(about, 'n0'),
  exists: Expr.exists(Badge.relations.note, Expr.isNotNull(Badge.relations.team)),
}

const byId = Order.asc(Note.fields.id)
const queries = Object.entries(bodies).map(([name, where]) =>
  Query.define(name, {}, () => Body.from(Note).pipe(Body.where(where), Body.orderBy(byId))),
)

const lite = {
  teams: sqliteTable('teams', {
    id: text('id').primaryKey(),
    hidden: integer('hidden', { mode: 'boolean' }).notNull(),
  }),
  notes: sqliteTable('notes', {
    id: text('id').primaryKey(),
    team: text('team'),
    about: text('about'),
    hidden: integer('hidden', { mode: 'boolean' }).notNull(),
  }),
  badges: sqliteTable('badges', {
    id: text('id').primaryKey(),
    note: text('note').notNull(),
    team: text('team'),
  }),
}
const pg = {
  teams: pgTable('teams', { id: pgText('id').primaryKey(), hidden: pgBoolean('hidden').notNull() }),
  notes: pgTable('notes', {
    id: pgText('id').primaryKey(),
    team: pgText('team'),
    about: pgText('about'),
    hidden: pgBoolean('hidden').notNull(),
  }),
  badges: pgTable('badges', {
    id: pgText('id').primaryKey(),
    note: pgText('note').notNull(),
    team: pgText('team'),
  }),
}
/** The admin sees every row; anyone else the rows not hidden. */
const bindOn = ({ teams, notes, badges }: typeof lite | typeof pg) =>
  bind(
    { Team, Note, Badge },
    {
      Team: {
        table: teams,
        visible: principal => (principal === 'admin' ? undefined : eq(teams.hidden, false)),
      },
      Note: {
        table: notes,
        relations: { team: { field: notes.team }, about: { field: notes.about } },
        visible: principal => (principal === 'admin' ? undefined : eq(notes.hidden, false)),
      },
      Badge: {
        table: badges,
        relations: { note: { field: badges.note }, team: { field: badges.team } },
      },
    },
  )

const SCHEMA = [
  'drop table if exists teams',
  'drop table if exists notes',
  'drop table if exists badges',
  'create table teams (id text primary key, hidden boolean not null)',
  'create table notes (id text primary key, team text, about text, hidden boolean not null)',
  'create table badges (id text primary key, note text not null, team text)',
  "insert into teams values ('secret', true), ('open', false)",
]
/** n1 points at what is hidden, or in the twin world nowhere; n2 at what is not; n3 nowhere. */
const world = (points: boolean) => {
  const [team, about] = points ? ["'secret'", "'n0'"] : ['null', 'null']
  return [
    `insert into notes values ('n0', null, null, true), ('n1', ${team}, ${about}, false),
      ('n2', 'open', 'n3', false), ('n3', null, null, false)`,
    `insert into badges values ('b1', 'n1', ${team}), ('b2', 'n2', 'open'), ('b3', 'n3', null)`,
  ]
}

interface Store {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly Db: ReturnType<typeof bindOn>
  readonly exec: (statement: string) => Promise<unknown>
}
let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
}, 60_000)
afterAll(() => pglite.close())
const stores: ReadonlyArray<readonly [string, () => Store]> = [
  [
    'SQLite',
    () => {
      const client = new DatabaseSync(':memory:')
      return {
        layer: databaseLayer(drizzle({ client })),
        Db: bindOn(lite),
        exec: async statement => client.exec(statement),
      }
    },
  ],
  [
    'Postgres',
    () => {
      const db = drizzlePg({ client: pglite })
      return {
        layer: databaseLayer(db),
        Db: bindOn(pg),
        exec: async statement => db.execute(sql.raw(statement)),
      }
    },
  ],
]

describe.each(stores)('a link to a hidden row, on %s', (_, open) => {
  const listed = async (name: string, principal: string, points: boolean) => {
    const { layer, Db, exec } = open()
    for (const statement of [...SCHEMA, ...world(points)]) await exec(statement)
    const server = RemoteServer.make<string, DrizzleDatabase>({
      entities: [source(Db.Team), source(Db.Note), source(Db.Badge)],
      queries: queries.map(each => query(each, { entity: Db.Note })),
      // A viewer who is the hidden row: they know its id, and are told no more.
      viewer: () => Option.some(Remote.ref(Team, 'secret')),
    })
    const page = await Effect.runPromise(
      RemoteServer.handlers(server, principal)
        .FoldkitRemoteQuery({ query: name, input: {}, window: {} })
        .pipe(Effect.provide(layer)),
    )
    return page.edges.map(edge => edge.id)
  }

  const answers: ReadonlyArray<
    readonly [name: string, reader: ReadonlyArray<string>, admin: ReadonlyArray<string>]
  > = [
    ['isNull', ['n1', 'n3'], ['n0', 'n3']],
    ['isNotNull', ['n2'], ['n1', 'n2']],
    ['eq', [], ['n1']],
    ['notEq', ['n2'], ['n2']],
    ['in', ['n2'], ['n1', 'n2']],
    ['and', [], ['n1']],
    ['or', ['n3'], ['n1', 'n3']],
    ['viewer', [], ['n1']],
    ['above', [], ['n1']],
    ['notAbove', ['n2'], ['n1', 'n2']],
    ['own', ['n1', 'n3'], ['n0', 'n3']],
    ['ownEq', [], ['n1']],
    ['exists', ['n2'], ['n1', 'n2']],
  ]
  it.each(answers)('%s reads it as null', async (name, reader, admin) => {
    expect(await listed(name, 'reader', true)).toEqual(reader)
    // Nothing a reader is told differs from a link that points nowhere.
    expect(await listed(name, 'reader', false)).toEqual(reader)
    expect(await listed(name, 'admin', true)).toEqual(admin)
  })
})

it('an equality of a link is asked of its column too, which an index serves', async () => {
  const client = new DatabaseSync(':memory:')
  for (const statement of [...SCHEMA, 'create index notes_team on notes (team)'])
    client.exec(statement)
  const Db = bindOn(lite)
  const asked = queries.find(({ name }) => name === 'and')!
  const plans = await Effect.runPromise(
    queryPlans([
      { source: query(asked, { entity: Db.Note }), input: {}, principal: 'reader' },
    ]).pipe(Effect.provide(databaseLayer(drizzle({ client })))),
  )
  expect(JSON.stringify(plans)).toContain('notes_team')
})

it('a link into its own table reads as null however the table was declared', async () => {
  // The rows of `notes` again, as another Entity a note points at.
  const Twin = Entity.define('Twin', Schema.Struct({ id }))
  const Aside = Entity.define('Aside', Schema.Struct({ id }))
  const Domain = Entity.relate(
    { Aside, Twin },
    { Aside: { about: Relation.one(Twin, { optional: true }) } },
  )
  const again = sqliteTable('Notes', {
    id: text('id').primaryKey(),
    hidden: integer('hidden', { mode: 'boolean' }).notNull(),
  })
  const Db = bind(Domain, {
    Aside: { table: lite.notes, relations: { about: { field: lite.notes.about } } },
    Twin: { table: again, visible: () => eq(again.hidden, false) },
  })
  const client = new DatabaseSync(':memory:')
  for (const statement of [...SCHEMA, ...world(true)]) client.exec(statement)
  const Asked = Query.define('Asked', {}, () =>
    Body.from(Domain.Aside).pipe(
      Body.where(Expr.isNotNull(Domain.Aside.relations.about)),
      Body.orderBy(Order.asc(Domain.Aside.fields.id)),
    ),
  )
  const page = await Effect.runPromise(
    query(Asked, { entity: Db.Aside })
      .run({ input: {}, window: { first: 9 }, principal: null })
      .pipe(Effect.provide(databaseLayer(drizzle({ client })))),
  )
  // n1 points at the hidden n0, and n2 at n3.
  expect(page.edges.map(edge => edge.id)).toEqual(['n2'])
})

it('refuses a link whose table is not given, rather than read it as stored', () => {
  const asked = Body.from(Note).pipe(Body.where(Expr.isNull(team)))
  const target = {
    table: lite.notes,
    columns: { id: lite.notes.id },
    given: {},
    relations: { team: { kind: 'one', field: lite.notes.team } },
  } as const
  // A rule the server decides by reads what is stored.
  expect(compileWhere(asked, target, {}, 'Asked')).toHaveLength(1)
  expect(() =>
    compileWhere(asked, { ...target, linkVisible: () => Option.none() }, {}, 'Asked'),
  ).toThrow('query "Asked" reads the link "team" for a reader who may not see every row')
})
