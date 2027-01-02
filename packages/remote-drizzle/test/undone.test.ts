// @vitest-environment node
/**
 * A write Postgres undid for another one beside it (#988), by a writer at the
 * database's own level, read committed: a deadlock ended (`40P01`), or a row
 * linked to the one a delete removes since the delete looked (`23503`, or
 * `23001` of a key that says `on delete restrict`). Nothing
 * of it is stored, so the writer runs it again whole, and it answers what is true
 * then. In a transaction its handler opened it runs once: a deadlock has undone
 * all of that one.
 *
 * With one connection a trigger undoes the write, which says how often it ran and
 * what the undone runs left. With two (where `FOLDKIT_LOCALE_PG` names a server,
 * as CI does) another transaction does, held open until the two surely meet.
 * `serializable.test.ts` has the same of a serializable writer.
 *
 * `pnpm mutate packages/remote-drizzle/test/undone.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import { type AnyPgColumn, bigint, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Effect, Result, Schema } from 'effect'
import { Entity, Relation, Write } from 'foldkit-entity'
import { Diagnostics, Mutation } from 'foldkit-remote'
import { RemoteServer, type DeleteOutcome } from 'foldkit-remote-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer } from '../src/index.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const id = Schema.String
const Fields = {
  Topic: Entity.define('Topic', Schema.Struct({ id })),
  Shelf: Entity.define('Shelf', Schema.Struct({ id })),
  Note: Entity.define('Note', Schema.Struct({ id, n: Schema.Int })),
  Reply: Entity.define('Reply', Schema.Struct({ id })),
}
const Domain = Entity.relate(Fields, {
  Topic: { parent: Relation.one(Fields.Topic, { optional: true, onDelete: 'restrict' }) },
  Note: {
    topic: Relation.one(Fields.Topic, { onDelete: 'restrict' }),
    shelf: Relation.one(Fields.Shelf, { onDelete: 'cascade' }),
  },
  Reply: { note: Relation.one(Fields.Note, { onDelete: 'cascade' }) },
})
const { Topic, Shelf, Note } = Domain
const topic = { topic: Relation.input(Note.relations.topic) }
const named = Schema.Struct({ id })
const Add = Mutation.write(
  'Add',
  Write.insert(
    Entity.input(Note, Schema.Struct({ id, n: Schema.Int, topic: id, shelf: id }), {
      ...topic,
      shelf: Relation.input(Note.relations.shelf),
    }),
    { id: 'id' },
  ),
)
const Move = Mutation.write(
  'Move',
  Write.update(Entity.input(Note, Schema.Struct({ id, topic: id }), topic), { id: 'id' }),
)
const Raise = Mutation.write(
  'Raise',
  Write.update(
    Entity.input(Note, Schema.Struct({ id, topic: id, by: Schema.Int }), {
      ...topic,
      by: Entity.unmapped,
    }),
    { id: 'id', increment: { n: 'by' } },
  ),
)
const DropTopic = Mutation.write(
  'DropTopic',
  Write.delete(Entity.input(Topic, named), { id: 'id' }),
)
const DropShelf = Mutation.write(
  'DropShelf',
  Write.delete(Entity.input(Shelf, named), { id: 'id' }),
)

const topics = pgTable('undone_topics', {
  id: text('id').primaryKey(),
  parentId: text('parent_id').references((): AnyPgColumn => topics.id, { onDelete: 'restrict' }),
})
const shelves = pgTable('undone_shelves', { id: text('id').primaryKey() })
const notes = pgTable('undone_notes', {
  id: text('id').primaryKey(),
  n: integer('n').notNull(),
  topicId: text('topic_id')
    .notNull()
    .references(() => topics.id),
  shelfId: text('shelf_id')
    .notNull()
    .references(() => shelves.id, { onDelete: 'cascade' }),
})
const replies = pgTable('undone_replies', {
  id: text('id').primaryKey(),
  noteId: text('note_id')
    .notNull()
    .references(() => notes.id, { onDelete: 'cascade' }),
})
const ledger = pgTable(
  'undone_ledger',
  {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: bigint('at', { mode: 'number' }).notNull(),
    request: text('request'),
  },
  table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
)
const Db = bind(Domain, {
  Topic: { table: topics, relations: { parent: { field: topics.parentId } } },
  Shelf: { table: shelves },
  Note: {
    table: notes,
    relations: { topic: { field: notes.topicId }, shelf: { field: notes.shelfId } },
  },
  Reply: { table: replies, relations: { note: { field: replies.noteId } } },
})
/** The key of a note's topic as `on delete restrict` declares it, whose failure Postgres 18 tells by a code of its own. */
const restricting = `alter table undone_notes drop constraint undone_notes_topic_id_fkey,
  add constraint undone_notes_topic_id_fkey foreign key (topic_id) references undone_topics (id)
    on delete restrict`
const drop = `drop table if exists undone_ledger, undone_marks, undone_replies, undone_notes,
  undone_topics, undone_shelves`
/** The keys refuse at once, so what a delete's own statements miss is seen. */
const tables = `
  create table undone_topics (id text primary key,
    parent_id text references undone_topics (id) on delete restrict);
  create table undone_shelves (id text primary key);
  create table undone_notes (id text primary key, n integer not null,
    topic_id text not null references undone_topics (id),
    shelf_id text not null references undone_shelves (id));
  create table undone_replies (id text primary key, note_id text not null references undone_notes (id));
  create table undone_marks (topic_id text not null references undone_topics (id));
  create table undone_ledger (scope text not null, operation text not null, target text not null,
    answer text not null, at bigint not null, request text, primary key (scope, operation, target));
  insert into undone_topics values ('t1'), ('t2'), ('t3');
  insert into undone_shelves values ('s1'), ('s2');
  insert into undone_notes values ('n1', 5, 't1', 's1');
  insert into undone_replies values ('r1', 'n1');`

const server = RemoteServer.handlers(
  RemoteServer.make({
    entities: [],
    mutations: [
      RemoteServer.write(Add, writer<string>(Db.Note)),
      RemoteServer.write(Move, writer<string>(Db.Note)),
      RemoteServer.write(
        Raise,
        writer<string>(Db.Note, { ledger: { table: ledger, scope: principal => principal } }),
      ),
      RemoteServer.write(DropTopic, writer<string>(Db.Topic)),
      RemoteServer.write(DropShelf, writer<string>(Db.Shelf)),
    ],
  }),
  'ada',
)
const inputs = {
  Add: { id: 'n2', n: 0, topic: 't2', shelf: 's2' },
  Move: { id: 'n1', topic: 't2' },
  Raise: { id: 'n1', topic: 't2', by: 1 },
  DropTopic: { id: 't3' },
  DropShelf: { id: 's1' },
}
type Name = keyof typeof inputs
const send = async (database: unknown, mutation: Name, input: object = inputs[mutation]) => {
  const { report, reported } = Diagnostics.collect()
  const answer = await Effect.runPromise(
    server
      .FoldkitRemoteMutate({
        requestId: 'r',
        mutation,
        input,
        ...(mutation === 'Raise' ? { operation: 'op' } : {}),
      })
      .pipe(
        Effect.result,
        Effect.provide(databaseLayer(database)),
        Effect.provideService(Diagnostics.Reporter, report),
      ),
  )
  return { answer, landed: Result.isSuccess(answer), reported: reported.map(({ _tag }) => _tag) }
}
/** How a write that failed the server is told, and reported: by the writer, and by the server. */
const incident = {
  landed: false,
  answer: { failure: { message: expect.stringContaining('Internal error') } },
  reported: ['StatementFailed', 'ServerDefect'],
}

describe('Postgres, a trigger undoing the write', () => {
  const client = startPglite(PGlite)
  const database = drizzle({ client })
  const rows = async (query: string) => (await client.query(query)).rows
  /** Has the first `times` runs of a write fail with `code`, once its row is written. */
  const undo = (times: number, code: string) =>
    client.exec(`update undoing set times = ${times}, code = '${code}'`)
  const runs = async () => {
    const [counted] = await rows('select last_value::int as runs, is_called from undone_runs')
    return counted
  }
  const ran = (runs: number) => ({ runs, is_called: true })
  beforeEach(async () => {
    await client.exec(`${drop}, undoing; drop sequence if exists undone_runs; ${tables}
      create table undoing (times integer not null, code text not null);
      insert into undoing values (0, '40P01');
      -- A sequence keeps its count when its transaction is undone.
      create sequence undone_runs;
      create or replace function undone() returns trigger language plpgsql as $$
      declare held undoing%rowtype;
      begin
        select * into held from undoing;
        if nextval('undone_runs') <= held.times then
          raise exception 'undone' using errcode = held.code;
        end if;
        return null;
      end $$;
      create trigger undoing after insert or update on undone_notes for each row execute function undone();
      create trigger undoing after delete on undone_topics for each row execute function undone();
      create trigger undoing after delete on undone_shelves for each row execute function undone();`)
  })
  afterAll(() => client.close())

  describe.each(Object.keys(inputs) as ReadonlyArray<Name>)('%s', mutation => {
    it.each([
      ['a deadlock', '40P01'],
      ['a serialization failure', '40001'],
    ])('undone by %s runs again, and reports nothing', async (_, code) => {
      await undo(3, code)
      expect(await send(database, mutation)).toMatchObject({ landed: true, reported: [] })
      expect(await runs()).toEqual(ran(4))
    })

    it('undone each time fails the server in the end, told once', async () => {
      await undo(100, '40P01')
      expect(await send(database, mutation)).toMatchObject({
        ...incident,
        reported: ['StatementFailed', 'WriteUndone', 'ServerDefect'],
      })
      expect(await runs()).toEqual(ran(9))
    })

    it.each([
      ['a check', '23514'],
      ['a lock_timeout of yours', '55P03'],
    ])('failed by %s runs once', async (_, code) => {
      await undo(1, code)
      expect(await send(database, mutation)).toMatchObject(incident)
      expect(await runs()).toEqual(ran(1))
    })

    it('runs once in a transaction its handler opened', async () => {
      await undo(1, '40P01')
      await database
        .transaction(async tx => {
          expect(await send(tx, mutation)).toMatchObject(incident)
        })
        // Postgres refuses to go on with it.
        .catch(() => undefined)
      expect(await runs()).toEqual(ran(1))
      expect(await rows('select id, n, topic_id from undone_notes')).toEqual([
        { id: 'n1', n: 5, topic_id: 't1' },
      ])
      expect(await rows('select id from undone_topics')).toHaveLength(3)
    })
  })

  it('adds once and records once, however often it ran, and answers a copy from the record', async () => {
    await undo(3, '40P01')
    const first = await send(database, 'Raise')
    expect(await runs()).toEqual(ran(4))
    const copy = await send(database, 'Raise')
    expect(copy.answer).toEqual(first.answer)
    expect(await runs()).toEqual(ran(4))
    expect(await rows('select n, topic_id from undone_notes')).toEqual([{ n: 6, topic_id: 't2' }])
    expect(await rows('select operation from undone_ledger')).toEqual([{ operation: 'op' }])
  })

  it.each([
    [
      'the row deleted',
      'DropTopic',
      'undone_topics',
      "insert into undone_notes values ('n2', 0, old.id, 's2')",
      '',
    ],
    [
      'the row deleted, by a key that restricts,',
      'DropTopic',
      'undone_topics',
      "insert into undone_notes values ('n2', 0, old.id, 's2')",
      restricting,
    ],
    [
      'the row deleted, by a row of its own table,',
      'DropTopic',
      'undone_topics',
      "insert into undone_topics values ('t4', old.id)",
      '',
    ],
    [
      'a row that goes with it',
      'DropShelf',
      'undone_notes',
      "insert into undone_replies values ('r2', old.id)",
      '',
    ],
  ] as const)(
    'a delete that finds %s linked to since it looked runs again',
    async (_, mutation, table, link, key) => {
      await client.exec(key)
      // Linked by the first run itself, so undone with it: the second finds none.
      await client.exec(`
        create or replace function linked() returns trigger language plpgsql as $$
        begin
          if nextval('undone_runs') = 1 then ${link}; end if;
          return old;
        end $$;
        create trigger linking before delete on ${table} for each row execute function linked();`)
      expect(await send(database, mutation)).toMatchObject({ landed: true, reported: [] })
      expect(await rows("select id from undone_notes where id = 'n2'")).toEqual([])
      expect(await rows("select id from undone_topics where id = 't4'")).toEqual([])
      expect(await rows('select id from undone_replies')).toHaveLength(
        mutation === 'DropShelf' ? 0 : 1,
      )
    },
  )

  it('a delete a foreign key of no declared relation refuses runs once', async () => {
    await client.exec("insert into undone_marks values ('t3')")
    await client.exec(`create or replace function counted() returns trigger language plpgsql as
      $$ begin perform nextval('undone_runs'); return old; end $$;
      create trigger counting before delete on undone_topics for each row execute function counted();`)
    expect(await send(database, 'DropTopic')).toMatchObject(incident)
    expect(await runs()).toEqual(ran(1))
  })
})

const pg = process.env['FOLDKIT_LOCALE_PG']
/** The writes' connections look for a deadlock after the other transaction has closed the circle. */
const patient = (url: string) => {
  const at = new URL(url)
  at.searchParams.set('options', '-c deadlock_timeout=3s')
  return at.toString()
}
describe.skipIf(pg === undefined)('Postgres, another connection in the way', () => {
  const database = drizzlePg(patient(pg ?? 'postgres://unnamed'))
  const rows = async (query: string) => (await database.execute(sql.raw(query))).rows
  beforeEach(async () => {
    await database.execute(sql.raw(`${drop}; ${tables}`))
  }, 60_000)
  afterAll(async () => {
    await database.execute(sql.raw(drop))
    await database.$client.end()
  })
  /**
   * Sends the write once `before` is done in another transaction, does `after` there once the
   * write waits for it, and commits. Of two that wait for each other the write is undone: it looks
   * for a deadlock first.
   */
  const met = async (mutation: Name, before: string, after: string, input?: object) => {
    let sent: ReturnType<typeof send> | undefined
    await database.transaction(async tx => {
      const pid = Number((await tx.execute(sql`select pg_backend_pid() as pid`)).rows[0]!['pid'])
      await tx.execute(sql`set local deadlock_timeout = '30s'`)
      await tx.execute(sql.raw(before))
      sent = send(database, mutation, input)
      const until = Date.now() + 20_000
      while (
        (
          await database.execute(
            sql`select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`,
          )
        ).rows.length === 0
      ) {
        if (Date.now() > until) throw new Error('the write never waited for the other')
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      await tx.execute(sql.raw(after))
    })
    return sent!
  }
  /** How many deadlocks this database has ended, as its sessions have told by now. */
  const lockNote = "select 1 from undone_notes where id = 'n1' for update"

  it.each([
    ['takes no action', 'select 1', "insert into undone_notes values ('n2', 0, 't3', 's2')", 3],
    ['restricts', restricting, "insert into undone_notes values ('n2', 0, 't3', 's2')", 3],
    ['is of its own table', 'select 1', "insert into undone_topics values ('t4', 't3')", 4],
  ])(
    'a restricted delete met by a new link, whose key %s, is referenced',
    async (_, key, link, topicsLeft) => {
      await database.execute(sql.raw(key))
      const { answer, reported } = await met('DropTopic', link, 'select 1')
      expect(reported).toEqual([])
      expect(answer).toMatchObject({ _tag: 'Failure', failure: { refusal: {} } })
      expect((await send(database, 'DropTopic')).answer).toEqual(answer)
      expect(await rows('select id from undone_topics')).toHaveLength(topicsLeft)
    },
    60_000,
  )

  it('a cascade that ends a deadlock takes the row linked meanwhile', async () => {
    // It holds the shelf and waits for the note; the new note's key waits for the shelf.
    const { landed, reported } = await met(
      'DropShelf',
      lockNote,
      "insert into undone_notes values ('n2', 0, 't1', 's1')",
    )
    expect({ landed, reported }).toEqual({ landed: true, reported: [] })
    expect(await rows('select id from undone_notes')).toEqual([])
    expect(await rows('select id from undone_shelves')).toEqual([{ id: 's2' }])
  }, 60_000)

  it('a relink that ends a deadlock finds its target gone', async () => {
    // It holds the note and waits for the topic, by the note's key.
    const { answer, reported } = await met(
      'Move',
      "delete from undone_topics where id = 't2'",
      lockNote,
    )
    expect(reported).toEqual([])
    expect(answer).toMatchObject({ failure: { refusal: { _tag: 'Invalid', path: ['topic'] } } })
    expect(await rows('select topic_id from undone_notes')).toEqual([{ topic_id: 't1' }])
  }, 60_000)

  it('an increment that ends a deadlock adds once and records once', async () => {
    const lockTopic = "select 1 from undone_topics where id = 't2' for update"
    const { landed, reported } = await met('Raise', lockTopic, lockNote)
    expect({ landed, reported }).toEqual({ landed: true, reported: [] })
    expect(await rows('select n, topic_id from undone_notes')).toEqual([{ n: 6, topic_id: 't2' }])
    expect(await rows('select operation from undone_ledger')).toEqual([{ operation: 'op' }])
  }, 60_000)
})
