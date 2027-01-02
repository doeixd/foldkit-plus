/**
 * The Drizzle writer holds every field of the row an update leaves, written or
 * not, to its stored Schema (#759), on SQLite and Postgres: a decrement below a
 * `Count`'s minimum, or a row already holding a refused value, is refused as
 * `RemoteInvalid` at that field and the row is left as it was, whether SQL
 * states the rule (a bound) or memory judges it (a multiple, which no SQL rule
 * here states). Over seeded writes it lands and refuses as
 * `RemoteServer.memoryWriter` does, and leaves the same row.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation, Remote } from 'foldkit-remote'
import { RemoteServer, type EntityWriter, type MemoryStore } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, writer } from '../src/index.js'

postgres()

const MAX = 1_000_000
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX }))
/** A rule no SQL here states: judged in memory over the row read, the row pinned. */
const Even = Schema.Int.check(Schema.isMultipleOf(2))

const Item = Entity.define(
  'Item',
  Schema.Struct({ id: Schema.String, stock: Count, pairs: Even, revision: Schema.Int }),
)

const amount = Entity.input(
  Item,
  Schema.Struct({ id: Schema.String, revision: Schema.Int, quantity: Schema.Int }),
  { quantity: Entity.unmapped },
)
const Take = Mutation.write(
  'Take',
  Write.update(amount, { id: 'id', expect: 'revision', decrement: { stock: 'quantity' } }),
)
const Restock = Mutation.write(
  'Restock',
  Write.update(amount, { id: 'id', expect: 'revision', increment: { stock: 'quantity' } }),
)
const Pair = Mutation.write(
  'Pair',
  Write.update(amount, { id: 'id', expect: 'revision', increment: { pairs: 'quantity' } }),
)
const SetStock = Mutation.write(
  'SetStock',
  Write.update(
    Entity.input(
      Item,
      Schema.Struct({ id: Schema.String, revision: Schema.Int, stock: Schema.Int }),
    ),
    { id: 'id', expect: 'revision' },
  ),
)
const mutations = [Take, Restock, Pair, SetStock]
const names = ['Take', 'Restock', 'Pair', 'SetStock'] as const
type Name = (typeof names)[number]
/** Each write through `through`: listed one by one, since their inputs differ. */
const writesThrough = <P, R>(through: EntityWriter<P, R>) => [
  RemoteServer.write(Take, through),
  RemoteServer.write(Restock, through),
  RemoteServer.write(Pair, through),
  RemoteServer.write(SetStock, through),
]

type Row = {
  readonly id: string
  readonly stock: number
  readonly pairs: number
  readonly revision: number
}
/** What a client is told, as the wire carries it; an internal error's incident id is each run's own. */
const outcomeOf = (result: unknown): unknown =>
  JSON.parse(JSON.stringify(result, (key, value) => (key === 'incident' ? undefined : value)))
let requests = 0

const inMemory = async (start: Row, name: Name, input: unknown) => {
  const backend = RemoteServer.memory({
    domain: Remote.define({ entities: [Item], mutations }),
    rows: { Item: [start] },
    mutations: (store: MemoryStore) => writesThrough(RemoteServer.memoryWriter(store, Item)),
  })
  const handlers = RemoteServer.handlers(backend.server, undefined)
  const answer = await Effect.runPromise(
    handlers
      .FoldkitRemoteMutate({ requestId: `m${++requests}`, mutation: name, input })
      .pipe(Effect.result),
  )
  return {
    landed: answer._tag === 'Success',
    run: { outcome: outcomeOf(answer), row: backend.rows('Item')[0] },
  }
}

const create =
  'create table items (id text primary key, stock integer not null, pairs integer not null, revision integer not null)'

/** A store under the Drizzle writer: its row set to `start`, one write sent, the row read back. */
interface Store {
  readonly send: (
    start: Row,
    name: Name,
    input: unknown,
  ) => Promise<{ outcome: unknown; row: unknown }>
  /** An update of `values` at revision 1, asked of the writer with no server before it. */
  readonly direct: (
    start: Row,
    values: Readonly<Record<string, unknown>>,
  ) => Promise<{ outcome: unknown; row: unknown }>
}

const storeOver = (
  table: Parameters<typeof bind>[1]['Item']['table'],
  layer: () => ReturnType<typeof databaseLayer>,
  reset: (start: Row) => Promise<void>,
  read: () => Promise<unknown>,
): Store => {
  const Db = bind({ Item }, { Item: { table } })
  const through = writer(Db.Item)
  const handlers = RemoteServer.handlers(
    RemoteServer.make({ entities: [source(Db.Item)], mutations: writesThrough(through) }),
    undefined,
  )
  return {
    direct: async (start, values) => {
      await reset(start)
      const answer = await Effect.runPromise(
        through
          .update({
            entity: Item,
            id: start.id,
            operation: Option.none(),
            request: 'direct',
            values,
            increments: {},
            assignments: {},
            links: {},
            expect: Option.some({ field: 'revision', revision: 1 }),
            when: Option.none(),
            principal: undefined,
          })
          .pipe(Effect.result, Effect.provide(layer())),
      )
      return { outcome: outcomeOf(answer), row: await read() }
    },
    send: async (start, name, input) => {
      await reset(start)
      const answer = await Effect.runPromise(
        handlers
          .FoldkitRemoteMutate({ requestId: `d${++requests}`, mutation: name, input })
          .pipe(Effect.result, Effect.provide(layer())),
      )
      return { outcome: outcomeOf(answer), row: await read() }
    },
  }
}

const sqliteStore = (): Store => {
  const database = new DatabaseSync(':memory:')
  database.exec(create)
  return storeOver(
    sqliteTable('items', {
      id: text('id').primaryKey(),
      stock: integer('stock').notNull(),
      pairs: integer('pairs').notNull(),
      revision: integer('revision').notNull(),
    }),
    () => databaseLayer(drizzle({ client: database })),
    async ({ id, stock, pairs, revision }) => {
      database.exec('delete from items')
      database.prepare('insert into items values (?, ?, ?, ?)').run(id, stock, pairs, revision)
    },
    async () => ({ ...database.prepare('select * from items').get() }),
  )
}

const postgresStore = (pglite: () => PGlite): Store =>
  storeOver(
    pgTable('items', {
      id: pgText('id').primaryKey(),
      stock: pgInteger('stock').notNull(),
      pairs: pgInteger('pairs').notNull(),
      revision: pgInteger('revision').notNull(),
    }),
    () => databaseLayer(drizzlePg({ client: pglite() })),
    async ({ id, stock, pairs, revision }) => {
      await pglite().exec('delete from items')
      await pglite().query('insert into items values ($1, $2, $3, $4)', [
        id,
        stock,
        pairs,
        revision,
      ])
    },
    async () => (await pglite().query('select * from items')).rows[0],
  )

const start: Row = { id: 'i1', stock: 3, pairs: 2, revision: 1 }
const refusedAt = (path: ReadonlyArray<string>) => ({
  _tag: 'Failure',
  failure: { refusal: { _tag: 'Invalid', path } },
})

/** mulberry32: a seed's stream, the same on every machine. */
const rngOf = (seed: number): (() => number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}
// A stored row may already hold a value its field refuses (-1, 3): a write leaving it is refused.
const STOCKS = [-1, 0, 1, 2, 10, 999_999, MAX]
const PAIRS = [-4, 0, 2, 3, 10]
const AMOUNTS = [-MAX - 1, -MAX, -11, -3, -2, -1, 0, 1, 2, 3, 10, 11, MAX, MAX + 1]
const REVISIONS = [1, 1, 1, 2]

const suite = (dialect: string, store: () => Store) =>
  describe(`the Drizzle writer on ${dialect} holds what an update writes to its fields’ Schemas`, () => {
    it('refuses a decrement below a Count’s minimum, and leaves the row', async () => {
      const refused = await store().send(start, 'Take', { id: 'i1', revision: 1, quantity: 4 })
      expect(refused.outcome).toMatchObject(refusedAt(['stock']))
      expect(refused.row).toEqual(start)
      const landed = await store().send(start, 'Take', { id: 'i1', revision: 1, quantity: 3 })
      expect(landed.outcome).toMatchObject({ _tag: 'Success' })
      expect(landed.row).toEqual({ ...start, stock: 0, revision: 2 })
    })

    it('refuses an increment above its maximum', async () => {
      const over = { ...start, stock: MAX }
      const raised = await store().send(over, 'Restock', { id: 'i1', revision: 1, quantity: 1 })
      expect(raised.outcome).toMatchObject(refusedAt(['stock']))
      expect(raised.row).toEqual(over)
    })

    it('refuses a value set outside its field’s Schema, given to the writer itself', async () => {
      // `RemoteServer` refuses such an input before a writer is called: the writer holds it too.
      const set = await store().direct(start, { stock: -1 })
      expect(set.outcome).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'RemoteInvalid', path: ['stock'] },
      })
      expect(set.row).toEqual(start)
    })

    it('refuses a write leaving a field it does not write holding a value its Schema refuses, as the memory writer does', async () => {
      // Each row inserted directly: one field already holds what its Schema refuses.
      const cases = [
        // A rule SQL states, held over the column as stored.
        [{ ...start, stock: -1 }, 'Pair', { id: 'i1', revision: 1, quantity: 2 }, 'stock'],
        // A rule judged in memory over the row read.
        [{ ...start, pairs: 3 }, 'Take', { id: 'i1', revision: 1, quantity: 1 }, 'pairs'],
      ] as const
      for (const [row, name, input, field] of cases) {
        const [memory, drizzled] = await Promise.all([
          inMemory(row, name, input),
          store().send(row, name, input),
        ])
        expect(drizzled.outcome).toMatchObject(refusedAt([field]))
        expect(drizzled.row).toEqual(row)
        expect(drizzled).toEqual(memory.run)
      }
    })

    it('refuses a move to a value a rule SQL does not state refuses, judged in memory', async () => {
      const odd = await store().send(start, 'Pair', { id: 'i1', revision: 1, quantity: 1 })
      expect(odd.outcome).toMatchObject(refusedAt(['pairs']))
      expect(odd.row).toEqual(start)
      const even = await store().send(start, 'Pair', { id: 'i1', revision: 1, quantity: 2 })
      expect(even.outcome).toMatchObject({ _tag: 'Success' })
      expect(even.row).toEqual({ ...start, pairs: 4, revision: 2 })
    })

    it(
      'lands and refuses as the memory writer does over seeded writes, leaving the same row',
      { timeout: 30_000 },
      async () => {
        const tally = { landed: 0, refused: 0 }
        for (let seed = 1; seed <= 120; seed++) {
          const rng = rngOf(seed)
          const pick = <A>(from: ReadonlyArray<A>): A => from[Math.floor(rng() * from.length)]!
          const name = pick(names)
          const row: Row = { id: 'i1', stock: pick(STOCKS), pairs: pick(PAIRS), revision: 1 }
          const revision = pick(REVISIONS)
          const value = pick(AMOUNTS)
          const input =
            name === 'SetStock'
              ? { id: 'i1', revision, stock: value }
              : { id: 'i1', revision, quantity: value }
          const label = `${name} ${JSON.stringify(input)} over ${JSON.stringify(row)}`
          const [memory, drizzled] = await Promise.all([
            inMemory(row, name, input),
            store().send(row, name, input),
          ])
          expect(drizzled, label).toEqual(memory.run)
          if (memory.landed) tally.landed++
          else tally.refused++
        }
        // Both outcomes occur, so the comparison can fail either way.
        expect(tally.landed).toBeGreaterThan(10)
        expect(tally.refused).toBeGreaterThan(10)
      },
    )
  })

const sqlite = sqliteStore()
suite('SQLite', () => sqlite)

let pglite: PGlite
let pg: Store
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(create)
  pg = postgresStore(() => pglite)
}, 60_000)
afterAll(() => pglite.close())
suite('Postgres', () => pg)
