/**
 * Torture: what a reader may not see changes nothing they are told. Each round
 * draws a domain (which rows a rule hides, how a field is withheld) and two
 * databases a reader could not tell apart: the same rows as far as they may
 * see, with withheld fields, hidden rows and links to hidden rows drawn
 * again. Every read, page, count, query, cursor and write is then sent to both,
 * and the two answers are one text, refusals included. So a hidden value, or
 * that a hidden row is there, shows in no answer, order, count or cursor.
 *
 * A live subscription is held to the same: it is sent the same at the same
 * tick, and so nothing where only what is hidden changed.
 *
 * No expectation here says what an answer should be: refusals are counted, so
 * that a pair alike because both failed is seen, and an internal error is a fault.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * rounds. Broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/torture-hidden.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { appendFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { and, gt, isNull, lt, or } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  integer as pgInteger,
  pgTable,
  primaryKey as pgPrimaryKey,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Fiber, Layer, Logger, Schema, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { Derived, Entity, Expr, Order, Relation, Write } from 'foldkit-entity'
import { Mutation, Query, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { walkUntil } from '../../metakit/test/support/walkUntil.js'
import {
  bind,
  databaseLayer,
  pollLive,
  query,
  rowChangeLog,
  rowLog,
  source,
  writer,
  type DrizzleDatabase,
} from '../src/index.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()

const asked = process.env['SQL_TORTURE_SEED']
const SEED =
  asked === undefined
    ? 20261225
    : asked === 'random'
      ? Math.floor(Math.random() * 2 ** 31)
      : Number(asked)
const ROUNDS = Math.round(60 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
const ASKS = 40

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

const ids = ['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6'] as const
const rules = ['all', 'n', 'h', 'h or none'] as const
type Rule = (typeof rules)[number]
const withholds = ['authorize', 'filter', 'fields'] as const
interface Plan {
  readonly Aa: Rule
  readonly Bb: Rule
  readonly withheld: (typeof withholds)[number]
}
interface Row {
  readonly id: string
  readonly n: number
  readonly t: string | null
  /** The field withheld from everyone. */
  readonly h: number | null
  /** Of a Bb, the Aa it points at. */
  readonly a: string | null
}
interface World {
  readonly Aa: ReadonlyArray<Row>
  readonly Bb: ReadonlyArray<Row>
  /** Which Aa is joined to which Bb, through a table of their own. */
  readonly joins: ReadonlyArray<readonly [string, string]>
}

const seen = (rule: Rule, { n, h }: Row): boolean =>
  rule === 'all' || (rule === 'n' ? n < 3 : h === null ? rule === 'h or none' : h > 500)

const drawRow = ({ pick }: Draw, id: string): Row => ({
  id,
  n: pick([0, 1, 2, 3, 4]),
  t: pick(['a', 'B', 'b', 'é', '', null]),
  h: pick([null, 101, 202, 303, 606, 707, 808]),
  a: pick([null, ...ids, 'nowhere']),
})
/** A row the rule shows, or hides, as asked; none where it can do neither. */
const drawSuch = (draw: Draw, rule: Rule, id: string, shown: boolean): ReadonlyArray<Row> => {
  for (let tries = 0; tries < 60; tries++) {
    const row = drawRow(draw, id)
    if (seen(rule, row) === shown) return [row]
  }
  return []
}

const drawWorld = (draw: Draw, plan: Plan): World => {
  const rows = (rule: Rule) =>
    ids.flatMap(id => (draw.next() < 0.2 ? [] : drawSuch(draw, rule, id, draw.next() < 0.65)))
  return {
    Aa: rows(plan.Aa),
    Bb: rows(plan.Bb),
    joins: ids.flatMap(a => ids.flatMap(b => (draw.next() < 0.25 ? [[a, b] as const] : []))),
  }
}

/** Another world its reader sees the same of. */
const twinOf = (draw: Draw, plan: Plan, world: World): World => {
  const shownIds = (rule: Rule, rows: ReadonlyArray<Row>) =>
    new Set(rows.filter(row => seen(rule, row)).map(({ id }) => id))
  const Aa = shownIds(plan.Aa, world.Aa)
  const Bb = shownIds(plan.Bb, world.Bb)
  const again = (rule: Rule, rows: ReadonlyArray<Row>, shown: ReadonlySet<string>) =>
    ids.flatMap((id): ReadonlyArray<Row> => {
      const row = rows.find(each => each.id === id)
      if (row === undefined || !shown.has(id))
        return draw.next() < 0.4 ? [] : drawSuch(draw, rule, id, false)
      const hidden = [null, 101, 202, 303, 606, 707, 808].filter(h => seen(rule, { ...row, h }))
      // Under a rule, a link to a row that is hidden or not there reads as none; without one it is shown.
      const lost = [null, 'nowhere', ...ids.filter(each => !Aa.has(each))]
      return [
        {
          ...row,
          h: draw.pick(hidden),
          a: plan.Aa === 'all' || (row.a !== null && Aa.has(row.a)) ? row.a : draw.pick(lost),
        },
      ]
    })
  return {
    Aa: again(plan.Aa, world.Aa, Aa),
    Bb: again(plan.Bb, world.Bb, Bb),
    joins: ids.flatMap(a =>
      ids.flatMap(b => {
        const there = world.joins.some(([x, y]) => x === a && y === b)
        const kept = Aa.has(a) && Bb.has(b) ? there : draw.next() < 0.25
        return kept ? [[a, b] as const] : []
      }),
    ),
  }
}

const Fields = {
  id: Schema.String,
  n: Schema.Int,
  t: Schema.NullOr(Schema.String),
  h: Schema.NullOr(Schema.Int),
}
const base = {
  Aa: Entity.define('Aa', Schema.Struct(Fields)),
  Bb: Entity.define('Bb', Schema.Struct(Fields)),
}
const linked = Entity.relate(base, {
  Aa: { bs: Relation.many(base.Bb), joined: Relation.many(base.Bb) },
  Bb: { a: Relation.one(base.Aa, { optional: true }) },
})
const Domain = {
  Aa: linked.Aa.pipe(
    Entity.derived({
      count: Derived.make(Schema.Number),
      joinedCount: Derived.make(Schema.Number),
      pointing: Derived.count(linked.Bb.relations.a),
    }),
  ),
  Bb: linked.Bb,
}
const { Aa, Bb } = Domain

const Lists = [
  Query.define('A by text', { n: Schema.Int }, () =>
    Query.from(Aa).pipe(Query.orderBy(Order.asc(Aa.fields.t), Order.desc(Aa.fields.n))),
  ),
  Query.define('B by number', { n: Schema.Int }, () =>
    Query.from(Bb).pipe(Query.orderBy(Order.desc(Bb.fields.n))),
  ),
  Query.define('A something points at', { n: Schema.Int }, ({ input }) =>
    Query.from(Aa).pipe(
      Query.where(Expr.exists(Bb.relations.a, Expr.lte(Bb.fields.n, input.n))),
      Query.orderBy(Order.asc(Aa.fields.id)),
    ),
  ),
  Query.define('A nothing points at', { n: Schema.Int }, () =>
    Query.from(Aa).pipe(
      Query.where(Expr.not(Expr.exists(Bb.relations.a, Expr.gte(Bb.fields.n, 0)))),
      Query.orderBy(Order.asc(Aa.fields.id)),
    ),
  ),
  Query.define('B by what it points at', { n: Schema.Int }, ({ input }) =>
    Query.from(Bb).pipe(
      Query.where(Expr.gte(Expr.path(Bb.relations.a, Aa.fields.n), input.n)),
      Query.orderBy(Order.asc(Bb.fields.t)),
    ),
  ),
  Query.define('B pointing nowhere', { n: Schema.Int }, () =>
    Query.from(Bb).pipe(
      Query.where(Expr.isNull(Bb.relations.a)),
      Query.orderBy(Order.asc(Bb.fields.id)),
    ),
  ),
  Query.define('B by what is withheld', { n: Schema.Int }, () =>
    Query.from(Bb).pipe(Query.orderBy(Order.asc(Bb.fields.h))),
  ),
] as const

const Writes = [
  Mutation.write(
    'number',
    Write.update(Entity.input(Bb, Schema.Struct({ id: Schema.String, n: Schema.Int })), {
      id: 'id',
    }),
  ),
  Mutation.write(
    'number where few',
    Write.update(Entity.input(Bb, Schema.Struct({ id: Schema.String, n: Schema.Int })), {
      id: 'id',
      when: () => Expr.lt(Bb.fields.n, 2),
    }),
  ),
  Mutation.write(
    'withheld',
    Write.update(
      Entity.input(Bb, Schema.Struct({ id: Schema.String, h: Schema.NullOr(Schema.Int) })),
      { id: 'id' },
    ),
  ),
] as const

const liteRow = {
  id: text('id').primaryKey(),
  n: integer('n').notNull(),
  t: text('t'),
  h: integer('h'),
  a: text('a'),
}
const lite = {
  Aa: sqliteTable('Aa', liteRow),
  Bb: sqliteTable('Bb', liteRow),
  joins: sqliteTable('joins', { a: text('a').notNull(), b: text('b').notNull() }, table => [
    primaryKey({ columns: [table.a, table.b] }),
  ]),
}
const pgRow = {
  id: pgText('id').primaryKey(),
  n: pgInteger('n').notNull(),
  t: pgText('t'),
  h: pgInteger('h'),
  a: pgText('a'),
}
const pg = {
  Aa: pgTable('Aa', pgRow),
  Bb: pgTable('Bb', pgRow),
  joins: pgTable('joins', { a: pgText('a').notNull(), b: pgText('b').notNull() }, table => [
    pgPrimaryKey({ columns: [table.a, table.b] }),
  ]),
}

/** The order of this list tells the withheld field: a reader who may not read it is refused the list. */
const TELLING = 'B by what is withheld'
/** Where no source serves the field, a server with that list is not made: the walk goes on without it. */
const listsOf = (plan: Plan) =>
  Lists.filter(({ name }) => name !== TELLING || plan.withheld !== 'fields')

const quiet = Logger.layer([])
/** `live` mounts what a subscriber is sent by: every row read again each tick, or those a log names. */
const handlersOf = (
  tables: typeof lite | typeof pg,
  plan: Plan,
  live?: 'polled' | 'logged',
  lists: ReadonlyArray<(typeof Lists)[number]> = listsOf(plan),
) => {
  const { Aa: aas, Bb: bbs, joins } = tables as typeof lite
  const visible = (rule: Rule, table: typeof aas | typeof bbs) =>
    rule === 'all'
      ? {}
      : {
          visible: () =>
            rule === 'n'
              ? lt(table.n, 3)
              : rule === 'h'
                ? gt(table.h, 500)
                : or(isNull(table.h), and(gt(table.h, 500))),
        }
  const Db = bind(Domain, {
    Aa: {
      table: aas,
      relations: {
        bs: { foreignKey: bbs.a },
        joined: { through: joins, localColumn: joins.a, foreignColumn: joins.b },
      },
      derived: { count: { relation: 'bs' }, joinedCount: { relation: 'joined' } },
      ...visible(plan.Aa, aas),
    },
    Bb: { table: bbs, relations: { a: { field: bbs.a } }, ...visible(plan.Bb, bbs) },
  })
  const served = (binding: typeof Db.Aa | typeof Db.Bb) => {
    const without = (fields: ReadonlyArray<string>) => fields.filter(field => field !== 'h')
    if (plan.withheld === 'authorize')
      return source<undefined>(binding, { authorize: (_, fields) => without(fields) })
    if (plan.withheld === 'filter')
      return source<undefined>(binding, {
        filter: (_, fields) =>
          Effect.succeed({
            fields,
            hides: ['h'],
            apply: record => ({
              ...record,
              values: Object.fromEntries(
                Object.entries(record.values).filter(([field]) => field !== 'h'),
              ),
            }),
          }),
      })
    const whole = source<undefined>(binding)
    return { ...whole, fields: new Set(without([...(whole.fields ?? [])])) }
  }
  const entities = [Db.Aa, Db.Bb].map(served)
  return RemoteServer.handlers(
    RemoteServer.make<undefined, DrizzleDatabase>({
      entities,
      live:
        live === undefined
          ? []
          : entities.map((each, at) =>
              pollLive(each, {
                every: '1 second',
                ...(live === 'logged' ? { changes: rowLog(at === 0 ? Db.Aa : Db.Bb) } : {}),
              }),
            ),
      queries: lists.map(list =>
        query<undefined, { readonly n: number }>(list, {
          entity: list.Result.entity === 'Aa' ? Db.Aa : Db.Bb,
        }),
      ),
      mutations: Writes.map(write => RemoteServer.write(write, writer<undefined>(Db.Bb))),
    }),
    undefined,
  )
}

type Handlers = ReturnType<typeof handlersOf>
interface Asked {
  readonly kind: string
  readonly text: string
  readonly send: (handlers: Handlers) => Effect.Effect<unknown, unknown, DrizzleDatabase>
}

const drawAsk = (
  draw: Draw,
  plan: Plan,
  world: World,
  cursors: ReadonlyMap<string, ReadonlyArray<string>>,
  turn: number,
): Asked => {
  const { pick, next } = draw
  const some = (fields: ReadonlyArray<string>) => fields.filter(() => next() < 0.6)
  const roll = next()
  if (roll < 0.45) {
    const requests = Array.from({ length: pick([1, 1, 2, 3]) }, () => {
      const entity = pick(['Aa', 'Bb'] as const)
      const fields = some(
        entity === 'Aa'
          ? ['n', 't', 'h', 'bs', 'joined', 'count', 'joinedCount', 'pointing']
          : ['n', 't', 'h', 'a'],
      )
      const windows = Object.fromEntries(
        ['bs', 'joined']
          .filter(field => fields.includes(field) && next() < 0.7)
          .map(field => [
            field,
            {
              [pick(['first', 'first', 'last'])]: pick([1, 2, 3]),
              ...(next() < 0.5 ? { after: `Bb:${pick(ids)}` } : {}),
            },
          ]),
      )
      return { entity, id: pick(ids), fields: fields.length === 0 ? ['h'] : fields, windows }
    })
    return {
      kind: requests.some(({ windows }) => Object.keys(windows).length > 0) ? 'page' : 'read',
      text: JSON.stringify(requests),
      send: handlers =>
        handlers.FoldkitRemoteRead({ version: REMOTE_PROTOCOL_VERSION, requests } as never),
    }
  }
  if (roll < 0.85) {
    const list = pick(listsOf(plan))
    const back = next() < 0.3
    const from = next()
    const at =
      from < 0.35
        ? undefined
        : from < 0.7
          ? pick(cursors.get(list.name) ?? [''])
          : from < 0.85
            ? pick(ids)
            : `k:${JSON.stringify({ id: pick(ids) })}`
    const payload = {
      query: list.name,
      input: { n: pick([0, 1, 2, 3]) },
      window: {
        [back ? 'last' : 'first']: pick([1, 2, 3, 10]),
        ...(at === undefined || at === '' ? {} : { [back ? 'before' : 'after']: at }),
      },
      ...(next() < 0.4 ? { select: { entity: list.Result.entity, fields: ['id', 'n', 'h'] } } : {}),
    }
    return {
      kind: `query ${list.name}`,
      text: JSON.stringify(payload),
      send: handlers => handlers.FoldkitRemoteQuery(payload as never),
    }
  }
  // Which rows may be written is a guard's to say: here, only those the writer sees.
  const row = pick(world.Bb.filter(each => seen(plan.Bb, each)))
  const write = pick(plan.Bb === 'all' || plan.Bb === 'n' ? Writes : Writes.slice(0, 2))
  const payload = {
    requestId: `r${turn}`,
    mutation: write.name,
    input: {
      id: row?.id ?? 'nowhere',
      ...(write.name === 'withheld' ? { h: pick([909, null]) } : { n: pick([0, 1, 2]) }),
    },
  }
  return {
    kind: `write ${write.name}`,
    text: JSON.stringify(payload),
    send: handlers => handlers.FoldkitRemoteMutate(payload as never),
  }
}

/** Two databases of one dialect, and how to fill each. */
type Pair = readonly [Side, Side]
interface Side {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly exec: (statement: string) => Promise<unknown>
}
const literal = (value: string | number | null) =>
  value === null ? 'NULL' : typeof value === 'number' ? String(value) : `'${value}'`
const createdBy = ['Aa', 'Bb'].map(
  name =>
    `CREATE TABLE "${name}" (id text primary key, n integer not null, t text, h integer, a text)`,
)
const fill = async ({ exec }: Side, world: World) => {
  for (const name of ['Aa', 'Bb', 'joins']) await exec(`DELETE FROM "${name}"`)
  for (const name of ['Aa', 'Bb'] as const) {
    for (const { id, n, t, h, a } of world[name]) {
      await exec(`INSERT INTO "${name}" VALUES (${[id, n, t, h, a].map(literal).join(', ')})`)
    }
  }
  for (const [a, b] of world.joins) await exec(`INSERT INTO joins VALUES ('${a}', '${b}')`)
}

const opened: Array<PGlite> = []
const stores: ReadonlyArray<readonly [string, typeof lite | typeof pg, () => Promise<Side>]> = [
  [
    'SQLite',
    lite,
    async () => {
      const database = new DatabaseSync(':memory:')
      return {
        layer: databaseLayer(drizzle({ client: database })),
        exec: async statement => database.exec(statement),
      }
    },
  ],
  [
    'Postgres',
    pg,
    async () => {
      const client = await postgresOnDemand()
      opened.push(client)
      return {
        layer: databaseLayer(drizzlePg({ client })),
        exec: statement => client.exec(statement),
      }
    },
  ],
]
afterAll(() => Promise.all(opened.map(client => client.close())))

/** An answer as text: the order of what it holds is part of it. */
const answerOf = async (ask: Pick<Asked, 'send'>, handlers: Handlers, { layer }: Side) => {
  const result = await Effect.runPromise(
    ask.send(handlers).pipe(Effect.result, Effect.provide(layer), Effect.provide(quiet)),
  )
  const said = (result._tag === 'Success' ? result.success : result.failure) as Any
  return JSON.stringify(said)
}

const plain = (id: string, n: number, a: string | null = null): Row => ({
  id,
  n,
  t: null,
  h: null,
  a,
})
const hiding: Plan = { Aa: 'n', Bb: 'all', withheld: 'authorize' }
/** The smallest pair for each fault found: two worlds one reader sees the same of, and what tells them apart. */
interface Pair_ {
  readonly fault: string
  readonly worlds: readonly [World, World]
  readonly send: Asked['send']
}
const repaired: ReadonlyArray<Pair_> = [
  {
    fault: 'a body asking whether a link is set is told nothing of a hidden row',
    worlds: [
      { Aa: [plain('x0', 4)], Bb: [plain('x1', 0, 'x0')], joins: [] },
      { Aa: [plain('x0', 4)], Bb: [plain('x1', 0)], joins: [] },
    ],
    send: handlers =>
      handlers.FoldkitRemoteQuery({
        query: 'B pointing nowhere',
        input: { n: 0 },
        window: { first: 1 },
      }),
  },
  {
    fault: 'a list ordered by a field its reader may not read tells nothing of that order',
    worlds: [
      {
        Aa: [],
        Bb: [
          { ...plain('x0', 0), h: 101 },
          { ...plain('x1', 0), h: 202 },
        ],
        joins: [],
      },
      {
        Aa: [],
        Bb: [
          { ...plain('x0', 0), h: 202 },
          { ...plain('x1', 0), h: 101 },
        ],
        joins: [],
      },
    ],
    send: handlers =>
      handlers.FoldkitRemoteQuery({
        query: 'B by what is withheld',
        input: { n: 0 },
        window: { first: 1 },
      }),
  },
]

describe.each(stores)('%s', (name, tables, open) => {
  let sides: Pair
  beforeAll(async () => {
    sides = [await open(), await open()]
    for (const { exec } of sides) {
      for (const statement of [
        ...createdBy,
        'CREATE TABLE joins (a text not null, b text not null, primary key (a, b))',
      ])
        await exec(statement)
    }
  }, 60_000)

  const alike = async ({ worlds, send }: Pair_) => {
    await fill(sides[0], worlds[0])
    await fill(sides[1], worlds[1])
    const handlers = handlersOf(tables, hiding)
    expect(await answerOf({ send }, handlers, sides[0])).toBe(
      await answerOf({ send }, handlers, sides[1]),
    )
  }
  it.each(repaired)('$fault', pair => alike(pair))

  it('is not made with a list ordered by a field no source serves', () => {
    const plan: Plan = { Aa: 'all', Bb: 'all', withheld: 'fields' }
    expect(() => handlersOf(tables, plan)).not.toThrow()
    expect(() => handlersOf(tables, plan, undefined, Lists)).toThrow(
      /"B by what is withheld" orders by Bb\.h, which no source of this server serves/,
    )
  })

  it('answers alike over two databases a reader sees the same of', async () => {
    const draw = drawer(SEED + name.length)
    const counts: Record<string, number> = {}
    const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1)
    const found: Array<string> = []
    const walk = walkUntil(ROUNDS, () =>
      Object.fromEntries(
        (
          [
            ['read', 150],
            ['page', 80],
            ['page: Relation … cursor no longer resolves', 20],
            ...Lists.filter(({ name }) => name !== TELLING).map(
              list => [`query ${list.name}`, 5] as const,
            ),
            ...Lists.filter(({ name }) => name !== TELLING).map(
              list =>
                [`query ${list.name}: The query cursor no longer resolves to a row`, 1] as const,
            ),
            [`query ${TELLING}: Forbidden`, 5],
            ['write number', 30],
            ['write number where few: Unmet', 10],
            ['write withheld', 10],
          ] as const
        ).map(([kind, least]) => [kind, [counts[kind] ?? 0, least]]),
      ),
    )
    for (const round of walk) {
      const plan: Plan = {
        Aa: draw.pick(rules),
        Bb: draw.pick(rules),
        withheld: draw.pick(withholds),
      }
      const world = drawWorld(draw, plan)
      const twin = twinOf(draw, plan, world)
      await fill(sides[0], world)
      await fill(sides[1], twin)
      const handlers = handlersOf(tables, plan)
      const cursors = new Map<string, Array<string>>()
      for (let turn = 0; turn < ASKS; turn++) {
        const ask = drawAsk(draw, plan, world, cursors, turn)
        const [one, two] = await Promise.all(sides.map(side => answerOf(ask, handlers, side)))
        const said = JSON.parse(one!) as Any
        const failed = said._tag !== undefined
        count(
          `${ask.kind}${failed ? `: ${said.refusal?._tag ?? said.message.replace(/"[^"]*"/g, '…')}` : ''}`,
        )
        for (const edge of [said.start, said.end]) {
          if (ask.kind.startsWith('query') && typeof edge?.cursor === 'string') {
            const query = ask.kind.slice('query '.length)
            cursors.set(query, [...(cursors.get(query) ?? []), edge.cursor])
          }
        }
        if (one === two && !one!.includes('Internal error') && !one!.includes('incident')) continue
        found.push(
          [
            `seed ${SEED} ${name} round ${round}: ${JSON.stringify(plan)}`,
            `asked  ${ask.kind} ${ask.text}`,
            `one    ${one!.slice(0, 500)}`,
            `two    ${two!.slice(0, 500)}`,
            `world  ${JSON.stringify(world)}`,
            `twin   ${JSON.stringify(twin)}`,
          ].join('\n  '),
        )
        break
      }
    }
    const file = process.env['SQL_TORTURE_REPORT']
    if (file !== undefined)
      appendFileSync(file, `${JSON.stringify({ file: 'hidden', name, seed: SEED, counts })}\n`)
    expect(walk.short()).toEqual([])
    expect(
      found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 6).join('\n')}`,
    ).toBe('')
  }, 600_000)
})

/** Writes only the rows that differ, so a row log names those and no other. */
const turnInto = async ({ exec }: Side, from: World, to: World) => {
  for (const name of ['Aa', 'Bb'] as const) {
    for (const id of ids) {
      const [was, is] = [from, to].map(world => world[name].find(row => row.id === id))
      if (JSON.stringify(was) === JSON.stringify(is)) continue
      if (is === undefined) await exec(`DELETE FROM "${name}" WHERE id = '${id}'`)
      else if (was === undefined)
        await exec(
          `INSERT INTO "${name}" VALUES (${[is.id, is.n, is.t, is.h, is.a].map(literal).join(', ')})`,
        )
      else
        await exec(
          `UPDATE "${name}" SET n = ${is.n}, t = ${literal(is.t)}, h = ${literal(is.h)}, a = ${literal(is.a)} WHERE id = '${id}'`,
        )
    }
  }
}

describe('a live subscription', () => {
  it.each(['polled', 'logged'] as const)(
    '%s: is sent the same, at the same tick, whatever changes out of its sight',
    async live => {
      const draw = drawer(SEED + live.length)
      const { pick, next } = draw
      let quietTicks = 0
      let sentTicks = 0
      const found: Array<string> = []
      const walk = walkUntil(ROUNDS, () => ({
        'quiet ticks': [quietTicks, ROUNDS],
        'ticks that send': [sentTicks, ROUNDS / 2],
      }))
      for (const round of walk) {
        const plan: Plan = { Aa: pick(rules), Bb: pick(rules), withheld: pick(withholds) }
        // Each step changes what the reader sees, or nothing of it.
        const worlds = [drawWorld(draw, plan)]
        for (let step = 0; step < 5; step++) {
          const last = worlds.at(-1)!
          const other = drawWorld(draw, plan)
          const kept = { Aa: pick(ids), Bb: pick(ids) }
          const moved = (name: 'Aa' | 'Bb') => [
            ...last[name].filter(({ id }) => id !== kept[name]),
            ...other[name].filter(({ id }) => id === kept[name]),
          ]
          worlds.push(next() < 0.5 ? last : { ...last, Aa: moved('Aa'), Bb: moved('Bb') })
        }
        const twins = worlds.map(world => twinOf(draw, plan, world))
        const requirements = ids
          .filter(() => next() < 0.5)
          .map(id => {
            const entity = pick(['Aa', 'Bb'] as const)
            // A log names its own table's rows: what another table changes waits for one, on any reader's side.
            const others =
              live === 'polled' ? (entity === 'Aa' ? ['count', 'pointing'] : ['a']) : []
            return { entity, id, fields: ['n', 't', 'h', ...others] }
          })
        const queries = Lists.filter(
          list =>
            list.name !== TELLING &&
            (live === 'polled' || ['A by text', 'B by number'].includes(list.name)) &&
            next() < 0.5,
        ).map(list => ({
          query: list.name,
          input: { n: 2 },
          window: { first: pick([2, 10]) },
          select: { entity: list.Result.entity, fields: ['id', 'n', 'h'] },
        }))
        const watch = (steps: ReadonlyArray<World>): Promise<ReadonlyArray<string>> => {
          const database = new DatabaseSync(':memory:')
          const side: Side = {
            layer: databaseLayer(drizzle({ client: database })),
            exec: async statement => database.exec(statement),
          }
          // Two Entities' sources send side by side: what each sends is compared in its order.
          const told = (tick: ReadonlyArray<Any>) =>
            JSON.stringify(
              ['Aa', 'Bb'].map(name =>
                tick
                  .filter(({ entity, connection }) =>
                    entity === undefined ? connection?.[0] === name[0] : entity === name,
                  )
                  .map(({ cursor: _, ...change }) => change),
              ),
            )
          const settled = Effect.gen(function* () {
            for (let at = 0; at < 20; at++) {
              yield* Effect.promise(() => new Promise(done => setImmediate(done)))
              for (let turn = 0; turn < 10; turn++) yield* Effect.yieldNow
            }
          })
          return Effect.runPromise(
            Effect.gen(function* () {
              for (const statement of [
                ...createdBy,
                'CREATE TABLE joins (a text not null, b text not null, primary key (a, b))',
              ])
                database.exec(statement)
              yield* Effect.promise(() => fill(side, steps[0]!))
              for (const binding of [lite.Aa, lite.Bb]) {
                const Db = bind(
                  { Row: Entity.define('Row', Schema.Struct(Fields)) },
                  { Row: { table: binding } },
                )
                for (const statement of rowChangeLog(Db.Row)) database.exec(statement)
              }
              const sent: Array<string> = []
              let tick: Array<Any> = []
              const ended: Array<string> = []
              const fiber = yield* handlersOf(lite, plan, live)
                .FoldkitRemoteLive({
                  version: REMOTE_PROTOCOL_VERSION,
                  requirements,
                  queries,
                  after: 0,
                } as never)
                .pipe(
                  Stream.runForEach(change => Effect.sync(() => void tick.push(change))),
                  Effect.catch(error => Effect.sync(() => void ended.push(JSON.stringify(error)))),
                  Effect.forkChild,
                )
              yield* settled
              sent.push(told(tick))
              for (const [at, step] of steps.slice(1).entries()) {
                tick = []
                yield* Effect.promise(() => turnInto(side, steps[at]!, step))
                yield* TestClock.adjust('1 second')
                yield* settled
                sent.push(told(tick))
              }
              yield* Fiber.interrupt(fiber)
              expect(ended).toEqual([])
              return sent
            }).pipe(Effect.provide(Layer.mergeAll(side.layer, TestClock.layer(), quiet))),
          ).finally(() => database.close())
        }
        const [one, two] = [await watch(worlds), await watch(twins)]
        for (const each of one.slice(1)) each === '[[],[]]' ? quietTicks++ : sentTicks++
        const at = one.findIndex((each, tick) => each !== two[tick])
        if (at === -1) continue
        found.push(
          [
            `seed ${SEED} ${live} round ${round}, tick ${at}: ${JSON.stringify(plan)}`,
            `asked  ${JSON.stringify({ requirements, queries })}`,
            `one    ${one[at]}`,
            `two    ${two[at]}`,
            `worlds ${JSON.stringify(worlds.slice(Math.max(0, at - 1), at + 1))}`,
            `twins  ${JSON.stringify(twins.slice(Math.max(0, at - 1), at + 1))}`,
          ].join('\n  '),
        )
      }
      expect(
        found.length === 0 ? '' : `${found.length} faults\n${found.slice(0, 5).join('\n')}`,
      ).toBe('')
      expect(walk.short()).toEqual([])
    },
    600_000,
  )
})
