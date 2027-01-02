// @vitest-environment node
/**
 * A link whose target is deleted while the write that sets it runs (#981). The
 * statement finds the target there, the foreign key looks again as the
 * statement ends and finds it gone, and nothing is written. On Postgres that is
 * answered as a link to any row that is gone is: `Invalid`, with the relation's
 * key as the path. Postgres names the constraint that failed, and its columns
 * say which relation it holds, whatever it is called; one that holds no
 * declared relation is a failure of the server.
 *
 * With one connection a trigger deletes the target within the statement. With
 * two (where `FOLDKIT_LOCALE_PG` names a server, as CI does) another transaction
 * does: it has deleted the target and not committed, so the foreign key waits
 * for it. SQLite and D1 run no statement beside another, so only a trigger can
 * do this there, and they say that a foreign key failed and never which: that
 * stays a failure of the server.
 *
 * `pnpm mutate packages/remote-drizzle/test/linkGone.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { bigint, foreignKey, pgTable, primaryKey, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { integer, primaryKey as primaryKeyLite, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { Entity, Expr, Query as Body, Relation, Write } from 'foldkit-entity'
import { Diagnostics, Mutation } from 'foldkit-remote'
import { RemoteServer, RowRequirement } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer, type DrizzleDatabase } from '../src/index.js'
import { failedForeignKey } from '../src/linkGone.js'
import { postgres } from '../src/pg.js'

postgres()

const id = Schema.String
const Fields = {
  Topic: Entity.define('Topic', Schema.Struct({ id })),
  // `shelf` is a field, and no relation: that its column has a foreign key is not declared.
  Note: Entity.define('Note', Schema.Struct({ id, shelf: Schema.String })),
}
const { Topic, Note } = Entity.relate(Fields, {
  Note: { topic: Relation.one(Fields.Topic, { onDelete: 'restrict' }) },
})
const topic = { topic: Relation.input(Note.relations.topic) }
const Add = Mutation.write(
  'Add',
  Write.insert(Entity.input(Note, Schema.Struct({ id, shelf: id, topic: id }), topic), {
    id: 'id',
  }),
)
const Move = Mutation.write(
  'Move',
  Write.update(Entity.input(Note, Schema.Struct({ id, topic: id }), topic), { id: 'id' }),
)

const pgTopics = pgTable('gone_topics', { id: pgText('id').primaryKey() })
// The foreign key holds the link, so the writer runs at the server's own level, read committed.
const pgNotes = pgTable(
  'gone_notes',
  {
    id: pgText('id').primaryKey(),
    shelf: pgText('shelf_id').notNull(),
    topicId: pgText('topic_id').notNull(),
  },
  table => [foreignKey({ columns: [table.topicId], foreignColumns: [pgTopics.id] })],
)
const pgLedger = pgTable(
  'gone_ledger',
  {
    scope: pgText('scope').notNull(),
    operation: pgText('operation').notNull(),
    target: pgText('target').notNull(),
    answer: pgText('answer').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
    request: pgText('request'),
  },
  table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
)
const topics = sqliteTable('gone_topics', { id: text('id').primaryKey() })
const notes = sqliteTable('gone_notes', {
  id: text('id').primaryKey(),
  shelf: text('shelf_id').notNull(),
  topicId: text('topic_id').notNull(),
})
const ledger = sqliteTable(
  'gone_ledger',
  {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: integer('at').notNull(),
    request: text('request'),
  },
  table => [primaryKeyLite({ columns: [table.scope, table.operation, table.target] })],
)

/** Each constraint has the name the other would be given, so a name says nothing of the relation. */
const tables = [
  'create table gone_topics (id text primary key)',
  'create table gone_shelves (id text primary key)',
  `create table gone_notes (id text primary key, shelf_id text not null, topic_id text not null,
    constraint gone_notes_topic_id_gone_topics_id_fkey foreign key (shelf_id) references gone_shelves (id),
    constraint gone_notes_shelf_id_gone_shelves_id_fkey foreign key (topic_id) references gone_topics (id))`,
  `create table gone_ledger (scope text not null, operation text not null, target text not null,
    answer text not null, at bigint not null, request text, primary key (scope, operation, target))`,
]
const rows = [
  'delete from gone_ledger',
  'delete from gone_notes',
  'delete from gone_topics',
  'delete from gone_shelves',
  "insert into gone_topics values ('t1'), ('t2')",
  "insert into gone_shelves values ('s1'), ('s2')",
  "insert into gone_notes values ('n1', 's1', 't1')",
]

type Of = 'gone_topics' | 'gone_shelves'
/** The column of a note that points at a row of `of`. */
const columnTo = { gone_topics: 'topic_id', gone_shelves: 'shelf_id' } as const
const dbOver = (dialect: 'postgres' | 'sqlite') =>
  dialect === 'postgres'
    ? bind(
        { Topic, Note },
        {
          Topic: { table: pgTopics },
          Note: { table: pgNotes, relations: { topic: { field: pgNotes.topicId } } },
        },
      )
    : bind(
        { Topic, Note },
        {
          Topic: { table: topics },
          Note: { table: notes, relations: { topic: { field: notes.topicId } } },
        },
      )
const servingOver = (
  dialect: 'postgres' | 'sqlite',
  ledgered: boolean,
  isolation: { readonly isolation?: 'serializable' } = {},
) => {
  const Db = dbOver(dialect)
  const options = {
    ...isolation,
    ...(ledgered
      ? {
          ledger: {
            table: dialect === 'postgres' ? pgLedger : ledger,
            scope: (principal: string) => principal,
          },
        }
      : {}),
  }
  const notesWriter = writer<string>(Db.Note, options)
  return RemoteServer.make<string, DrizzleDatabase>({
    entities: [],
    mutations: [RemoteServer.write(Add, notesWriter), RemoteServer.write(Move, notesWriter)],
  })
}
type Server = ReturnType<typeof servingOver>
type Layer = ReturnType<typeof databaseLayer>
let requests = 0
const send = (
  server: Server,
  layer: Layer,
  mutation: 'Add' | 'Move',
  input: Readonly<Record<string, string>>,
) =>
  Effect.runPromise(
    RemoteServer.handlers(server, 'ada')
      .FoldkitRemoteMutate({
        requestId: `r${++requests}`,
        mutation,
        input,
        operation: `o${requests}`,
      })
      .pipe(
        Effect.result,
        Effect.provide(layer),
        Effect.provideService(Diagnostics.Reporter, told.report),
      ),
  )
/** What was reported to operators since the last test began. */
const told = Diagnostics.collect()
beforeEach(() => void (told.reported as Array<unknown>).splice(0))
const said = (answer: Awaited<ReturnType<typeof send>>) =>
  Result.match(answer, {
    onSuccess: () => 'written',
    onFailure: error => ('refusal' in error ? error.refusal : error),
  })
const invalid = { _tag: 'Invalid', path: ['topic'] }
const incident = { message: expect.stringContaining('Internal error') }
const writes = [
  ['an insert', 'Add', { id: 'n2', shelf: 's2', topic: 't2' }],
  ['an update', 'Move', { id: 'n1', topic: 't2' }],
] as const
const asBefore = {
  notes: [{ id: 'n1', shelf_id: 's1', topic_id: 't1' }],
  recorded: 0,
}

interface Store {
  readonly exec: (statement: string) => Promise<unknown>
  readonly all: (statement: string) => Promise<ReadonlyArray<unknown>>
  readonly layer: Layer
  /** The statements that have `of`'s row deleted as a note that points at it is written. */
  readonly deleting: (of: Of) => ReadonlyArray<string>
}
const left = async ({ all }: Store) => ({
  notes: await all('select id, shelf_id, topic_id from gone_notes order by id'),
  recorded: (await all('select operation from gone_ledger')).length,
})

describe('Postgres, the target deleted within the statement', () => {
  let client: PGlite
  let store: Store
  beforeAll(async () => {
    client = await PGlite.create()
    for (const each of tables) await client.exec(each)
    store = {
      exec: statement => client.exec(statement),
      all: async statement => (await client.query(statement)).rows,
      layer: databaseLayer(drizzleLite({ client })),
      deleting: of => [
        `create or replace function going() returns trigger language plpgsql as
          $$ begin delete from ${of} where id = new.${columnTo[of]}; return new; end $$`,
        `create trigger going before insert or update on gone_notes
          for each row execute function going()`,
      ],
    }
  }, 60_000)
  beforeEach(async () => {
    await store.exec('drop trigger if exists going on gone_notes')
    for (const each of rows) await store.exec(each)
  })
  afterAll(() => client.close())

  describe.each([
    ['with no ledger', false],
    ['with a ledger', true],
  ])('%s', (_, ledgered) => {
    it.each(writes)('%s is refused as a link to no row', async (__, mutation, input) => {
      for (const each of store.deleting('gone_topics')) await store.exec(each)
      const answer = await send(servingOver('postgres', ledgered), store.layer, mutation, input)
      expect(await left(store)).toEqual(asBefore)
      expect(said(answer)).toMatchObject(invalid)
      // Nothing failed the server.
      expect(told.reported).toEqual([])
    })

    it('a foreign key of no declared relation is a failure of the server', async () => {
      for (const each of store.deleting('gone_shelves')) await store.exec(each)
      const server = servingOver('postgres', ledgered)
      const answer = await send(server, store.layer, 'Add', { id: 'n2', shelf: 's2', topic: 't2' })
      expect(said(answer)).toMatchObject(incident)
      // The writer's own report, beside the server's.
      expect(told.reported).toContainEqual(expect.objectContaining({ _tag: 'StatementFailed' }))
      expect(await left(store)).toEqual(asBefore)
    })
  })

  it('a transaction its handler opened is as it was, and takes what follows', async () => {
    for (const each of store.deleting('gone_topics')) await store.exec(each)
    const server = servingOver('postgres', false)
    await drizzleLite({ client }).transaction(async tx => {
      await tx.execute(sql`insert into gone_topics values ('t3')`)
      for (const [, mutation, input] of writes)
        expect(said(await send(server, databaseLayer(tx), mutation, input))).toMatchObject(invalid)
      await tx.execute(sql`insert into gone_topics values ('t4')`)
    })
    expect(await store.all('select id from gone_topics order by id')).toEqual(
      ['t1', 't2', 't3', 't4'].map(id => ({ id })),
    )
    expect(await left(store)).toEqual(asBefore)
  })

  it('a rule over the row left refuses it as it does any, which says no more', async () => {
    for (const each of store.deleting('gone_topics')) await store.exec(each)
    const always = Option.some({
      holds: RowRequirement.Body({
        query: Body.from(Note).pipe(Body.where(Expr.isNotNull(Note.fields.shelf))),
        input: {},
        context: { viewer: Option.none(), now: Option.none() },
      }),
      reason: Option.some('not yours'),
    })
    const answer = await Effect.runPromise(
      writer<undefined>(dbOver('postgres').Note)
        .update({
          entity: Note,
          id: 'n1',
          values: {},
          increments: {},
          assignments: {},
          links: { topic: Option.some({ entity: 'Topic', id: 't2' }) },
          expect: Option.none(),
          when: Option.none(),
          operation: Option.none(),
          request: '',
          principal: undefined,
          requires: { before: always, after: always },
        })
        .pipe(Effect.flip, Effect.provide(store.layer)),
    )
    expect(answer).toMatchObject({ _tag: 'Forbidden', reason: 'not yours' })
    expect(await left(store)).toEqual(asBefore)
  })

  it.each([
    [
      'of the same column, to another table',
      [
        'create table gone_others (id text primary key)',
        "insert into gone_others values ('t1'), ('t2')",
        `alter table gone_notes add constraint gone_other
          foreign key (topic_id) references gone_others (id)`,
        `create or replace function going() returns trigger language plpgsql as
          $$ begin delete from gone_others where id = new.topic_id; return new; end $$`,
      ],
      ['alter table gone_notes drop constraint gone_other', 'drop table gone_others'],
    ],
    [
      'of another table, on a column of the same name',
      [
        'create table gone_copies (topic_id text not null references gone_topics (id))',
        `create or replace function going() returns trigger language plpgsql as
          $$ begin insert into gone_copies values ('none'); return new; end $$`,
      ],
      ['drop table gone_copies'],
    ],
    [
      'of the column beside another',
      [
        "alter table gone_topics add column kind text not null default 's2'",
        'alter table gone_topics add constraint gone_pair unique (id, kind)',
        `alter table gone_notes add constraint gone_both
          foreign key (topic_id, shelf_id) references gone_topics (id, kind) not valid`,
        `create or replace function going() returns trigger language plpgsql as
          $$ begin update gone_topics set kind = 'other' where id = new.topic_id; return new; end $$`,
      ],
      [
        'alter table gone_notes drop constraint gone_both',
        'alter table gone_topics drop column kind',
      ],
    ],
  ])('a foreign key %s is a failure of the server', async (_, make, undo) => {
    for (const each of make) await store.exec(each)
    await store.exec(`create trigger going before insert on gone_notes
      for each row execute function going()`)
    const input = { id: 'n2', shelf: 's2', topic: 't2' }
    const answer = await send(servingOver('postgres', false), store.layer, 'Add', input)
    const after = await left(store)
    await store.exec('drop trigger going on gone_notes')
    for (const each of undo) await store.exec(each)
    expect(said(answer)).toMatchObject(incident)
    expect(after).toEqual(asBefore)
  })
})

describe('the foreign key a driver says failed', () => {
  const named = Option.some({ schema: 's', table: 't', name: 'c' })
  it.each([
    ['as pg says it', { code: '23503', schema: 's', table: 't', constraint: 'c' }, named],
    ['by a key that restricts', { code: '23001', schema: 's', table: 't', constraint: 'c' }, named],
    [
      'as postgres does',
      { code: '23503', schema_name: 's', table_name: 't', constraint_name: 'c' },
      named,
    ],
    [
      'of another failure',
      { code: '23505', schema: 's', table: 't', constraint: 'c' },
      Option.none(),
    ],
    ['with no name', { code: '23503', schema: 's', table: 't' }, Option.none()],
  ])('%s', (_, error, want) => {
    expect(failedForeignKey(error)).toEqual(want)
    expect(failedForeignKey(new Error('outer', { cause: error }))).toEqual(want)
  })
})

const pg = process.env['FOLDKIT_LOCALE_PG']
describe.skipIf(pg === undefined)('Postgres, another connection deleting the target', () => {
  const database = drizzlePg(pg ?? 'postgres://unnamed')
  const exec = (statement: string) => database.execute(sql.raw(statement))
  const store: Store = {
    exec,
    all: async statement => (await exec(statement)).rows,
    layer: databaseLayer(database),
    deleting: () => [],
  }
  const drop = 'drop table if exists gone_ledger, gone_notes, gone_topics, gone_shelves'
  beforeAll(async () => {
    for (const each of [drop, ...tables]) await exec(each)
  }, 60_000)
  beforeEach(async () => {
    for (const each of rows) await exec(each)
  })
  afterAll(async () => {
    await exec(drop)
    await database.$client.end()
  })
  /** Sends the write while another transaction has deleted `of`'s row, which commits once the write waits for it. */
  const met = async (
    of: Of,
    server: Server,
    mutation: 'Add' | 'Move',
    input: Readonly<Record<string, string>>,
  ) => {
    let answer: ReturnType<typeof send> | undefined
    await database.transaction(async tx => {
      const [{ pid }] = (await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`))
        .rows as [{ pid: number }]
      await tx.execute(
        sql.raw(`delete from ${of} where id = '${of === 'gone_topics' ? 't2' : 's2'}'`),
      )
      answer = send(server, store.layer, mutation, input)
      const waits = async () =>
        (
          await database.execute(
            sql`select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`,
          )
        ).rows.length > 0
      const until = Date.now() + 20_000
      while (!(await waits())) {
        if (Date.now() > until) throw new Error('the write never waited for the delete')
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    })
    return answer!
  }

  describe.each([
    ['with no ledger', false],
    ['with a ledger', true],
  ])('%s', (_, ledgered) => {
    it.each(writes)(
      '%s is refused as a link to no row',
      async (__, mutation, input) => {
        const answer = await met('gone_topics', servingOver('postgres', ledgered), mutation, input)
        expect(await left(store)).toEqual(asBefore)
        expect(said(answer)).toMatchObject(invalid)
      },
      60_000,
    )

    it('a foreign key of no declared relation is a failure of the server', async () => {
      const server = servingOver('postgres', ledgered)
      const input = { id: 'n2', shelf: 's2', topic: 't2' }
      expect(said(await met('gone_shelves', server, 'Add', input))).toMatchObject(incident)
      expect(await left(store)).toEqual(asBefore)
    }, 60_000)

    it.each(writes)(
      '%s of a serializable writer is run again, and finds it gone',
      async (__, mutation, input) => {
        const server = servingOver('postgres', ledgered, { isolation: 'serializable' })
        expect(said(await met('gone_topics', server, mutation, input))).toMatchObject(invalid)
        expect(await left(store)).toEqual(asBefore)
        expect(told.reported).toEqual([])
      },
      60_000,
    )
  })
})

const goingLite = (of: Of) =>
  ['insert', 'update'].map(
    event => `create trigger going_${event} before ${event} on gone_notes
      begin delete from ${of} where id = new.${columnTo[of]}; end`,
  )
describe('where a database does not say which foreign key failed', () => {
  let mf: Miniflare
  beforeAll(() => {
    mf = new Miniflare({
      modules: true,
      script: 'export default { fetch() { return new Response("ok") } }',
      d1Databases: ['DB'],
      host: '127.0.0.1',
      port: 0,
    })
  })
  afterAll(() => mf.dispose())
  const stores: ReadonlyArray<readonly [string, () => Promise<Store>]> = [
    [
      'SQLite',
      async () => {
        const client = new DatabaseSync(':memory:')
        return {
          exec: async statement => client.exec(statement),
          all: async statement => client.prepare(statement).all(),
          layer: databaseLayer(drizzleSqlite({ client })),
          deleting: goingLite,
        }
      },
    ],
    [
      'D1',
      async () => {
        const db = await mf.getD1Database('DB')
        return {
          exec: statement => db.prepare(statement).run(),
          all: async statement => (await db.prepare(statement).all()).results,
          layer: databaseLayer(drizzleD1(db)),
          deleting: goingLite,
        }
      },
    ],
  ]
  it.each(stores)(
    'on %s the write is a failure of the server, and leaves nothing',
    async (_, open) => {
      const store = await open()
      for (const each of [...tables, ...rows, ...store.deleting('gone_topics')])
        await store.exec(each)
      for (const ledgered of [false, true])
        for (const [title, mutation, input] of writes) {
          const answer = await send(servingOver('sqlite', ledgered), store.layer, mutation, input)
          expect(said(answer), title).toMatchObject(incident)
          expect(await left(store), title).toEqual(asBefore)
        }
    },
    60_000,
  )
})
