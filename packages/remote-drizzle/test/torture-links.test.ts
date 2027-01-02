/**
 * Torture: random domains of four Entities whose links, to each other and to
 * themselves, are declared `cascade`, `restrict`, `setNull` or nothing, and
 * random programs of inserts, links, unlinks and deletes over them, on
 * SQLite, Postgres (PGlite) and D1, whose batch is a path of its own. No table
 * has a foreign key: the writer holds each declaration alone.
 *
 * `RemoteServer.memoryWriter` takes no such delete, so the reference is
 * `Model` (`support/tortureLinks.ts`): the declarations read as sentences over rows in memory. After
 * each write the answer is the model's, the rows named as deleted are the ones
 * it removes, and every row of every table is as it leaves them. Some writes
 * meet a trigger that fails one statement of them: then nothing has changed.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * programs. Broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/torture-links.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { appendFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { databaseLayer } from '../src/index.js'
import {
  Model,
  agrees,
  drawPlan,
  drawRow,
  drawSent,
  drawer,
  flat,
  ids,
  isInternal,
  liteFailing,
  names,
  overD1,
  serve,
  type Name,
  type Plan,
  type Policy,
  type Reply,
  type Row,
  type Rows,
  type Sent,
  type Store,
  type When,
} from './support/tortureLinks.js'

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261225
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const DOMAINS = Math.round(40 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
const LENGTH = 25

let pglite: PGlite
let mf: Miniflare
beforeAll(async () => {
  pglite = await PGlite.create()
  await pglite.exec(
    `CREATE FUNCTION fails() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'the trigger'; END $$ LANGUAGE plpgsql`,
  )
  mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
}, 60_000)
afterAll(async () => {
  await pglite.close()
  await mf.dispose()
})

const stores: ReadonlyArray<readonly [string, () => Promise<Store>]> = [
  [
    'SQLite',
    async () => {
      const db = new DatabaseSync(':memory:')
      return {
        dialect: 'sqlite',
        layer: databaseLayer(drizzle({ client: db })),
        exec: async statements => {
          for (const each of statements) db.exec(each)
        },
        all: async statement => db.prepare(statement).all(),
        failing: liteFailing,
      }
    },
  ],
  [
    'Postgres',
    async () => ({
      dialect: 'postgres',
      // PGlite has one connection, so its transactions do run one after the other.
      holds: 'serializable',
      layer: databaseLayer(drizzlePg({ client: pglite })),
      exec: async statements => {
        for (const each of statements) await pglite.exec(each)
      },
      all: async statement => (await pglite.query(statement)).rows,
      failing: (event, on, id) => [
        [
          `CREATE TRIGGER fails BEFORE ${event} ON "${on}" FOR EACH ROW WHEN (OLD.id = '${id}') EXECUTE FUNCTION fails()`,
        ],
        [`DROP TRIGGER fails ON "${on}"`],
      ],
    }),
  ],
  ['D1', async () => overD1(await mf.getD1Database('DB'))],
]

const none: Rows = { Aa: [], Bb: [], Cc: [], Dd: [] }
const row = (id: string, l0: string | null, n = 1): Row => ({ id, n, l0, l1: null })
const selfLink = (policy: Policy): Plan => ({
  edges: [{ from: 'Aa', link: 'l0', to: 'Aa', policy, optional: true }],
  held: [],
})
const remove = (id: string, when: When = 'none'): Sent => ({
  does: 'delete',
  on: 'Aa',
  id,
  when,
  n: 1,
})
const small: ReadonlyArray<{
  readonly title: string
  readonly plan: Plan
  readonly rows: Rows
  readonly sent: Sent
}> = [
  {
    title: 'a row that cascades into itself',
    plan: selfLink('cascade'),
    rows: { ...none, Aa: [row('x0', 'x0'), row('x1', 'x0')] },
    sent: remove('x0'),
  },
  ...(['restrict', 'cascade', 'setNull'] as const).map(policy => ({
    title: `a first row that points at itself, ${policy}`,
    plan: selfLink(policy),
    rows: none,
    sent: { does: 'insert', on: 'Aa', row: row('x0', 'x0') } as const,
  })),
  {
    title: 'two rows that cascade into each other',
    plan: selfLink('cascade'),
    rows: { ...none, Aa: [row('x0', 'x1'), row('x1', 'x0')] },
    sent: remove('x0'),
  },
  {
    title: 'a row whose own link is cleared, deleted where that link is set',
    plan: selfLink('setNull'),
    rows: { ...none, Aa: [row('x0', 'x0'), row('x1', 'x0')] },
    sent: remove('x0', 'l0 is not null'),
  },
]

/** What a delete of `x0` leaves under `restrict`; nothing said where the row stays. */
const restricted: ReadonlyArray<{
  readonly title: string
  readonly plan?: Plan
  readonly rows: Rows
  readonly left?: Rows
}> = [
  {
    title: 'a row that points at itself alone goes, and its link with it',
    rows: { ...none, Aa: [row('x0', 'x0'), row('x1', null)] },
    left: { ...none, Aa: [row('x1', null)] },
  },
  {
    title: 'a row that points at itself stays while another points at it',
    rows: { ...none, Aa: [row('x0', 'x0'), row('x1', 'x0')] },
  },
  {
    title: 'of two rows that point at each other, neither goes',
    rows: { ...none, Aa: [row('x0', 'x1'), row('x1', 'x0')] },
  },
  {
    title: 'a row stays for one that the same delete would take by another link',
    plan: {
      edges: [
        { from: 'Bb', link: 'l0', to: 'Aa', policy: 'cascade', optional: true },
        { from: 'Bb', link: 'l1', to: 'Aa', policy: 'restrict', optional: true },
      ],
      held: [],
    },
    rows: { ...none, Aa: [row('x0', null)], Bb: [{ ...row('x1', 'x0'), l1: 'x0' }] },
  },
]

/** One write sent alone, and the rows after it. */
const sendOne = async (served: Awaited<ReturnType<typeof serve>>, sent: Sent): Promise<Reply> => ({
  said: await served.say(sent),
  left: await served.rows(),
})

describe.each(stores)('%s', (name, open) => {
  // Said by hand: the model below is held to these too.
  it.each(restricted)('restrict: $title', async ({ plan = selfLink('restrict'), rows, left }) => {
    const served = await serve(await open(), plan, rows)
    const reply = await sendOne(served, remove('x0'))
    expect(reply.left).toEqual(flat(left ?? rows))
    expect(reply.said).toMatch(left === undefined ? /^refused/ : /^done Aa:x0$/)
    expect(agrees(Model(plan)(rows, remove('x0')), rows, reply), reply.said).toBe(true)
  })

  it.each(small)('$title', async ({ plan, rows, sent }) => {
    const served = await serve(await open(), plan, rows)
    const want = Model(plan)(rows, sent)
    const reply = await sendOne(served, sent)
    expect(reply).toEqual({
      said: want.tag === 'done' ? `done ${want.deleted}` : expect.stringMatching(/^refused/),
      left: flat(want.tag === 'done' ? want.rows : rows),
    })
  })

  // Each of D1's statements is a round trip.
  const domains = name === 'D1' ? Math.ceil(DOMAINS / 10) : DOMAINS
  it('each write leaves the rows, and says, what the declarations do', async () => {
    const draw = drawer(SEED + name.length)
    const { pick, next } = draw
    const counts: Record<string, number> = {}
    const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1)
    const found: Array<string> = []
    const store = await open()
    const walk = walkUntil(domains, () =>
      Object.fromEntries(
        (name === 'D1'
          ? []
          : ([
              ['delete: 1 gone, 0 cleared', 20],
              ['delete: 2 gone, 0 cleared', 3],
              ['delete: 3 gone, 0 cleared', 3],
              ['delete: 1 gone, 1 cleared', 3],
              ['delete: 1 gone, 2 cleared', 3],
              ['delete: referenced', 5],
              ['failed midway: delete of 3', 1],
            ] as const)
        ).map(([key, least]) => [key, [counts[key] ?? 0, least]]),
      ),
    )
    for (const at of walk) {
      const plan = drawPlan(draw)
      const step = Model(plan)
      let rows = none
      for (const each of names) {
        for (const id of ids) {
          const made = step(rows, {
            does: 'insert',
            on: each,
            row: drawRow(plan, rows, each, id, draw),
          })
          if (made.tag === 'done') rows = made.rows
        }
      }
      const served = await serve(store, plan, rows)
      for (const why of served.refused)
        count(`not served: ${why.replace(/"[^"]*"|\b(Aa|Bb|Cc|Dd|l0|l1)\b/g, '…').slice(0, 130)}`)
      for (let turn = 0; turn < LENGTH; turn++) {
        const sent = drawSent(plan, rows, draw)
        if (!served.takes(sent)) continue
        const want = step(rows, sent)
        // A trigger on a row the write changes or removes: one statement of it fails, late or early.
        const hit =
          want.tag === 'done' && sent.does !== 'insert' && want.touched.length > 0 && next() < 0.2
            ? pick(want.touched)
            : undefined
        let reply: Reply
        let agreed: boolean
        if (hit !== undefined && want.tag === 'done') {
          const [on, id] = hit.split(':')
          const [make, drop] = store.failing(
            want.deleted.includes(hit) ? 'DELETE' : 'UPDATE',
            on as Name,
            id!,
          )
          await store.exec(make)
          reply = await sendOne(served, sent)
          await store.exec(drop)
          agreed = isInternal(reply) && JSON.stringify(reply.left) === JSON.stringify(flat(rows))
          count(`failed midway: ${sent.does} of ${Math.min(want.touched.length, 3)}`)
        } else {
          reply = await sendOne(served, sent)
          agreed = agrees(want, rows, reply)
          count(
            want.tag === 'refused'
              ? `${sent.does}: ${want.why[0]}`
              : sent.does !== 'delete'
                ? `${sent.does}: done`
                : want.touched.length === 0
                  ? 'delete: gone already'
                  : `delete: ${Math.min(want.deleted.length, 3)} gone, ${Math.min(want.touched.length - want.deleted.length, 2)} cleared`,
          )
        }
        if (!agreed) {
          found.push(
            [
              `seed ${SEED} ${name} domain ${at}: ${plan.edges.map(({ from, link, to, policy, optional }) => `${from}.${link} -> ${to} ${policy}${optional ? '?' : ''}`).join(', ')}; held ${plan.held}`,
              `rows  ${flat(rows).join('; ')}`,
              `sent  ${JSON.stringify(sent)}`,
              `model ${want.tag === 'done' ? `done ${want.deleted}` : `refused ${want.why}`}${hit === undefined ? '' : `, but a trigger on ${hit} fails it`}`,
              `said  ${reply.said.slice(0, 300)}`,
              `want  ${flat(want.tag === 'done' && hit === undefined ? want.rows : rows).join('; ')}`,
              `left  ${reply.left.join('; ')}`,
            ].join('\n  '),
          )
          break
        }
        if (want.tag === 'done' && hit === undefined) rows = want.rows
      }
    }
    const file = process.env['SQL_TORTURE_REPORT']
    if (file !== undefined)
      appendFileSync(file, `${JSON.stringify({ file: 'links', name, seed: SEED, counts })}\n`)
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`,
    ).toBe('')
    expect(walk.short()).toEqual([])
  }, 600_000)
})
