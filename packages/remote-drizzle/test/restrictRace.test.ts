// @vitest-environment node
/**
 * What a restriction needs of Postgres is true of a real server: a delete of a
 * topic and notes linked to it, sent at once, never leave a note pointing at a
 * topic that is gone. At read committed the table's foreign key holds the
 * link (the writer declares it `constraint`); with no foreign key the writer
 * runs serializable over a server left at its default, where the link's insert reads the topic the delete
 * removes, so Postgres undoes one of them. Either way the write undone runs again and is
 * answered, none as a failure of the server, and no orphan is left. It needs a server with
 * many connections, which PGlite (one) cannot be, and runs when
 * `FOLDKIT_LOCALE_PG` names one, as CI does. SQLite and D1 race in
 * `restrict.test.ts`.
 */
import { postgres } from '../src/pg.js'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { foreignKey, pgTable, text } from 'drizzle-orm/pg-core'
import { Effect, Schema } from 'effect'
import { Entity, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer, type DrizzleDatabase } from '../src/index.js'
import { sleepingBy } from './support/sleepingBy.js'

postgres()

const TopicFields = Entity.define('Topic', Schema.Struct({ id: Schema.String }))
const NoteFields = Entity.define('Note', Schema.Struct({ id: Schema.String }))
const { Topic, Note } = Entity.relate(
  { Topic: TopicFields, Note: NoteFields },
  { Note: { topic: Relation.one(TopicFields, { onDelete: 'restrict' }) } },
)
const DeleteTopic = Mutation.write(
  'DeleteTopic',
  Write.delete(Entity.input(Topic, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)
const AddNote = Mutation.write(
  'AddNote',
  Write.insert(
    Entity.input(Note, Schema.Struct({ id: Schema.String, topic: Schema.String }), {
      topic: Relation.input(Note.relations.topic),
    }),
    { id: 'id' },
  ),
)

const topics = pgTable('restrict_race_topics', { id: text('id').primaryKey() })
const keyedNotes = pgTable(
  'restrict_race_notes',
  { id: text('id').primaryKey(), topicId: text('topic_id').notNull() },
  table => [foreignKey({ columns: [table.topicId], foreignColumns: [topics.id] })],
)
const notes = pgTable('restrict_race_notes', {
  id: text('id').primaryKey(),
  topicId: text('topic_id').notNull(),
})

const ROUNDS = 30
const pg = process.env.FOLDKIT_LOCALE_PG
const ids = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ id: Schema.String })))

const racing = (name: string, keyed: boolean, options: { readonly isolation?: 'serializable' }) =>
  describe.skipIf(pg === undefined)(name, () => {
    const database = drizzle(pg ?? 'postgres://unnamed')
    const rows = async (query: string) => ids((await database.execute(sql.raw(query))).rows)
    beforeAll(async () => {
      await database.execute(
        sql.raw('drop table if exists restrict_race_notes, restrict_race_topics'),
      )
      await database.execute(sql.raw('create table restrict_race_topics (id text primary key)'))
      await database.execute(
        sql.raw(
          `create table restrict_race_notes (id text primary key, topic_id text not null${
            keyed ? ' references restrict_race_topics (id)' : ''
          })`,
        ),
      )
    }, 60_000)
    afterAll(async () => {
      await database.execute(
        sql.raw('drop table if exists restrict_race_notes, restrict_race_topics'),
      )
      await database.$client.end()
    })

    const serving = () => {
      const Db = bind(
        { Topic, Note },
        {
          Topic: { table: topics },
          Note: {
            table: keyed ? keyedNotes : notes,
            relations: { topic: { field: (keyed ? keyedNotes : notes).topicId } },
          },
        },
      )
      const handlers = RemoteServer.handlers(
        RemoteServer.make<string, DrizzleDatabase>({
          entities: [],
          mutations: [
            RemoteServer.write(DeleteTopic, writer(Db.Topic, options)),
            RemoteServer.write(AddNote, writer(Db.Note, options)),
          ],
        }),
        'ada',
      )
      let requests = 0
      return (mutation: string, input: unknown, pausing = true) => {
        const sent = handlers
          .FoldkitRemoteMutate({ requestId: `race${++requests}`, mutation, input })
          .pipe(Effect.result, Effect.provide(databaseLayer(database)))
        return Effect.runPromise(pausing ? sent : sleepingBy(() => Effect.void)(sent))
      }
    }

    it('never leaves a note pointing at a topic that is gone', async () => {
      const send = serving()
      for (let round = 0; round < ROUNDS; round++) {
        await database.execute(sql`insert into restrict_race_topics values (${`r${round}`})`)
        const answers = await Promise.all([
          send('AddNote', { id: `r${round}a`, topic: `r${round}` }),
          send('DeleteTopic', { id: `r${round}` }),
          send('AddNote', { id: `r${round}b`, topic: `r${round}` }),
        ])
        expect(
          await rows(
            'select id from restrict_race_notes where topic_id not in (select id from restrict_race_topics)',
          ),
          `round ${round}`,
        ).toEqual([])
        expect(JSON.stringify(answers), `round ${round}`).not.toContain('Internal error')
      }
    }, 120_000)

    // Committing, the note's transaction undoes a delete of its topic, and is not seen until its
    // log is written: `commit_delay` makes that 100 ms where the log is flushed. The same delete
    // with no pauses is refused every time in that while, so the pauses are what answers it.
    it.skipIf(keyed)(
      'outlasts one that is committing',
      async () => {
        const send = serving()
        const neighbour = await database.$client.connect()
        try {
          await database.execute(sql`insert into restrict_race_topics values ('held')`)
          for (const flushing of ['fsync', 'synchronous_commit'])
            expect((await neighbour.query(`show ${flushing}`)).rows).toEqual([{ [flushing]: 'on' }])
          await neighbour.query('set commit_delay = 100000; set commit_siblings = 0')
          await neighbour.query('begin isolation level serializable')
          await neighbour.query("select id from restrict_race_topics where id = 'held'")
          await neighbour.query("insert into restrict_race_notes values ('h', 'held')")
          const { rows: own } = await neighbour.query('select pg_backend_pid() as pid')
          let committed = false
          const committing = neighbour.query('commit').then(() => (committed = true))
          const active = sql`select 1 from pg_stat_activity
          where pid = ${own[0].pid} and state = 'active' and query = 'commit'`
          while (!committed && (await database.execute(active)).rows.length === 0);
          expect(committed, 'the neighbour is still committing').toBe(false)
          const atOnce = await send('DeleteTopic', { id: 'held' }, false)
          expect(JSON.stringify(atOnce)).toContain('Internal error')
          expect(committed, 'the neighbour outlasts nine runs at once').toBe(false)
          const answer = await send('DeleteTopic', { id: 'held' })
          await committing
          expect(answer).toMatchObject({ _tag: 'Failure', failure: { refusal: {} } })
          expect(await rows("select id from restrict_race_topics where id = 'held'")).toHaveLength(
            1,
          )
        } finally {
          neighbour.release(true)
        }
      },
      30_000,
    )
  })

racing(
  'A restricted delete racing links on read-committed Postgres, held by the foreign key',
  true,
  {},
)
racing(
  'A restricted delete racing links on read-committed Postgres, held by a serializable writer with no foreign key',
  false,
  { isolation: 'serializable' },
)
