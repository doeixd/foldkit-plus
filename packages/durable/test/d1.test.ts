// @vitest-environment node
/**
 * The journal over Cloudflare D1, through `@effect/sql-d1` and a miniflare
 * binding: the same contract as over `node:sqlite`, without transactions,
 * `PRAGMA user_version`, or `VACUUM`. Miniflare's binding rejects what
 * production D1 rejects, so anything the journal still emits fails loudly
 * here instead of passing against a permissive double.
 */
import { readFileSync } from 'node:fs'
import * as D1Client from '@effect/sql-d1/D1Client'
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import { Effect, Layer, Option, Schema } from 'effect'
import { SqlClient } from 'effect/sql'
import type { Statement } from 'effect/sql/Statement'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Journal } from '../src/core.js'
import {
  actorId,
  cursor,
  documentId,
  makeJournal,
  opId,
  sequence,
  type Journal as JournalShape,
} from '../src/index.js'

const Note = Schema.Struct({ opId: Schema.String, title: Schema.String })
type Note = typeof Note.Type

type D1 = Awaited<ReturnType<Miniflare['getD1Database']>>

let mf: Miniflare
let db: D1

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  db = await mf.getD1Database('DB')
}, 60_000)

afterAll(async () => {
  await mf.dispose()
})

/** Drops the schema, so the next open re-migrates from nothing. */
beforeEach(async () => {
  await db.batch([
    db.prepare('DROP TABLE IF EXISTS operations'),
    db.prepare('DROP TABLE IF EXISTS documents'),
    db.prepare('DROP TABLE IF EXISTS effects'),
    db.prepare('DROP TABLE IF EXISTS epochs'),
    db.prepare('DROP TABLE IF EXISTS replicas'),
    db.prepare('DROP TABLE IF EXISTS durable_meta'),
    db.prepare('DROP TABLE IF EXISTS foldkit_durable_cursors'),
    db.prepare('DROP TABLE IF EXISTS foldkit_durable_parked'),
  ])
})

/** Opens a journal, creating the schema. */
const openJournal = async (options?: {
  readonly replicaId?: (operation: Note) => string
}): Promise<JournalShape<Note, ReadonlyArray<Note>, string>> => {
  const Notes = Journal.define<Note, ReadonlyArray<Note>, string>('test/NotesD1')
  const live = Notes.layer({
    operation: Note,
    snapshot: Schema.Array(Note),
    empty: () => [],
    reduce: (state, value) => [...state, value],
    opId: value => opId(value.opId),
    actorId: principal => actorId(principal),
    d1: true,
    ...options,
  }).pipe(Layer.provide(D1Client.layer({ db })))
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* Notes.tag
    }).pipe(Effect.provide(live)),
  )
}

const key = documentId('d')
const note = (n: number, title = `note ${n}`): Note => ({ opId: `n:${n}`, title })

/** `real`, whose every batch that writes (a commit's, not what it was decided by) waits for `inject`. */
const beforeBatch = (
  real: SqlClient.SqlClient,
  inject: () => Promise<unknown>,
): SqlClient.SqlClient =>
  new Proxy(real, {
    get: (target, name) => {
      const held: unknown = Reflect.get(target, name)
      return name === 'batch' && typeof held === 'function'
        ? (statements: ReadonlyArray<Statement<unknown>>) =>
            Effect.flatMap(
              statements.every(each => each.compile()[0].startsWith('SELECT'))
                ? Effect.void
                : Effect.tryPromise(inject),
              () => Reflect.apply(held, target, [statements]),
            )
        : held
    },
  })

describe('durable over D1', () => {
  it('migrates a fresh database and versions it in durable_meta', async () => {
    const journal = await openJournal()
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(snapshot).toEqual([])
    expect(at).toBe(cursor(0))
    const meta = await db
      .prepare("SELECT value FROM durable_meta WHERE key = 'schema_version'")
      .all()
    expect(meta.results).toEqual([{ value: '7' }])
  }, 30_000)

  it('declares serializable per statement: nothing spans its read and its append', async () => {
    expect((await openJournal()).store).toEqual({
      name: 'D1 journal',
      isolation: 'serializable',
      isolates: 'statement',
      parentRowLock: false,
    })
  })

  it('appends, loads, and reads committed operations', async () => {
    const journal = await openJournal()
    const first = await Effect.runPromise(journal.append(key, note(1), 'ada'))
    const second = await Effect.runPromise(journal.append(key, note(2), 'ada'))
    expect(first).toMatchObject({ _tag: 'Committed', committed: { sequence: 1 } })
    expect(second).toMatchObject({ _tag: 'Committed', committed: { sequence: 2 } })
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(snapshot).toEqual([note(1), note(2)])
    expect(at).toBe(cursor(2))
    const since = await Effect.runPromise(journal.read(key, cursor(1)))
    expect(since.map(entry => entry.operation)).toEqual([note(2)])
  }, 30_000)

  it('answers a retransmission idempotently and refuses a reused id', async () => {
    const journal = await openJournal()
    const committed = await Effect.runPromise(journal.append(key, note(1), 'ada'))
    const repeated = await Effect.runPromise(journal.append(key, note(1), 'ada'))
    expect(repeated).toMatchObject({ _tag: 'Committed', committed: { sequence: 1 } })
    expect(committed).toEqual(repeated)
    const conflict = await Effect.runPromise(
      Effect.flip(journal.append(key, note(1, 'changed'), 'ada')),
    )
    expect(conflict._tag).toBe('IdentityConflictError')
  }, 30_000)

  it('commits concurrent appends with gap-free sequences', async () => {
    // More writers than a commit once retried: one of them loses many races.
    const writers = 30
    const journal = await openJournal()
    const results = await Effect.runPromise(
      Effect.all(
        Array.from({ length: writers }, (_, index) => journal.append(key, note(index + 1), 'ada')),
        { concurrency: 'unbounded' },
      ),
    )
    expect(
      results
        .map(result => (result._tag === 'Committed' ? Number(result.committed.sequence) : -1))
        .sort((a, b) => a - b),
    ).toEqual(Array.from({ length: writers }, (_, index) => index + 1))
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(at).toBe(cursor(writers))
    const byNumber = (entry: Note): number => Number(entry.opId.slice(2))
    expect([...snapshot].sort((a, b) => byNumber(a) - byNumber(b))).toEqual(
      Array.from({ length: writers }, (_, index) => note(index + 1)),
    )
    // About 70s over miniflare 4, whose D1 answers each query about three times slower than 3's.
  }, 120_000)

  it('compacts, floors, resets, and vacuums', async () => {
    const journal = await openJournal()
    await Effect.runPromise(journal.append(key, note(1), 'ada'))
    await Effect.runPromise(journal.append(key, note(2), 'ada'))
    await Effect.runPromise(journal.append(key, note(3), 'ada'))
    await Effect.runPromise(journal.compact(key, sequence(2)))
    expect(await Effect.runPromise(journal.floor(key))).toBe(2)
    const compacted = await Effect.runPromise(Effect.flip(journal.read(key, cursor(0))))
    expect(compacted._tag).toBe('CompactedCursorError')
    const tail = await Effect.runPromise(journal.read(key, cursor(2)))
    expect(tail.map(entry => entry.operation)).toEqual([note(3)])
    await Effect.runPromise(journal.vacuum())
    await Effect.runPromise(journal.reset(key))
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(snapshot).toEqual([])
    expect(at).toBe(cursor(0))
  }, 30_000)

  it('hands out one epoch per document', async () => {
    const journal = await openJournal()
    const first = await Effect.runPromise(journal.epoch(key))
    const again = await Effect.runPromise(journal.epoch(key))
    expect(again).toBe(first)
  }, 30_000)

  it('binds replicas without a transaction', async () => {
    const journal = await openJournal({ replicaId: operation => operation.opId.split(':')[0]! })
    await Effect.runPromise(journal.append(key, { opId: 'tab-1:1', title: 'a' }, 'ada'))
    const refused = await Effect.runPromise(
      Effect.flip(journal.append(key, { opId: 'tab-1:2', title: 'b' }, 'grace')),
    )
    expect(refused._tag).toBe('OperationRejectedError')
  }, 30_000)

  it('keeps named cursors and parked runs, each write one statement', async () => {
    const journal = await openJournal()
    await Effect.runPromise(journal.append(key, note(1), 'ada'))
    await Effect.runPromise(journal.append(key, note(2), 'ada'))
    const read = () =>
      Effect.runPromise(journal.cursors.settled(key, 'mail')).then(found =>
        Option.map(found, ({ cursor: at, attempts }) => ({ at: Number(at), attempts })),
      )
    await Effect.runPromise(journal.cursors.track(key, 'mail'))
    expect(await read()).toEqual(Option.some({ at: 2, attempts: 0 }))
    const epoch = await Effect.runPromise(journal.epoch(key))
    await Effect.runPromise(journal.cursors.stalled(key, 'mail', epoch, 10))
    await Effect.runPromise(journal.cursors.advance(key, 'mail', 'gone', cursor(2)))
    expect(await read()).toEqual(Option.some({ at: 2, attempts: 1 }))
    await Effect.runPromise(journal.cursors.advance(key, 'mail', epoch, cursor(1)))
    expect(await read()).toEqual(Option.some({ at: 2, attempts: 1 }))
    const run = {
      name: 'mail',
      opId: opId('n:2'),
      epoch,
      sequence: sequence(2),
      input: { n: 2 },
      error: 'refused',
    }
    await Effect.runPromise(journal.cursors.park(key, run))
    await Effect.runPromise(journal.cursors.park(key, { ...run, error: 'again' }))
    expect(await Effect.runPromise(journal.cursors.parked(key))).toEqual([run])
    await Effect.runPromise(journal.reset(key))
    expect(await read()).toEqual(Option.some({ at: 0, attempts: 0 }))
  }, 30_000)

  it('refuses a schema newer than the build understands', async () => {
    await openJournal()
    await db.prepare("UPDATE durable_meta SET value = '99' WHERE key = 'schema_version'").run()
    const Notes = Journal.define<Note, ReadonlyArray<Note>, string>('test/NotesD1Version')
    const live = Notes.layer({
      operation: Note,
      snapshot: Schema.Array(Note),
      empty: () => [],
      reduce: (state, value) => [...state, value],
      opId: value => opId(value.opId),
      actorId: principal => actorId(principal),
      d1: true,
    }).pipe(Layer.provide(D1Client.layer({ db })))
    const failed = await Effect.runPromise(
      Effect.flip(
        Effect.gen(function* () {
          return yield* Notes.tag
        }).pipe(Effect.provide(live)),
      ),
    )
    expect(failed._tag).toBe('UnsupportedJournalVersionError')
  }, 30_000)

  it('re-migrates after a crash that left an old version on a current schema', async () => {
    const journal = await openJournal()
    await Effect.runPromise(journal.append(key, note(1), 'ada'))
    // A crash between the schema writes and the version write: the schema
    // is current, but the version says otherwise.
    await db.prepare("UPDATE durable_meta SET value = '1' WHERE key = 'schema_version'").run()
    const reopened = await openJournal()
    const meta = await db
      .prepare("SELECT value FROM durable_meta WHERE key = 'schema_version'")
      .all()
    expect(meta.results).toEqual([{ value: '7' }])
    const { snapshot, cursor: at } = await Effect.runPromise(reopened.load(key))
    expect(snapshot).toEqual([note(1)])
    expect(at).toBe(cursor(1))
  }, 30_000)

  it('loads what the cursor names where a crash of an older version left an operation past it', async () => {
    const journal = await openJournal()
    await Effect.runPromise(journal.append(key, note(1), 'ada'))
    await db
      .prepare(
        `INSERT INTO operations (key, op_id, sequence, actor_id, input, payload_hash, replica_id)
         VALUES ('d', 'n:99', 2, 'ada', '{"opId":"n:99","title":"past it"}', 'hash', NULL)`,
      )
      .run()
    const reopened = await openJournal()
    const { snapshot, cursor: at } = await Effect.runPromise(reopened.load(key))
    expect(snapshot).toEqual([note(1)])
    expect(at).toBe(cursor(1))
    // The next append takes the place after it, over a document that holds both.
    await Effect.runPromise(reopened.append(key, note(2), 'ada'))
    expect((await Effect.runPromise(reopened.load(key))).snapshot).toEqual([
      note(1),
      note(99, 'past it'),
      note(2),
    ])
  }, 30_000)

  it('judges a commit that lost a race against the snapshot it lands on', async () => {
    // At most two notes. The other writer's commit lands after this append was
    // judged over one note and before it writes: the retry must reduce and
    // judge again over the two it then lands on, and refuse.
    const options = {
      operation: Note,
      snapshot: Schema.Array(Note),
      empty: () => [],
      reduce: (state: ReadonlyArray<Note>, value: Note) => [...state, value],
      opId: (value: Note) => opId(value.opId),
      actorId: (principal: string) => actorId(principal),
      judge: ({ after }: { readonly after: ReadonlyArray<Note> }) =>
        after.length <= 2 || { rule: 'atMostTwo', message: 'Two notes at most', path: [] },
      d1: true as const,
    }
    const open = (name: string, client: Layer.Layer<SqlClient.SqlClient, unknown>) => {
      const Defined = Journal.define<Note, ReadonlyArray<Note>, string>(name)
      return Effect.runPromise(
        Effect.gen(function* () {
          return yield* Defined.tag
        }).pipe(Effect.provide(Defined.layer(options).pipe(Layer.provide(client)))),
      )
    }
    const other = await open('test/NotesD1JudgeB', D1Client.layer({ db }))
    let armed = false
    const instrumented = Layer.effect(
      SqlClient.SqlClient,
      Effect.map(SqlClient.SqlClient, real =>
        beforeBatch(real, () => {
          if (!armed) return Promise.resolve()
          armed = false
          return Effect.runPromise(other.append(key, note(2), 'grace'))
        }),
      ),
    ).pipe(Layer.provide(D1Client.layer({ db })))
    const journal = await open('test/NotesD1JudgeA', instrumented)
    await Effect.runPromise(journal.append(key, note(1), 'ada'))
    armed = true
    const refused = await Effect.runPromise(Effect.flip(journal.append(key, note(3), 'ada')))
    expect(refused).toMatchObject({ _tag: 'OperationRejectedError', rule: 'atMostTwo' })
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(snapshot).toEqual([note(1), note(2)])
    expect(at).toBe(cursor(2))
  }, 30_000)

  /** A journal each of whose commits waits for `inject` before it is written, and what `validate` was shown. */
  const openWaiting = async (inject: () => Promise<unknown>) => {
    const judgedOver: Array<ReadonlyArray<string>> = []
    const Defined = Journal.define<Note, ReadonlyArray<Note>, string>('test/NotesD1Waiting')
    const live = Defined.layer({
      operation: Note,
      snapshot: Schema.Array(Note),
      empty: () => [],
      reduce: (state, value) => [...state, value],
      opId: value => opId(value.opId),
      actorId: principal => actorId(principal),
      validate: ({ snapshot }) => {
        judgedOver.push(snapshot.map(({ title }) => title))
      },
      d1: true,
    }).pipe(
      Layer.provide(
        Layer.effect(
          SqlClient.SqlClient,
          Effect.map(SqlClient.SqlClient, real => beforeBatch(real, inject)),
        ),
      ),
      Layer.provide(D1Client.layer({ db })),
    )
    return {
      journal: await Effect.runPromise(Defined.tag.pipe(Effect.provide(live))),
      judgedOver,
    }
  }

  it('judges an append again, over the new history, where a reset landed first', async () => {
    const other = await openJournal()
    await Effect.runPromise(other.append(key, note(1, 'erased'), 'ada'))
    let resets = 1
    const { journal, judgedOver } = await openWaiting(() =>
      resets-- > 0 ? Effect.runPromise(other.reset(key)) : Promise.resolve(),
    )
    await Effect.runPromise(journal.append(key, note(2), 'ada'))
    expect(judgedOver).toEqual([['erased'], []])
    // Nothing of the old history is in the new one: neither its state nor its count.
    const { snapshot, cursor: at } = await Effect.runPromise(journal.load(key))
    expect(snapshot).toEqual([note(2)])
    expect(at).toBe(cursor(1))
  }, 30_000)

  it('stops, and says so, where another writer always lands first', async () => {
    const other = await openJournal()
    let turns = 0
    const { journal } = await openWaiting(async () => {
      turns++
      await Effect.runPromise(other.append(key, note(100 + turns), 'grace'))
    })
    const refused = await Effect.runPromise(Effect.flip(journal.append(key, note(1), 'ada')))
    expect(refused).toMatchObject({
      _tag: 'JournalError',
      message: 'Could not append the operation',
    })
    expect(turns).toBe(65)
    const { snapshot } = await Effect.runPromise(other.load(key))
    expect(snapshot).toHaveLength(turns)
  }, 60_000)

  it('is found by the query the changelog gives, where an append once outlived a reset', async () => {
    const changelog = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8')
    const query =
      'SELECT key FROM operations GROUP BY key HAVING COUNT(*) < MAX(sequence) UNION SELECT key FROM documents AS d WHERE cursor > 0 AND NOT EXISTS (SELECT 1 FROM operations AS o WHERE o.key = d.key)'
    expect(changelog).toContain(query)
    const found = async () => (await db.prepare(query).all<{ key: string }>()).results
    const journal = await openJournal()
    const sound = documentId('sound')
    for (const each of [key, sound]) {
      await Effect.runPromise(journal.append(each, note(1, 'erased'), 'ada'))
      await Effect.runPromise(journal.append(each, note(2), 'ada'))
      await Effect.runPromise(journal.compact(each, sequence(1)))
    }
    expect(await found()).toEqual([])
    // What the versions before wrote: the append's own statements, after the reset's.
    const insert = () =>
      db.prepare(
        `INSERT INTO operations (key, op_id, sequence, actor_id, input, payload_hash, replica_id)
         VALUES ('d', 'n:3', 3, 'ada', '{"opId":"n:3","title":"note 3"}', 'hash', NULL)`,
      )
    const upsert = () =>
      db.prepare(
        `INSERT INTO documents (key, cursor, snapshot, snapshot_cursor)
         VALUES ('d', 3, '[{"opId":"n:1","title":"erased"}]', 3)`,
      )
    await Effect.runPromise(journal.reset(key))
    await db.batch([insert(), upsert()])
    expect(await found()).toEqual([{ key: 'd' }])
    await Effect.runPromise(journal.reset(key))
    // Or the reset took the operation and the document came after it.
    await upsert().run()
    expect(await found()).toEqual([{ key: 'd' }])
    const lowered =
      'SELECT DISTINCT o.key FROM operations AS o JOIN documents AS d ON d.key = o.key WHERE o.input IS NULL AND o.sequence > d.compact_before'
    expect(changelog).toContain(lowered)
    await db.prepare("UPDATE documents SET compact_before = 0 WHERE key = 'sound'").run()
    expect((await db.prepare(lowered).all()).results).toEqual([{ key: 'sound' }])
    await Effect.runPromise(journal.compact(sound, sequence(2)))
    expect((await db.prepare(lowered).all()).results).toEqual([])
    // Reset again, it is sound, and holds nothing of what it held.
    await Effect.runPromise(journal.reset(key))
    expect(await found()).toEqual([])
    expect((await Effect.runPromise(journal.load(key))).snapshot).toEqual([])
  }, 30_000)

  it("refuses to open with d1 over a client that is not D1's, and writes nothing there", async () => {
    const Notes = Journal.define<Note, ReadonlyArray<Note>, string>('test/NotD1')
    const layer = Notes.layer({
      operation: Note,
      snapshot: Schema.Array(Note),
      empty: () => [],
      reduce: (state, value) => [...state, value],
      opId: value => opId(value.opId),
      actorId: principal => actorId(principal),
      d1: true,
    })
    const { refused, tables } = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const refused = yield* Effect.flip(
          Effect.scoped(
            Layer.build(layer.pipe(Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)))),
          ),
        )
        return { refused, tables: yield* sql`SELECT name FROM sqlite_master` }
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
    )
    expect(refused._tag).toBe('JournalError')
    expect(refused.message).toMatch(/needs the client of @effect\/sql-d1/)
    expect(tables).toEqual([])
  })

  it('refuses d1 over a file: it is for a D1 SqlClient through core', async () => {
    const refused = await Effect.runPromise(
      Effect.scoped(
        Effect.flip(
          makeJournal<Note, ReadonlyArray<Note>, string>({
            file: ':memory:',
            operation: Note,
            snapshot: Schema.Array(Note),
            empty: () => [],
            reduce: (state, value) => [...state, value],
            opId: value => opId(value.opId),
            actorId: principal => actorId(principal),
            d1: true,
          }),
        ),
      ),
    )
    expect(refused._tag).toBe('JournalError')
    expect(refused.message).toMatch(/D1 SqlClient/)
  }, 30_000)
})
