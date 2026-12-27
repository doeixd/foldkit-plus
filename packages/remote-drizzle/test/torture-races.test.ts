/**
 * Torture: two writes sent at once end as one of the two serial orders does.
 * Random domains of linked Entities (`support/tortureLinks.ts`), and pairs of
 * inserts, relinks, numbers and deletes over the same few rows: the two answers
 * and every row left are what `Model` gives for the one and then the other, or
 * for the other and then the one.
 *
 * On D1 each statement, or batch of them, waits to be let through, and a seed
 * says whose goes next, so an interleaving is drawn and comes back with its
 * seed. Most run on `support/liteD1.ts`, a few on Miniflare. On Postgres the
 * two run on connections of their own, at the server's mercy, in each of the two
 * ways the README gives to hold a link: a database that runs serializable, and
 * foreign keys at read committed. Held by the keys, one of the two may fail with
 * nothing written; the serializable writer runs the one that failed again. That runs where `FOLDKIT_LOCALE_PG` names a server, as CI does;
 * on PGlite, with one connection, the two meet only between their transactions.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * pairs. Broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/torture-races.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { appendFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-postgres'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Layer, Logger, Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { walkUntil, type Least } from '../../metakit/test/support/walkUntil.js'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from '../src/index.js'
import {
  Model,
  drawPlan,
  drawRow,
  drawSent,
  drawer,
  flat,
  ids,
  names,
  overD1,
  serve,
  type Any,
  type Outcome,
  type Plan,
  type Rows,
  type Sent,
  type Store,
} from './support/tortureLinks.js'
import { liteD1 } from './support/liteD1.js'
import { gated, turnstile } from './support/turnstile.js'

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261225
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const DOMAINS = Math.round(60 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
const PAIRS = 8

/**
 * What each serial order of the two says and leaves. `missed` are the other
 * ends a race may come to: one of the two wrote nothing and says so, as the
 * `Conflict` a row moved under it is, or, on Postgres, a failure to serialize.
 */
const serial = (
  plan: Plan,
  rows: Rows,
  pair: readonly [Sent, Sent],
  missing: ReadonlyArray<string>,
) => {
  const step = Model(plan)
  const said = (outcome: Outcome) =>
    outcome.tag === 'done' ? `done ${outcome.deleted}` : 'refused'
  const after = (outcome: Outcome, from: Rows) => (outcome.tag === 'done' ? outcome.rows : from)
  const show = (one: string, two: string, left: Rows) => JSON.stringify([one, two, flat(left)])
  const first = step(rows, pair[0])
  const then = step(after(first, rows), pair[1])
  const second = step(rows, pair[1])
  const last = step(after(second, rows), pair[0])
  return {
    orders: [
      show(said(first), said(then), after(then, after(first, rows))),
      show(said(last), said(second), after(last, after(second, rows))),
    ],
    missed: missing.flatMap(why => [
      show(why, said(second), after(second, rows)),
      show(said(first), why, after(first, rows)),
    ]),
  }
}

const shortly = (said: string) =>
  said.startsWith('done')
    ? said
    : said.includes('Internal error')
      ? 'failed'
      : said.includes('"Conflict"')
        ? 'moved'
        : 'refused'

const race = async (
  name: string,
  domains: number,
  store: Store,
  sending: (next: () => number) => {
    readonly both: <A>(lanes: ReadonlyArray<() => Promise<A>>) => Promise<ReadonlyArray<A>>
    readonly layers: ReadonlyArray<Store['layer']>
    readonly order: ReadonlyArray<number>
  },
  least: (counts: Readonly<Record<string, number>>) => Least,
) => {
  const draw = drawer(SEED)
  const counts: Record<string, number> = {}
  const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1)
  const found: Array<string> = []
  const walk = walkUntil(domains, () => least(counts))
  for (const at of walk) {
    const plan = drawPlan(draw)
    const step = Model(plan)
    let rows: Rows = { Aa: [], Bb: [], Cc: [], Dd: [] }
    for (const each of names) {
      for (const id of ids) {
        if (draw.next() < 0.25) continue
        const made = step(rows, {
          does: 'insert',
          on: each,
          row: drawRow(plan, rows, each, id, draw),
        })
        if (made.tag === 'done') rows = made.rows
      }
    }
    let raced = 0
    for (let tries = 0; raced < PAIRS && tries < 400; tries++) {
      const pair = [drawSent(plan, rows, draw), drawSent(plan, rows, draw)] as const
      const { orders, missed } = serial(
        plan,
        rows,
        pair,
        store.dialect === 'postgres' ? ['moved', 'failed'] : ['moved'],
      )
      // Most pairs should meet: keep those whose order shows, and one in twenty of the rest.
      if (orders[0] === orders[1] && draw.next() < 0.95) continue
      const served = await serve(store, plan, rows)
      if (!pair.every(served.takes)) continue
      raced++
      const { both, layers, order } = sending(draw.next)
      counts['sent'] = (counts['sent'] ?? 0) + pair.length
      const answers = await both(pair.map((sent, lane) => () => served.say(sent, layers[lane])))
      const left = await served.rows()
      const got = JSON.stringify([...answers.map(shortly), left])
      count(
        `${[...pair.map(({ does }) => does)].sort().join(' and ')}: ${orders[0] === orders[1] ? 'either order' : orders[0] === got ? 'the first first' : 'the second first'}`,
      )
      // Neither was over before the other began.
      if (order.filter((lane, turn) => turn > 0 && lane !== order[turn - 1]).length > 1)
        count('interleaved')
      if (orders.includes(got)) continue
      if (missed.includes(got)) {
        count('one moved under the other, and wrote nothing')
        continue
      }
      found.push(
        [
          `seed ${SEED} ${name} domain ${at}: ${plan.edges.map(({ from, link, to, policy, optional }) => `${from}.${link} -> ${to} ${policy}${optional ? '?' : ''}`).join(', ')}; held ${plan.held}`,
          `rows  ${flat(rows).join('; ')}`,
          `sent  ${JSON.stringify(pair[0])}\n        ${JSON.stringify(pair[1])}\n  turns ${order.join('')}`,
          `got   ${got}\n  said  ${answers.map(each => each.slice(0, 200)).join(' | ')}`,
          `first ${orders[0]}\n  other ${orders[1]}`,
        ].join('\n  '),
      )
    }
  }
  const file = process.env['SQL_TORTURE_REPORT']
  if (file !== undefined)
    appendFileSync(file, `${JSON.stringify({ file: 'races', name, seed: SEED, counts })}\n`)
  expect(found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`).toBe(
    '',
  )
  expect(walk.short()).toEqual([])
  return counts
}

describe('D1, each round trip let through in a drawn order', () => {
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

  it.each([
    ['node:sqlite as D1', DOMAINS, async () => liteD1(new DatabaseSync(':memory:'))],
    ['D1', Math.ceil(DOMAINS / 20), () => mf.getD1Database('DB')],
  ] as ReadonlyArray<readonly [string, number, () => Promise<Any>]>)(
    '%s: two writes at once end as one order of them does',
    async (name, domains, open) => {
      const db = await open()
      await race(
        name,
        domains,
        overD1(db),
        next => {
          const { through, both, order } = turnstile(next)
          return { both, order, layers: [0, 1].map(lane => overD1(gated(db, through(lane))).layer) }
        },
        counts => (name === 'D1' ? {} : { interleaved: [counts['interleaved'] ?? 0, domains / 2] }),
      )
    },
    600_000,
  )
})

const pg = process.env['FOLDKIT_LOCALE_PG']
/** `url`, each connection running its transactions at `level`. */
const at = (url: string, level: string) => {
  const named = new URL(url)
  named.searchParams.set('options', `-c default_transaction_isolation=${level.replace(' ', '\\ ')}`)
  return named.toString()
}
/** What holds a link on Postgres (README), and the level each is walked at. */
const holding = [
  ['serializable', 'serializable'],
  ['foreign keys', 'read committed'],
] as const
type Postgres = Pick<Store, 'layer' | 'exec' | 'all'>

const racePostgres = async (
  { layer, exec, all }: Postgres,
  holds: (typeof holding)[number][0],
  domains: number,
  least: Parameters<typeof race>[4] = () => ({}),
) =>
  race(
    `Postgres, held by ${holds}`,
    domains,
    { dialect: 'postgres', holds, layer, exec, all, failing: () => [[], []] },
    () => ({
      both: lanes => Promise.all(lanes.map(start => start())),
      layers: [layer, layer],
      order: [],
    }),
    least,
  )

describe('Postgres on one connection, where two writes meet only between their transactions', () => {
  let pglite: PGlite
  beforeAll(async () => {
    pglite = await PGlite.create()
  }, 60_000)
  afterAll(() => pglite.close())

  it.each(holding)(
    'held by %s: two writes end as one order of them does',
    async holds => {
      const db = drizzleLite({ client: pglite })
      const begun = vi.spyOn(db, 'transaction')
      const counts = await racePostgres(
        {
          layer: databaseLayer(db),
          exec: async statements => {
            for (const each of statements) await pglite.exec(each)
          },
          all: async statement => (await pglite.query(statement)).rows,
        },
        holds,
        DOMAINS / 6,
      )
      // With none beside it a write is one transaction, so one more is a write run again.
      expect(begun.mock.calls.length).toBeGreaterThan(0)
      expect(begun.mock.calls.length).toBeLessThanOrEqual(counts['sent']!)
    },
    600_000,
  )
})

describe.skipIf(pg === undefined).each(holding)(
  'Postgres, each on a connection of its own, held by %s at %s',
  (holds, level) => {
    const db = drizzle(at(pg ?? 'postgres://unnamed', level))
    const all = async (statement: string) => (await db.execute<Any>(sql.raw(statement))).rows
    afterAll(async () => {
      for (const each of names) await db.execute(sql.raw(`DROP TABLE IF EXISTS "${each}" CASCADE`))
      await db.$client.end()
    })

    it('two writes at once end as one order of them does', async () => {
      // The writer is told what holds a link, and does not ask: told wrongly, it leaves orphans.
      expect(await all('SHOW transaction_isolation')).toEqual([{ transaction_isolation: level }])
      const begun = vi.spyOn(db, 'transaction')
      await racePostgres(
        {
          layer: databaseLayer(db),
          exec: async statements => {
            for (const each of statements) await db.execute(sql.raw(each))
          },
          all,
        },
        holds,
        DOMAINS,
        // Some pairs met: one of the two gave way, and a serializable writer ran it again.
        counts => ({
          met: [
            holds === 'serializable'
              ? begun.mock.calls.length - (counts['sent'] ?? 0)
              : (counts['one moved under the other, and wrote nothing'] ?? 0),
            1,
          ],
        }),
      )
    }, 600_000)
  },
)

/**
 * A field whose rule SQL does not state is judged in memory over the row read,
 * and the row pinned to it: two increments, each within the rule alone, do not
 * together pass it. The reference is the same two one after the other.
 */
describe('a rule judged in memory, on D1', () => {
  const Cell = Entity.define(
    'Cell',
    Schema.Struct({
      id: Schema.String,
      level: Schema.Int.check(Schema.makeFilter((level: number) => level <= 10)),
      spare: Schema.Int,
    }),
  )
  const raise = (field: 'level' | 'spare') =>
    Mutation.write(
      `Raise ${field}`,
      Write.update(
        Entity.input(Cell, Schema.Struct({ id: Schema.String, by: Schema.Int }), {
          by: Entity.unmapped,
        }),
        { id: 'id', increment: { [field]: 'by' } } as Any,
      ),
    )
  const table = sqliteTable('cells', {
    id: text('id').primaryKey(),
    level: integer('level').notNull(),
    spare: integer('spare').notNull(),
  })
  const ledger = sqliteTable(
    'write_ledger',
    {
      scope: text('scope').notNull(),
      operation: text('operation').notNull(),
      target: text('target').notNull(),
      answer: text('answer').notNull(),
      at: integer('at').notNull(),
      request: text('request'),
    },
    table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
  )
  const Db = bind({ Cell }, { Cell: { table } })
  // An increment with no revision expected is taken only where a ledger tells its retry.
  const through = writer(Db.Cell, { ledger: { table: ledger, scope: () => 'all' } })
  const handlers = RemoteServer.handlers(
    RemoteServer.make({
      entities: [source(Db.Cell)],
      mutations: [raise('level'), raise('spare')].map(each =>
        RemoteServer.write(each as Any, through as Any),
      ) as Any,
    }),
    undefined,
  )
  const quiet = Logger.layer([])

  it('two writes at once end as one order of them does', async () => {
    const draw = drawer(SEED + 9)
    const database = new DatabaseSync(':memory:')
    database.exec(
      'create table cells (id text primary key, level integer not null, spare integer not null)',
    )
    database.exec(`create table write_ledger (scope text not null, operation text not null, target text not null,
    answer text not null, at bigint not null, request text, primary key (scope, operation, target))`)
    const d1 = liteD1(database)
    const found: Array<string> = []
    let refused = 0
    const walk = walkUntil(DOMAINS * 3, () => ({ refused: [refused, DOMAINS / 2] }))
    for (const _ of walk) {
      const start = { level: draw.pick([5, 6, 7]), spare: draw.pick([0, 5]) }
      const sends = [0, 1].map(lane => ({
        requestId: `r${at}.${lane}`,
        operation: `o${lane}`,
        mutation: draw.pick(['Raise level', 'Raise level', 'Raise spare']),
        input: { id: 'c', by: draw.pick([1, 2, 3, 4, 5]) },
      }))
      const reset = () => {
        database.exec('delete from cells; delete from write_ledger')
        database.prepare('insert into cells values (?, ?, ?)').run('c', start.level, start.spare)
      }
      const send = async (lane: number, db: Any) => {
        const answer = await Effect.runPromise(
          (
            handlers.FoldkitRemoteMutate(sends[lane]!) as Effect.Effect<
              unknown,
              unknown,
              DrizzleDatabase
            >
          ).pipe(Effect.result, Effect.provide(Layer.merge(databaseLayer(drizzleD1(db)), quiet))),
        )
        return shortly(answer._tag === 'Success' ? 'done' : JSON.stringify(answer.failure))
      }
      const row = () => ({ ...database.prepare('select level, spare from cells').get() })
      const inOrder = async (order: ReadonlyArray<number>) => {
        reset()
        const said: Array<string> = []
        for (const lane of order) said[lane] = await send(lane, d1)
        return { said, left: row() }
      }
      const orders = [await inOrder([0, 1]), await inOrder([1, 0])]
      const alone = [await inOrder([0]), await inOrder([1])]
      reset()
      const { through, both, order } = turnstile(draw.next)
      const said = await both([0, 1].map(lane => () => send(lane, gated(d1, through(lane)))))
      const got = JSON.stringify({ said, left: row() })
      if (orders.some(each => each.said.includes('refused'))) refused++
      if (orders.some(each => JSON.stringify(each) === got)) continue
      // Or the row moved under one, which wrote nothing and says so.
      const moved = said.indexOf('moved')
      if (
        moved >= 0 &&
        said[1 - moved] === alone[1 - moved]!.said[1 - moved] &&
        JSON.stringify(row()) === JSON.stringify(alone[1 - moved]!.left)
      )
        continue
      found.push(
        `seed ${SEED} ${JSON.stringify(start)} ${JSON.stringify(sends)} turns ${order.join('')}\n  got   ${got}\n  first ${JSON.stringify(orders[0])}\n  other ${JSON.stringify(orders[1])}`,
      )
    }
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`,
    ).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)
})
