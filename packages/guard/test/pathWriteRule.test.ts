// @vitest-environment node
/**
 * Write rules over paths, judged in the write's statement
 * (operations-phase7-DESIGN §12): a row's Update and Delete rule may read
 * another row, and the drizzle writer holds the row to it in the UPDATE or
 * DELETE that writes it, so the rule reads that other row as the statement
 * runs. An Update rule is judged again over the rows the write left, and one
 * that fails then is undone; `may` leaves such an interaction unanswered. On SQLite and Postgres.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { Condition } from '../src/condition.js'

postgres()
import { GuardServer } from '../src/server.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

const Fields = {
  Team: Entity.define('Team', Schema.Struct({ id: Schema.String, orgId: Schema.String })),
  Member: Entity.define('Member', Schema.Struct({ id: Schema.String })),
  Note: Entity.define(
    'Note',
    Schema.Struct({ id: Schema.String, orgId: Schema.String, title: Schema.String }),
  ),
}
const Related = Entity.relate(Fields, {
  Member: { team: Relation.one(Fields.Team, { optional: true }) },
  Note: { author: Relation.one(Fields.Member) },
})
const orgOfViewer = Expr.path(
  Expr.viewer(Related.Member),
  Expr.path(Related.Member.relations.team, Related.Team.fields.orgId),
)
const G = Guards.declare(
  'Notes',
  Schema.Struct({ id: Schema.String }),
  guard => ({
    isAuthor: guard.row(Related.Note, () =>
      Expr.eq(Related.Note.relations.author, Expr.viewer(Related.Member)),
    ),
    inOrg: guard.row(Related.Note, () => Expr.eq(Related.Note.fields.orgId, orgOfViewer)),
  }),
  { key: user => user.id, unguarded: 'allow', viewer: Related.Member },
)
// Its author reads it; only someone in its organisation, as their team says now, changes it.
const Note = Related.Note.pipe(
  Guards.attach(G, {
    row: {
      Read: [G.isAuthor, G.inOrg],
      Update: Guards.on([G.inOrg], Guards.explain('Only its organisation may change it.')),
      Delete: [G.inOrg],
    },
  }),
  Guards.may,
)
const Policy = GuardPolicy.implement(G, {})

const Retitle = Mutation.write(
  'Retitle',
  Write.update(Entity.input(Note, Schema.Struct({ id: Schema.String, title: Schema.String })), {
    id: 'id',
  }),
)
const Move = Mutation.write(
  'Move',
  Write.update(Entity.input(Note, Schema.Struct({ id: Schema.String, orgId: Schema.String })), {
    id: 'id',
  }),
)
const Drop = Mutation.write(
  'Drop',
  Write.delete(Entity.input(Note, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)

const create = [
  'create table teams (id text primary key, org_id text not null)',
  'create table members (id text primary key, team_id text)',
  'create table notes (id text primary key, org_id text not null, title text not null, author_id text not null)',
  "insert into teams values ('t1', 'acme'), ('t2', 'globex')",
  "insert into members values ('ada', 't1'), ('bo', null)",
  "insert into notes values ('n1', 'acme', 'Plans', 'ada'), ('n2', 'globex', 'Notes', 'bo'), ('n3', 'globex', 'Theirs', 'ada')",
]

const sqliteTables = (() => {
  const teams = sqliteTable('teams', {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
  })
  const members = sqliteTable('members', { id: text('id').primaryKey(), teamId: text('team_id') })
  const notes = sqliteTable('notes', {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    title: text('title').notNull(),
    authorId: text('author_id').notNull(),
  })
  return bind(
    { Team: Related.Team, Member: Related.Member, Note },
    {
      Team: { table: teams },
      Member: { table: members, relations: { team: { field: members.teamId } } },
      Note: {
        table: notes,
        visible: GuardDrizzle.visible(Policy, [Note]).Note,
        relations: { author: { field: notes.authorId } },
        derived: { may: { supplied: true } },
      },
    },
  )
})()

const pgTables = (() => {
  const teams = pgTable('teams', {
    id: pgText('id').primaryKey(),
    orgId: pgText('org_id').notNull(),
  })
  const members = pgTable('members', { id: pgText('id').primaryKey(), teamId: pgText('team_id') })
  const notes = pgTable('notes', {
    id: pgText('id').primaryKey(),
    orgId: pgText('org_id').notNull(),
    title: pgText('title').notNull(),
    authorId: pgText('author_id').notNull(),
  })
  return bind(
    { Team: Related.Team, Member: Related.Member, Note },
    {
      Team: { table: teams },
      Member: { table: members, relations: { team: { field: members.teamId } } },
      Note: {
        table: notes,
        visible: GuardDrizzle.visible(Policy, [Note]).Note,
        relations: { author: { field: notes.authorId } },
        derived: { may: { supplied: true } },
      },
    },
  )
})()

/** Postgres runs this test's statements serializable, as a guard reading another row needs. */
const serializable = "set default_transaction_isolation = 'serializable'"

const serverFor = (Db: typeof sqliteTables | typeof pgTables) => {
  const guarded = GuardServer.writer(
    Note,
    Policy,
    writer(Db.Note, Db === pgTables ? { isolation: 'serializable' } : {}),
  )
  return RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
    entities: [source(Db.Note, { filter: GuardServer.filter(Note, Policy) })],
    mutations: [
      RemoteServer.write(Retitle, guarded),
      RemoteServer.write(Move, guarded),
      RemoteServer.write(Drop, guarded),
    ],
    viewer: Policy.viewer,
  })
}

const as = (id: string) => Option.some({ id })

const dialects = [
  {
    name: 'SQLite',
    Db: sqliteTables,
    open: async () => {
      const client = new DatabaseSync(':memory:')
      for (const statement of create) client.exec(statement)
      return {
        layer: databaseLayer(drizzle({ client })),
        run: (statement: string) => void client.exec(statement),
        orgOf: async (id: string) =>
          client.prepare('select org_id from notes where id = ?').get(id)?.['org_id'],
        close: async () => client.close(),
      }
    },
  },
  {
    name: 'Postgres',
    Db: pgTables,
    open: async () => {
      const client = postgresOnDemand()
      const db = drizzlePg({ client })
      // What the writer is said to run at: a rule reading another row needs it there.
      await db.execute(sql.raw(serializable))
      for (const statement of create) await db.execute(sql.raw(statement))
      return {
        layer: databaseLayer(db),
        run: (statement: string) => db.execute(sql.raw(statement)).then(() => undefined),
        orgOf: async (id: string) =>
          (await client.query<{ org_id: string }>('select org_id from notes where id = $1', [id]))
            .rows[0]?.org_id,
        close: () => client.close(),
      }
    },
  },
]

describe.each(dialects)('a write rule over a path, on $name', ({ Db, open }) => {
  const server = serverFor(Db)
  let database: Awaited<ReturnType<typeof open>>
  beforeAll(async () => {
    database = await open()
  }, 60_000)
  afterAll(() => database.close())

  const mutate = (
    principal: Option.Option<{ readonly id: string }>,
    mutation: string,
    input: unknown,
  ) =>
    Effect.runPromise(
      Effect.result(
        RemoteServer.handlers(server, principal).FoldkitRemoteMutate({
          requestId: 'r',
          mutation,
          input,
        }),
      ).pipe(Effect.provide(database.layer as Layer.Layer<DrizzleDatabase>)),
    )
  const failure = (result: Result.Result<unknown, { readonly _tag: string }>) =>
    Result.match(result, { onSuccess: () => 'applied', onFailure: error => error })

  it('lets someone of the organisation change it, and refuses one who only reads it', async () => {
    expect(failure(await mutate(as('ada'), 'Retitle', { id: 'n1', title: 'Plans, kept' }))).toBe(
      'applied',
    )
    // bo wrote n2 and reads it, but is on no team.
    expect(failure(await mutate(as('bo'), 'Retitle', { id: 'n2', title: 'Mine' }))).toMatchObject({
      _tag: 'Forbidden',
      reason: 'Only its organisation may change it.',
    })
    expect(failure(await mutate(as('bo'), 'Drop', { id: 'n2' }))).toMatchObject({
      _tag: 'Forbidden',
    })
  })

  it('reads the other row as the statement runs: a change of team is in force at once', async () => {
    await database.run("update members set team_id = 't2' where id = 'ada'")
    expect(failure(await mutate(as('ada'), 'Retitle', { id: 'n1', title: 'Gone' }))).toMatchObject({
      _tag: 'Forbidden',
    })
    expect(failure(await mutate(as('ada'), 'Retitle', { id: 'n2', title: 'Now ours' }))).toBe(
      'applied',
    )
    await database.run("update members set team_id = 't1' where id = 'ada'")
  })

  it('refuses a write that changes what the rule reads of its own row', async () => {
    expect(failure(await mutate(as('ada'), 'Move', { id: 'n1', orgId: 'globex' }))).toMatchObject({
      _tag: 'Forbidden',
    })
  })

  it('refuses to bring in a row it does not take, though it would take what the write leaves', async () => {
    // ada wrote n3 and reads it, and it is another organisation's.
    expect(failure(await mutate(as('ada'), 'Move', { id: 'n3', orgId: 'acme' }))).toMatchObject({
      _tag: 'Forbidden',
      reason: 'Only its organisation may change it.',
    })
    expect(await database.orgOf('n3')).toBe('globex')
  })

  it('does not answer may for an interaction one row cannot decide', async () => {
    const read = await Effect.runPromise(
      RemoteServer.handlers(server, as('ada'))
        .FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: [{ entity: 'Note', id: 'n1', fields: ['may'] }],
        })
        .pipe(Effect.provide(database.layer as Layer.Layer<DrizzleDatabase>)),
    )
    expect(read.entities[0]?.values.may).toEqual(expect.objectContaining({ row: {} }))
  })

  it('deletes for someone of the organisation', async () => {
    expect(failure(await mutate(as('ada'), 'Drop', { id: 'n1' }))).toBe('applied')
  })
})

describe('a write rule over a path, over a writer that cannot judge it', () => {
  it('is refused when the guarded writer is made', () => {
    const { requires: _, ...blind } = writer(sqliteTables.Note)
    expect(() => GuardServer.writer(Note, Policy, blind)).toThrow(
      'inOrg reads another row, which only a writer judging rules where it writes, before and after, can hold it to',
    )
  })

  it('refuses RemoteServer.memoryWriter, which judges no rule in a statement', () => {
    const store = { rows: () => [], write: () => undefined, remove: () => undefined }
    expect(() => GuardServer.writer(Note, Policy, RemoteServer.memoryWriter(store, Note))).toThrow(
      'inOrg reads another row, which only a writer judging rules where it writes, before and after, can hold it to',
    )
  })
})

// A rule reaching through a relation to an exists reads that relation of its own
// row as surely as a path does: moving the row along it must be refused too.
describe('a write rule over a path ending in an exists', () => {
  const Base = {
    Team: Entity.define('Team', Schema.Struct({ id: Schema.String })),
    Member: Entity.define('Member', Schema.Struct({ id: Schema.String })),
    Seat: Entity.define('Seat', Schema.Struct({ id: Schema.String })),
    Doc: Entity.define('Doc', Schema.Struct({ id: Schema.String, title: Schema.String })),
  }
  const Linked = Entity.relate(Base, {
    Seat: { team: Relation.one(Base.Team), member: Relation.one(Base.Member) },
    Doc: { team: Relation.one(Base.Team) },
  })
  const D = Guards.declare(
    'Docs',
    Schema.Struct({ id: Schema.String }),
    guard => ({
      seated: guard.row(Linked.Doc, () =>
        Expr.path(
          Linked.Doc.relations.team,
          Expr.exists(
            Linked.Seat.relations.team,
            Expr.eq(Linked.Seat.relations.member, Expr.viewer(Linked.Member)),
          ),
        ),
      ),
    }),
    { key: user => user.id, unguarded: 'allow', viewer: Linked.Member },
  )
  const Doc = Linked.Doc.pipe(Guards.attach(D, { row: { Update: [D.seated] } }))
  const DocPolicy = GuardPolicy.implement(D, {})
  const Rehome = Mutation.write(
    'Rehome',
    Write.update(
      Entity.input(Doc, Schema.Struct({ id: Schema.String, teamId: Schema.String }), {
        teamId: Relation.input(Doc.relations.team),
      }),
      { id: 'id' },
    ),
  )
  const Rename = Mutation.write(
    'Rename',
    Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, title: Schema.String })), {
      id: 'id',
    }),
  )
  const teams = sqliteTable('teams', { id: text('id').primaryKey() })
  const members = sqliteTable('members', { id: text('id').primaryKey() })
  const seats = sqliteTable('seats', {
    id: text('id').primaryKey(),
    teamId: text('team_id').notNull(),
    memberId: text('member_id').notNull(),
  })
  const docs = sqliteTable('docs', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    teamId: text('team_id').notNull(),
  })
  const Db = bind(
    { Team: Linked.Team, Member: Linked.Member, Seat: Linked.Seat, Doc },
    {
      Team: { table: teams },
      Member: { table: members },
      Seat: {
        table: seats,
        relations: { team: { field: seats.teamId }, member: { field: seats.memberId } },
      },
      Doc: {
        table: docs,
        visible: GuardDrizzle.visible(DocPolicy, [Doc]).Doc,
        relations: { team: { field: docs.teamId } },
      },
    },
  )
  const guarded = GuardServer.writer(Doc, DocPolicy, writer(Db.Doc))
  const server = RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
    entities: [source(Db.Doc)],
    mutations: [RemoteServer.write(Rehome, guarded), RemoteServer.write(Rename, guarded)],
    viewer: DocPolicy.viewer,
  })
  const client = new DatabaseSync(':memory:')
  for (const statement of [
    'create table teams (id text primary key)',
    'create table members (id text primary key)',
    'create table seats (id text primary key, team_id text not null, member_id text not null)',
    'create table docs (id text primary key, title text not null, team_id text not null)',
    "insert into teams values ('red'), ('blue')",
    "insert into members values ('ada'), ('bo')",
    "insert into seats values ('s1', 'red', 'ada'), ('s2', 'blue', 'bo')",
    "insert into docs values ('d1', 'Plans', 'red'), ('d2', 'Theirs', 'blue')",
  ])
    client.exec(statement)
  afterAll(() => client.close())
  const mutate = (mutation: string, input: unknown) =>
    Effect.runPromise(
      Effect.result(
        RemoteServer.handlers(server, as('ada')).FoldkitRemoteMutate({
          requestId: 'r',
          mutation,
          input,
        }),
      ).pipe(Effect.provide(databaseLayer(drizzle({ client })))),
    )
  const outcome = (result: Result.Result<unknown, { readonly _tag: string }>) =>
    Result.match(result, { onSuccess: () => 'applied', onFailure: error => error._tag })

  it("lets a seated member change it, and refuses one of another team's", async () => {
    expect(outcome(await mutate('Rename', { id: 'd1', title: 'Plans, kept' }))).toBe('applied')
    expect(outcome(await mutate('Rename', { id: 'd2', title: 'Mine now' }))).toBe('Forbidden')
  })

  it("refuses moving another team's to a team the writer has a seat on", async () => {
    expect(outcome(await mutate('Rehome', { id: 'd2', teamId: 'red' }))).toBe('Forbidden')
    expect(client.prepare("select team_id from docs where id = 'd2'").get()).toEqual({
      team_id: 'blue',
    })
  })

  it('refuses moving it to a team the writer has no seat on', async () => {
    expect(outcome(await mutate('Rehome', { id: 'd1', teamId: 'blue' }))).toBe('Forbidden')
    expect(client.prepare("select team_id from docs where id = 'd1'").get()).toEqual({
      team_id: 'red',
    })
  })
})

// A path from the viewer leaves the viewer's own row by its first relation. When
// the row written is the viewer's, a write moving that relation changes what the
// rule reads, and the statement, judging the stored row, would not see it.
describe.each(['SQLite', 'Postgres'])('a write rule over a path from the viewer, on %s', name => {
  const Base = {
    Team: Entity.define('Team', Schema.Struct({ id: Schema.String, orgId: Schema.String })),
    Member: Entity.define(
      'Member',
      Schema.Struct({ id: Schema.String, name: Schema.String, role: Schema.String }),
    ),
  }
  const Linked = Entity.relate(Base, {
    Member: { team: Relation.one(Base.Team, { optional: true }) },
  })
  const M = Guards.declare(
    'Members',
    Schema.Struct({ id: Schema.String }),
    guard => ({
      leadInAcme: guard.row(Linked.Member, () =>
        Expr.and(
          Expr.eq(
            Expr.path(
              Expr.viewer(Linked.Member),
              Expr.path(Linked.Member.relations.team, Linked.Team.fields.orgId),
            ),
            'acme',
          ),
          Expr.eq(Expr.path(Expr.viewer(Linked.Member), Linked.Member.fields.role), 'lead'),
        ),
      ),
    }),
    { key: user => user.id, unguarded: 'allow', viewer: Linked.Member },
  )
  // Only a lead whose team is in acme changes a member, themselves included.
  const Member = Linked.Member.pipe(Guards.attach(M, { row: { Update: [M.leadInAcme] } }))
  const MemberPolicy = GuardPolicy.implement(M, {})
  const Transfer = Mutation.write(
    'Transfer',
    Write.update(
      Entity.input(Member, Schema.Struct({ id: Schema.String, teamId: Schema.String }), {
        teamId: Relation.input(Member.relations.team),
      }),
      { id: 'id' },
    ),
  )
  const Rename = Mutation.write(
    'Rename',
    Write.update(Entity.input(Member, Schema.Struct({ id: Schema.String, name: Schema.String })), {
      id: 'id',
    }),
  )
  const SetRole = Mutation.write(
    'SetRole',
    Write.update(Entity.input(Member, Schema.Struct({ id: Schema.String, role: Schema.String })), {
      id: 'id',
    }),
  )
  const Db =
    name === 'SQLite'
      ? (() => {
          const teams = sqliteTable('teams', {
            id: text('id').primaryKey(),
            orgId: text('org_id').notNull(),
          })
          const members = sqliteTable('members', {
            id: text('id').primaryKey(),
            name: text('name').notNull(),
            role: text('role').notNull(),
            teamId: text('team_id'),
          })
          return bind(
            { Team: Linked.Team, Member },
            {
              Team: { table: teams },
              Member: {
                table: members,
                visible: GuardDrizzle.visible(MemberPolicy, [Member]).Member,
                relations: { team: { field: members.teamId } },
              },
            },
          )
        })()
      : (() => {
          const teams = pgTable('teams', {
            id: pgText('id').primaryKey(),
            orgId: pgText('org_id').notNull(),
          })
          const members = pgTable('members', {
            id: pgText('id').primaryKey(),
            name: pgText('name').notNull(),
            role: pgText('role').notNull(),
            teamId: pgText('team_id'),
          })
          return bind(
            { Team: Linked.Team, Member },
            {
              Team: { table: teams },
              Member: {
                table: members,
                visible: GuardDrizzle.visible(MemberPolicy, [Member]).Member,
                relations: { team: { field: members.teamId } },
              },
            },
          )
        })()
  const guarded = GuardServer.writer(
    Member,
    MemberPolicy,
    writer(Db.Member, name === 'Postgres' ? { isolation: 'serializable' } : {}),
  )
  const server = RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
    entities: [source(Db.Member)],
    mutations: [
      RemoteServer.write(Transfer, guarded),
      RemoteServer.write(Rename, guarded),
      RemoteServer.write(SetRole, guarded),
    ],
    viewer: MemberPolicy.viewer,
  })
  const statements = [
    'create table teams (id text primary key, org_id text not null)',
    'create table members (id text primary key, name text not null, role text not null, team_id text)',
    "insert into teams values ('t1', 'acme'), ('t2', 'globex')",
    "insert into members values ('ada', 'Ada', 'lead', 't1'), ('bo', 'Bo', 'member', 't1')",
  ]
  let database: {
    readonly layer: Layer.Layer<DrizzleDatabase>
    readonly stored: (id: string) => Promise<unknown>
    readonly close: () => Promise<void>
  }
  beforeAll(async () => {
    if (name === 'SQLite') {
      const client = new DatabaseSync(':memory:')
      for (const statement of statements) client.exec(statement)
      database = {
        layer: databaseLayer(drizzle({ client })),
        stored: async id => ({
          ...client.prepare('select role, team_id from members where id = ?').get(id),
        }),
        close: async () => client.close(),
      }
    } else {
      const client = new PGlite()
      const db = drizzlePg({ client })
      await db.execute(sql.raw(serializable))
      for (const statement of statements) await db.execute(sql.raw(statement))
      database = {
        layer: databaseLayer(db),
        stored: async id =>
          (await client.query('select role, team_id from members where id = $1', [id])).rows[0],
        close: () => client.close(),
      }
    }
  }, 60_000)
  afterAll(() => database.close())
  const mutate = (viewer: string, mutation: string, input: unknown) =>
    Effect.runPromise(
      Effect.result(
        RemoteServer.handlers(server, as(viewer)).FoldkitRemoteMutate({
          requestId: 'r',
          mutation,
          input,
        }),
      ).pipe(Effect.provide(database.layer)),
    )
  const outcome = (result: Result.Result<unknown, { readonly _tag: string }>) =>
    Result.match(result, { onSuccess: () => 'applied', onFailure: error => error._tag })

  it('lets a lead change themselves where the change keeps what the rule reads', async () => {
    expect(outcome(await mutate('ada', 'Rename', { id: 'ada', name: 'Ada L.' }))).toBe('applied')
    expect(outcome(await mutate('ada', 'SetRole', { id: 'ada', role: 'lead' }))).toBe('applied')
    expect(outcome(await mutate('ada', 'Transfer', { id: 'ada', teamId: 't1' }))).toBe('applied')
  })

  it('refuses a lead moving the link their rule leaves their own row by', async () => {
    expect(outcome(await mutate('ada', 'Transfer', { id: 'ada', teamId: 't2' }))).toBe('Forbidden')
    expect(await database.stored('ada')).toEqual({ role: 'lead', team_id: 't1' })
  })

  it('refuses a lead changing the field of their own row their rule reads', async () => {
    expect(outcome(await mutate('ada', 'SetRole', { id: 'ada', role: 'member' }))).toBe('Forbidden')
    expect(await database.stored('ada')).toEqual({ role: 'lead', team_id: 't1' })
  })

  it('lets them change another member, whose row the rule does not read', async () => {
    expect(outcome(await mutate('ada', 'Transfer', { id: 'bo', teamId: 't2' }))).toBe('applied')
    expect(outcome(await mutate('ada', 'SetRole', { id: 'bo', role: 'lead' }))).toBe('applied')
    expect(await database.stored('bo')).toEqual({ role: 'lead', team_id: 't2' })
  })
})
