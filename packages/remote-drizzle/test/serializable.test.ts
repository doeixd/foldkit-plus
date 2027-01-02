// @vitest-environment node
/**
 * `writer(binding, { isolation: 'serializable' })` over a Postgres left at its
 * default level: each write runs in a serializable transaction, asked of the
 * server from inside the statement that writes, one Postgres rolls back for
 * what ran beside it is run again, and one given a transaction of a lower level
 * is refused. `restrictRace.test.ts` races two of them on a server.
 */
import { postgres } from '../src/pg.js'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle as drizzleProxy } from 'drizzle-orm/pg-proxy'
import { drizzle } from 'drizzle-orm/pglite'
import { Duration, Effect, Fiber, Result, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Diagnostics, Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { beforeEach, expect, it } from 'vitest'
import { bind, databaseLayer, isSerializationFailure, writer } from '../src/index.js'
import { sleepingBy } from './support/sleepingBy.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, n: Schema.Int }))
const written = Entity.input(Note, Schema.Struct({ id: Schema.String, n: Schema.Int }))
const Add = Mutation.write('Add', Write.insert(written, { id: 'id' }))
const Edit = Mutation.write('Edit', Write.update(written, { id: 'id' }))
const Drop = Mutation.write(
  'Drop',
  Write.delete(Entity.input(Note, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)
const notes = pgTable('notes', { id: text('id').primaryKey(), n: integer('n').notNull() })
const Db = bind({ Note }, { Note: { table: notes } })

const serverOf = (options: { readonly isolation?: 'serializable' }) => {
  const writes = writer<string, typeof Db.Note>(Db.Note, options)
  return RemoteServer.handlers(
    RemoteServer.make({
      entities: [],
      mutations: [Add, Edit, Drop].map(each => RemoteServer.write(each, writes)),
    }),
    'ada',
  )
}
const whole = serverOf({ isolation: 'serializable' })

let requests = 0
const send = async (
  handlers: typeof whole,
  database: unknown,
  mutation: string,
  input: unknown,
) => {
  const { report, reported } = Diagnostics.collect()
  const answer = await Effect.runPromise(
    handlers
      .FoldkitRemoteMutate({ requestId: `s${++requests}`, mutation, input })
      .pipe(
        Effect.result,
        Effect.provide(databaseLayer(database)),
        Effect.provideService(Diagnostics.Reporter, report),
      ),
  )
  return { landed: Result.isSuccess(answer), reported }
}

/** The level each write of `notes` ran at, as its trigger was told, and one that fails the first `races` of them. */
const client = startPglite(PGlite)
const database = drizzle({ client })
const levels = async () =>
  (await client.query<{ level: string }>('select level from seen order by at')).rows.map(
    ({ level }) => level,
  )
const race = (times: number, code: string) =>
  client.exec(
    `alter sequence attempts restart; update racing set times = ${times}, code = '${code}'`,
  )
const attempts = async () =>
  (await client.query<{ last_value: number }>('select last_value from attempts')).rows[0]!
    .last_value

beforeEach(async () => {
  await client.exec(`
    drop table if exists notes, seen, racing;
    drop sequence if exists attempts;
    create table notes (id text primary key, n integer not null);
    create table seen (at serial, level text not null);
    create table racing (times integer not null, code text not null);
    insert into racing values (0, '40001');
    -- A sequence keeps its count when its transaction is rolled back.
    create sequence attempts;
    create or replace function watched() returns trigger language plpgsql as $$
    declare held racing%rowtype;
    begin
      insert into seen (level) values (current_setting('transaction_isolation'));
      select * into held from racing;
      if nextval('attempts') <= held.times then
        raise exception 'raced' using errcode = held.code;
      end if;
      return coalesce(new, old);
    end $$;
    create trigger watching before insert or update or delete on notes
      for each row execute function watched();
  `)
})

it('writes at the level it names, over a database left at another', async () => {
  const input = { id: 'a', n: 1 }
  for (const [mutation, given] of [
    ['Add', input],
    ['Edit', { ...input, n: 2 }],
    ['Drop', { id: 'a' }],
  ] as const)
    expect((await send(whole, database, mutation, given)).landed).toBe(true)
  expect(await levels()).toEqual(['serializable', 'serializable', 'serializable'])
  // The level is the write's own: nothing after it runs so.
  await send(serverOf({}), database, 'Add', { id: 'b', n: 1 })
  expect((await levels()).at(-1)).toBe('read committed')
})

it.each([
  ['a serialization failure', '40001'],
  ['a deadlock', '40P01'],
])('runs again a write rolled back by %s, and reports nothing', async (_, code) => {
  await race(3, code)
  const { landed, reported } = await send(whole, database, 'Add', { id: 'a', n: 1 })
  expect(landed).toBe(true)
  expect(reported).toEqual([])
  expect(await attempts()).toBe(4)
  expect((await client.query('select id from notes')).rows).toEqual([{ id: 'a' }])
})

it('gives up on a write that is always raced, stores nothing, and reports it', async () => {
  await race(100, '40001')
  const { landed, reported } = await send(whole, database, 'Add', { id: 'a', n: 1 })
  expect(landed).toBe(false)
  expect(await attempts()).toBe(9)
  const failed = reported.flatMap(each =>
    each._tag === 'StatementFailed' && 'error' in each ? [each.error] : [],
  )
  expect(failed.map(isSerializationFailure)).toEqual([true])
  const [given] = reported.filter(each => each._tag === 'WriteUndone')
  expect(given).toMatchObject({ attempts: 9, millis: expect.any(Number) })
  // The pauses are most of it: at least four fifths of 1020 ms.
  expect(given).toHaveProperty(
    'millis',
    expect.toSatisfy((millis: number) => millis >= 816),
  )
  expect((await client.query('select id from notes')).rows).toEqual([])
})

/** `Add` on a clock whose sleeps are `sleep`. */
const addOnClock = (sleep: (pause: Duration.Duration) => Effect.Effect<void>) => {
  const { report, reported } = Diagnostics.collect()
  const write = whole
    .FoldkitRemoteMutate({ requestId: 'c', mutation: 'Add', input: { id: 'a', n: 1 } })
    .pipe(
      Effect.result,
      Effect.provide(databaseLayer(database)),
      Effect.provideService(Diagnostics.Reporter, report),
      sleepingBy(sleep),
    )
  return { write, reported }
}

it('pauses longer before each run, about a second in all, and holds no connection meanwhile', async () => {
  await race(100, '40001')
  const pauses: Array<number> = []
  const freed: Array<boolean> = []
  const { write } = addOnClock(pause =>
    Effect.promise(async () => {
      pauses.push(Duration.toMillis(pause))
      // PGlite has one connection: a write that still holds it answers no one else.
      const free = client.query('select 1').then(() => true)
      const late = new Promise<boolean>(resolve => setTimeout(resolve, 200, false))
      freed.push(await Promise.race([free, late]))
    }),
  )
  expect(Result.isFailure(await Effect.runPromise(write))).toBe(true)
  expect(await attempts()).toBe(9)
  expect(freed).toEqual(Array(8).fill(true))
  expect(pauses).toHaveLength(8)
  pauses.forEach((pause, n) => {
    expect(pause).toBeGreaterThanOrEqual(4 * 2 ** n * 0.8)
    expect(pause).toBeLessThanOrEqual(4 * 2 ** n * 1.2)
  })
  // Drawn: not each the plain double of the one before.
  expect(pauses).not.toEqual(pauses.map((_, n) => 4 * 2 ** n))
})

it('is interrupted while it pauses, and runs no more', async () => {
  await race(100, '40001')
  let paused = () => {}
  const pausing = new Promise<void>(resolve => (paused = resolve))
  const { write, reported } = addOnClock(() =>
    Effect.andThen(
      Effect.sync(() => paused()),
      Effect.never,
    ),
  )
  const fiber = Effect.runFork(write)
  await pausing
  await Effect.runPromise(Fiber.interrupt(fiber))
  expect(await attempts()).toBe(1)
  expect(reported).toEqual([])
  expect((await client.query('select id from notes')).rows).toEqual([])
})

it('does not run again a write that failed for another reason', async () => {
  await race(1, '23514')
  expect((await send(whole, database, 'Add', { id: 'a', n: 1 })).landed).toBe(false)
  expect(await attempts()).toBe(1)
})

it('writes in a serializable transaction it is given, which is rolled back with it', async () => {
  const undone = new Error('undone')
  await expect(
    database.transaction(
      async tx => {
        expect((await send(whole, tx, 'Add', { id: 'a', n: 1 })).landed).toBe(true)
        expect(await tx.select().from(notes)).toHaveLength(1)
        throw undone
      },
      { isolationLevel: 'serializable' },
    ),
  ).rejects.toBe(undone)
  expect(await database.select().from(notes)).toEqual([])
})

it.each(['read committed', 'repeatable read'] as const)(
  'refuses a transaction it is given at %s, and writes nothing in it',
  async isolationLevel => {
    await database.transaction(
      async tx => {
        const { landed, reported } = await send(whole, tx, 'Add', { id: 'a', n: 1 })
        expect(landed).toBe(false)
        expect(JSON.stringify(reported)).toContain(
          `Note's writer is { isolation: 'serializable' }, and the transaction it was given runs at ${isolationLevel}`,
        )
        await tx.execute(sql`select 1`)
      },
      { isolationLevel },
    )
    expect(await levels()).toEqual([])
    expect(await database.select().from(notes)).toEqual([])
  },
)

it('refuses a driver with no transactions, says what to use, and sends it nothing', async () => {
  const sent: Array<string> = []
  const proxy = drizzleProxy(async query => {
    sent.push(query)
    return { rows: [] }
  })
  const { landed, reported } = await send(whole, proxy, 'Add', { id: 'a', n: 1 })
  expect(landed).toBe(false)
  expect(JSON.stringify(reported)).toContain('has no transactions; use one that has')
  expect(sent).toEqual([])
})

it('knows a serialization failure by its code, however deep its cause', () => {
  const driver = Object.assign(new Error('could not serialize access'), { code: '40001' })
  expect(isSerializationFailure(new Error('Failed query', { cause: driver }))).toBe(true)
  expect(isSerializationFailure(Object.assign(new Error('taken'), { code: '23505' }))).toBe(false)
  const circular: { cause?: unknown } = {}
  circular.cause = circular
  expect(isSerializationFailure(circular)).toBe(false)
  expect(isSerializationFailure(undefined)).toBe(false)
})
