/**
 * Torture: every page of a list is the rows after its cursor, whatever moved
 * in between. Random orders (one to three terms, each way, nulls first or last,
 * text under both collations evaluation has) over rows full of ties, nulls, and
 * text that sorts apart by code unit, code point and case, on SQLite and
 * Postgres (PGlite), walked forward or back while rows are inserted, removed
 * and changed between pages. The reference is `evaluate`, the body run over the
 * rows as they are: a page is its first rows past the one the last page ended
 * on, as that row was then. So no row that stayed is lost or repeated.
 *
 * A relation's pages are walked too, by foreign key and through a join table
 * whose own column orders them, a child under several parents: they join up to
 * the relation read whole.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * walks. Broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/torture-pages.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { appendFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  bigint,
  doublePrecision,
  integer as pgInteger,
  numeric,
  pgTable,
  text as pgText,
  timestamp,
  primaryKey as pgPrimaryKey,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, real, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core'
import { Effect, Schema, type Layer } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Order,
  Query as Relational,
  Relation,
  evaluate,
} from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import { bind, databaseLayer, query, source, type DrizzleDatabase } from '../src/index.js'

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261225
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const WALKS = Math.round(120 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))

/** A value whose type is drawn, so known only at run time. */
type Any = ReturnType<typeof Reflect.get>

const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
  return { next, pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]! }
}
type Draw = ReturnType<typeof drawer>

const Part = Entity.define(
  'Part',
  Schema.Struct({
    id: Schema.String,
    n: Schema.NullOr(Schema.Int),
    r: Schema.NullOr(Schema.Finite),
    s: Schema.NullOr(Schema.String),
    t: Schema.String,
  }),
)
interface Row {
  readonly [name: string]: unknown
  readonly id: string
  readonly n: number | null
  readonly r: number | null
  readonly s: string | null
  readonly t: string
}
const texts = [
  '',
  ' ',
  '_',
  '-',
  'a',
  'A',
  'b',
  'B',
  'ab',
  'a-c',
  'a b',
  'z',
  'Z',
  '[',
  '~',
  'é',
  'É',
  'e\u0301',
  'ß',
  'ſ',
  'K',
  'İ',
  '\uFFFD',
  '\u{1F600}',
  '\uFB01',
  '0',
  '10',
  '9',
  'k:["a"]',
  "'",
  '%',
]
const ids = [
  'a',
  'B',
  'b',
  'é',
  '\uFFFD',
  '\u{1F600}',
  '10',
  '9',
  'k:["a","b"]',
  'k:{"id":"a"}',
  "o'x",
  'C',
  'c',
  'D',
  'd',
  'E',
]
const drawRow = ({ pick }: Draw, id: string): Row => ({
  id,
  n: pick([null, null, 0, 1, 1, 2, -1, 2 ** 31, Number.MAX_SAFE_INTEGER, -(2 ** 53 - 1)]),
  r: pick([null, null, 0, 0.1, 0.1 + 0.2, 0.3, -0.5, 1e-300, 1e300, 5e-324, 1 / 3]),
  s: pick([null, null, ...texts]),
  t: pick(texts),
})

const termOf = ({ pick, next }: Draw) => {
  const by = pick(['n', 'r', 's', 't', 's', 't'] as const)
  const options = {
    ...(next() < 0.6 ? { nulls: pick(['first', 'last'] as const) } : {}),
    ...(by === 's' || by === 't'
      ? { collation: pick([Collation.binary, Collation.asciiFold]) }
      : {}),
  }
  const direction = pick(['asc', 'desc'] as const)
  return {
    text: `${by} ${direction} ${JSON.stringify(options)}`,
    term: Order[direction](Part.fields[by], options),
  }
}

/** The body as a source answers it, and as the reference orders it: the id ends the order. */
const bodyOf = (terms: ReadonlyArray<ReturnType<typeof termOf>>, atMost: boolean) => {
  const body = (last: ReadonlyArray<Any>) => (key: { readonly n: Any }) => {
    const parts = Relational.from(Part).pipe(
      Relational.orderBy(...([...terms.map(({ term }) => term), ...last] as Any)),
    )
    return atMost
      ? parts.pipe(
          Relational.where(Expr.or(Expr.isNull(Part.fields.n), Expr.lte(Part.fields.n, key.n))),
        )
      : parts
  }
  return {
    listed: Query.define('Parts', { n: Schema.Int }, ({ input }) => body([])(input)),
    whole: body([Order.asc(Part.fields.id, { collation: Collation.binary })])({
      n: Expr.input('n', Schema.Int),
    }),
  }
}

interface Store {
  readonly tables: typeof lite | typeof pg
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly run: (statement: string, params?: ReadonlyArray<unknown>) => Promise<unknown>
}
const lite = {
  parts: sqliteTable('parts', {
    id: text('id').primaryKey(),
    n: integer('n'),
    r: real('r'),
    s: text('s'),
    t: text('t').notNull(),
    owner: text('owner'),
  }),
  owners: sqliteTable('owners', { id: text('id').primaryKey() }),
  held: sqliteTable(
    'held',
    {
      owner: text('owner').notNull(),
      part: text('part').notNull(),
      at: integer('at'),
    },
    table => [primaryKey({ columns: [table.owner, table.part] })],
  ),
}
const pg = {
  parts: pgTable('parts', {
    id: pgText('id').primaryKey(),
    n: doublePrecision('n'),
    r: doublePrecision('r'),
    s: pgText('s'),
    t: pgText('t').notNull(),
    owner: pgText('owner'),
  }),
  owners: pgTable('owners', { id: pgText('id').primaryKey() }),
  held: pgTable(
    'held',
    {
      owner: pgText('owner').notNull(),
      part: pgText('part').notNull(),
      at: pgInteger('at'),
    },
    table => [pgPrimaryKey({ columns: [table.owner, table.part] })],
  ),
}
const create = (int: string, float: string) => [
  `create table parts (id text primary key, n ${int}, r ${float}, s text, t text not null, owner text)`,
  'create table owners (id text primary key)',
  'create table held (owner text not null, part text not null, at integer, primary key (owner, part))',
]

let pglite: PGlite
beforeAll(async () => {
  pglite = await PGlite.create()
  for (const each of create('double precision', 'double precision')) await pglite.exec(each)
}, 60_000)
afterAll(() => pglite.close())

const stores: ReadonlyArray<readonly [string, () => Store]> = [
  [
    'SQLite',
    () => {
      const database = new DatabaseSync(':memory:')
      for (const each of create('integer', 'real')) database.exec(each)
      return {
        tables: lite,
        layer: databaseLayer(drizzle({ client: database })),
        run: async (statement, params = []) =>
          database.prepare(statement.replaceAll(/\$\d+/g, '?')).run(...(params as Any)),
      }
    },
  ],
  [
    'Postgres',
    () => ({
      tables: pg,
      layer: databaseLayer(drizzlePg({ client: pglite })),
      run: (statement, params = []) => pglite.query(statement, [...params]),
    }),
  ],
]
const insert = ({ run }: Store, { id, n, r, s, t }: Row, owner: string | null = null) =>
  run('insert into parts values ($1, $2, $3, $4, $5, $6)', [id, n, r, s, t, owner])

const Domain = Entity.relate(
  { Part, Owner: Entity.define('Owner', Schema.Struct({ id: Schema.String })) },
  { Part: {}, Owner: { parts: Relation.many(Part), holds: Relation.many(Part) } },
)

describe.each(stores)('%s', (name, open) => {
  it('each page is what is past the last, as evaluation orders the rows there are', async () => {
    const draw = drawer(SEED + name.length)
    const { pick, next } = draw
    const counts: Record<string, number> = {}
    const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1)
    const found: Array<string> = []
    const store = open()
    const walks = walkUntil(WALKS, () =>
      Object.fromEntries(
        ['walk while rows moved', 'walk of still rows', 'page of 1 back', 'page of 5'].map(key => [
          key,
          [counts[key] ?? 0, WALKS / 12],
        ]),
      ),
    )
    for (const walk of walks) {
      const terms = Array.from({ length: pick([1, 1, 2, 3]) }, () => termOf(draw))
      const atMost = next() < 0.3
      const { listed, whole } = bodyOf(terms, atMost)
      const Db = bind({ Part }, { Part: { table: store.tables.parts as typeof lite.parts } })
      const run = query<undefined, { readonly n: number }>(listed, { entity: Db.Part })
      const input = { n: pick([0, 1, 2 ** 31]) }
      await store.run('delete from parts')
      let rows: ReadonlyArray<Row> = ids.flatMap(id => (next() < 0.7 ? [drawRow(draw, id)] : []))
      for (const row of rows) await insert(store, row)
      const back = next() < 0.35
      const moving = next() < 0.7
      const stayed = new Set(rows.map(({ id }) => id))
      const listedIds: Array<string> = []
      let cursor: string | undefined
      let ended: Row | undefined
      const did: Array<string> = []
      for (let page = 0; page < 40; page++) {
        const size = pick([1, 1, 2, 3, 5])
        const now = evaluate(whole, input, rows)
        // The rows past the one the last page ended on, as it was: each is asked with it alone.
        const past = now.filter(row => {
          if (ended === undefined) return true
          const beside = { ...row, id: row['id'] }
          const pair = evaluate(whole, input, [ended, beside]) as Any
          if (pair[0] !== ended && pair[1] !== ended) return false
          // The order says nothing of a tie, so the rows come as they were given, either way round:
          // the row the page ended on, perhaps written again as text the order takes for the same.
          const turned = evaluate(whole, input, [beside, ended]) as Any
          if ((pair[0] === ended) !== (turned[0] === ended)) return false
          return (pair[1] === ended) === back
        })
        const ahead = back ? [...past].reverse() : past
        const expected = ahead.slice(0, size).map(({ id }) => String(id))
        const answer = await Effect.runPromise(
          run
            .run({
              input,
              principal: undefined,
              window: {
                [back ? 'last' : 'first']: size,
                ...(cursor === undefined ? {} : { [back ? 'before' : 'after']: cursor }),
              },
            })
            .pipe(Effect.result, Effect.provide(store.layer)),
        )
        const got = answer._tag === 'Success' ? answer.success.edges.map(({ id }) => id) : undefined
        const boundary =
          answer._tag === 'Success' ? (back ? answer.success.start : answer.success.end) : undefined
        const given = back && got !== undefined ? [...got].reverse() : got
        const more = boundary?._tag === 'Cursor'
        if (JSON.stringify(given) !== JSON.stringify(expected) || more !== ahead.length > size) {
          found.push(
            [
              `seed ${SEED} ${name} walk ${walk} page ${page}: ${terms.map(each => each.text).join(', ')}${atMost ? `, n at most ${input.n}` : ''}, ${size} ${back ? 'back' : 'on'} from ${cursor}`,
              `want ${JSON.stringify(expected)} ${ahead.length > size ? 'and more' : 'the end'}`,
              `got  ${JSON.stringify(given)} ${boundary?._tag} ${answer._tag === 'Failure' ? String(answer.failure) : ''}`,
              `rows ${JSON.stringify(now)}`,
              `did  ${did.join('; ')}`,
            ].join('\n  '),
          )
          break
        }
        listedIds.push(...expected)
        count(`page of ${size}${back ? ' back' : ''}`)
        if (!more) {
          count(moving ? 'walk while rows moved' : 'walk of still rows')
          if (new Set(terms.map(each => each.text[0])).has('s')) count('ordered by text with nulls')
          break
        }
        cursor = boundary.cursor
        ended = now.find(({ id }) => id === expected.at(-1)) as Row
        if (!moving) continue
        for (let change = pick([0, 1, 2, 3]); change > 0; change--) {
          const id = pick([...ids, ended.id, ended.id, ended.id])
          const there = rows.some(row => row.id === id)
          stayed.delete(id)
          if (there) await store.run('delete from parts where id = $1', [id])
          rows = rows.filter(row => row.id !== id)
          did.push(there ? `${page}: moved ${id}` : `${page}: inserted ${id}`)
          if (there && next() < 0.4) continue
          const row = drawRow(draw, id)
          rows = [...rows, row]
          await insert(store, row)
        }
      }
      // Said of the walk whole, of rows nothing touched: each once.
      const still = evaluate(
        whole,
        input,
        rows.filter(({ id }) => stayed.has(id)),
      ).map(({ id }) => id)
      const walked = listedIds.filter(id => stayed.has(id))
      if (found.length === 0)
        expect(back ? walked.reverse() : walked, `walk ${walk}`).toEqual(still)
    }
    const file = process.env['SQL_TORTURE_REPORT']
    if (file !== undefined)
      appendFileSync(file, `${JSON.stringify({ file: 'pages', name, seed: SEED, counts })}\n`)
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`,
    ).toBe('')
    expect(walks.short()).toEqual([])
  }, 600_000)

  it('a row whose id is the text of a cursor does not take that cursor over', async () => {
    const store = open()
    const { listed } = bodyOf([{ text: 's', term: Order.asc(Part.fields.s) }], false)
    const Db = bind({ Part }, { Part: { table: store.tables.parts as typeof lite.parts } })
    const run = query<undefined, { readonly n: number }>(listed, { entity: Db.Part })
    await store.run('delete from parts')
    const row = (id: string, s: string): Row => ({ id, n: null, r: null, s, t: '' })
    for (const each of [row('a', 'a'), row('b', 'b'), row('c', 'c'), row('k:["a","a"]', 'z')])
      await insert(store, each)
    const page = (window: { readonly first: number; readonly after?: string }) =>
      Effect.runPromise(
        run
          .run({ input: { n: 0 }, principal: undefined, window })
          .pipe(Effect.provide(store.layer)),
      )
    const first = await page({ first: 1 })
    if (first.end._tag !== 'Cursor') throw new Error('the first page ends the list')
    expect(first.end.cursor).toBe('k:["a","a"]')
    const second = await page({ first: 1, after: first.end.cursor })
    expect(second.edges.map(({ id }) => id)).toEqual(['b'])
  })

  it('the pages of a relation join up to the relation read whole', async () => {
    const draw = drawer(SEED + 7 + name.length)
    const { pick, next } = draw
    const store = open()
    const { parts, owners, held } = store.tables as typeof lite
    const found: Array<string> = []
    let pages = 0
    const walks = walkUntil(WALKS, () => ({ pages: [pages, WALKS * 2] }))
    for (const walk of walks) {
      const columns = pick([
        [],
        [{ key: parts.n, direction: 'asc' }],
        [{ key: parts.s, direction: 'desc', nulls: 'last' }],
        [
          { key: parts.s, direction: 'asc', nulls: 'first' },
          { key: parts.r, direction: 'desc' },
        ],
      ] as ReadonlyArray<ReadonlyArray<Any>>)
      const own = pick([
        [{ key: held.at, direction: 'asc' }],
        [
          { key: held.at, direction: 'desc' },
          { key: parts.t, direction: 'asc' },
        ],
        columns,
      ] as ReadonlyArray<ReadonlyArray<Any>>)
      const Db: Any = bind(Domain, {
        Part: { table: parts },
        Owner: {
          table: owners,
          relations: {
            parts: { foreignKey: parts.owner, orderBy: columns },
            holds: {
              through: held,
              localColumn: held.owner,
              foreignColumn: held.part,
              orderBy: own,
            },
          },
        },
      } as Any)
      for (const table of ['parts', 'owners', 'held']) await store.run(`delete from ${table}`)
      for (const owner of ['o1', 'o2', 'o3']) {
        await store.run('insert into owners values ($1)', [owner])
      }
      for (const id of ids) {
        await insert(store, drawRow(draw, id), pick(['o1', 'o1', 'o2', null]))
        for (const owner of ['o1', 'o2', 'o3']) {
          if (next() < 0.5) {
            const at = pick([null, 0, 1, 2, 3])
            await store.run('insert into held values ($1, $2, $3)', [owner, id, at])
          }
        }
      }
      const field = pick(['parts', 'holds', 'holds'])
      const owner = pick(['o1', 'o2'])
      const back = next() < 0.35
      const read = async (window: Any): Promise<Any> => {
        const answer = await Effect.runPromise(
          source<undefined>(Db.Owner)
            .read({
              ids: [owner],
              fields: [field],
              principal: undefined,
              ...(window === undefined ? {} : { windows: { [field]: window } }),
            })
            .pipe(Effect.result, Effect.provide(store.layer)),
        )
        return answer._tag === 'Success' ? answer.success[0]?.values[field] : String(answer.failure)
      }
      const whole: ReadonlyArray<string> = await read(undefined)
      const joined: Array<string> = []
      let last: Any
      do {
        last = await read({
          [back ? 'last' : 'first']: pick([1, 2, 3]),
          ...(last === undefined
            ? {}
            : { [back ? 'before' : 'after']: back ? joined[0] : joined.at(-1) }),
        })
        pages++
        if (typeof last === 'string') break
        if (back) joined.unshift(...last.refs)
        else joined.push(...last.refs)
      } while (joined.length <= ids.length && (back ? last.hasPrevious : last.hasNext))
      if (JSON.stringify(joined) === JSON.stringify(whole)) continue
      found.push(
        `seed ${SEED} ${name} walk ${walk}: ${owner}.${field} ${back ? 'back' : 'on'}, ordered by ${(field === 'parts' ? columns : own).map((each: Any) => `${each.key.name} ${each.direction}`)}\n  whole ${JSON.stringify(whole)}\n  pages ${JSON.stringify(joined)} ${typeof last === 'string' ? last : ''}`,
      )
    }
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`,
    ).toBe('')
    expect(walks.short()).toEqual([])
  }, 600_000)
})

/**
 * Columns that hold more than the value read of them: rows apart by less than JavaScript's
 * `Date` or number tells. The reference is the column's own text, ordered as Postgres orders it.
 */
const Fine = Entity.define(
  'Fine',
  Schema.Struct({ id: Schema.String, at: Schema.Date, much: Schema.Finite, big: Schema.Finite }),
)
const fine = pgTable('fine', {
  id: pgText('id').primaryKey(),
  at: timestamp('at', { precision: 6, withTimezone: true, mode: 'date' }).notNull(),
  much: numeric('much', { mode: 'number' }).notNull(),
  big: bigint('big', { mode: 'number' }).notNull(),
})
describe('Postgres', () => {
  it.each([[['at']], [['much']], [['big']], [['at', 'big']], [['big', 'much', 'at']]] as const)(
    'rows apart by less than JavaScript tells are each listed once, ordered by %s',
    async by => {
      const { pick, next } = drawer(SEED + by.join().length)
      await pglite.exec('drop table if exists fine')
      await pglite.exec(
        'create table fine (id text primary key, at timestamptz(6) not null, much numeric not null, big bigint not null)',
      )
      const Db = bind({ Fine }, { Fine: { table: fine } })
      const found: Array<string> = []
      let close = 0
      const walks = walkUntil(WALKS / 2, () => ({ 'rows apart by little': [close, WALKS / 6] }))
      for (const walk of walks) {
        await pglite.exec('delete from fine')
        const count = pick([2, 5, 9])
        for (const id of ids.slice(0, count))
          await pglite.query('insert into fine values ($1, $2, $3, $4)', [
            id,
            `2026-01-01T00:00:00.00${pick([0, 1])}00${pick([0, 1, 2])}Z`,
            `0.1000000000000000000${pick([0, 1, 2])}`,
            `900719925474099${pick([2, 3, 4])}`,
          ])
        const terms = by.map(column => ({ column, direction: pick(['asc', 'desc'] as const) }))
        const whole = await pglite.query<{ id: string; held: string }>(
          `select id, concat_ws(' ', ${by.map(column => `${column}::text`).join()}) as held from fine order by ${terms.map(each => `${each.column} ${each.direction}`).join()}, id collate "C" asc`,
        )
        const want = whole.rows.map(({ id }) => id)
        if (new Set(whole.rows.map(({ held }) => held)).size > 1) close++
        const listed = Query.define('Fines', { n: Schema.Int }, () =>
          Relational.from(Fine).pipe(
            Relational.orderBy(
              ...(terms.map(each => Order[each.direction](Fine.fields[each.column])) as Any),
            ),
          ),
        )
        const run = query<undefined, { readonly n: number }>(listed, { entity: Db.Fine })
        const back = next() < 0.35
        const got: Array<string> = []
        let cursor: string | undefined
        // One page a row and one more: a walk that goes round ends here.
        for (let page = 0; page <= count; page++) {
          const answer = await Effect.runPromise(
            run
              .run({
                input: { n: 0 },
                principal: undefined,
                window: {
                  [back ? 'last' : 'first']: pick([1, 1, 2]),
                  ...(cursor === undefined ? {} : { [back ? 'before' : 'after']: cursor }),
                },
              })
              .pipe(Effect.provide(databaseLayer(drizzlePg({ client: pglite })))),
          )
          const edges = answer.edges.map(({ id }) => id)
          got.push(...(back ? edges.reverse() : edges))
          const boundary = back ? answer.start : answer.end
          if (boundary._tag !== 'Cursor') break
          cursor = boundary.cursor
        }
        const wanted = back ? want.reverse() : want
        if (JSON.stringify(got) !== JSON.stringify(wanted))
          found.push(
            `seed ${SEED} walk ${walk}: ${terms.map(each => `${each.column} ${each.direction}`).join()} ${back ? 'back' : 'on'}\n  want ${wanted.join(' ')}\n  got  ${got.join(' ')}\n  rows ${JSON.stringify(whole.rows)}`,
          )
      }
      expect(walks.short()).toEqual([])
      expect(found.length === 0 ? '' : `${found.length} faults\n${found[0]}`).toBe('')
    },
    120_000,
  )
})
