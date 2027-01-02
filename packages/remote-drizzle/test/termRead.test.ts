// @vitest-environment node
/**
 * Where a rule reads a column as another value than the column's own: what is
 * refused, and where; what an index still serves; the related rows a rule
 * reads; and what a write judges and stores. The uses of each type of column
 * are in `columnUse.test.ts`.
 * `pnpm mutate packages/remote-drizzle/test/columnUse.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Schema, type Layer } from 'effect'
import { Collation, Entity, Expr, Operators, Order, Relation, Write } from 'foldkit-entity'
import { Mutation, Query } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  bind,
  databaseLayer,
  DrizzleOperators,
  query,
  queryPlans,
  source,
  writer,
  type AnyEntityBinding,
  type DrizzleDatabase,
} from '../src/index.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()
const binary = { collation: Collation.binary }

describe('a column no rule can read as it is sent', () => {
  // Text of the session's own time zone, which a client compares as text.
  const text = Schema.NullOr(Schema.String)
  const toldAs = () =>
    Entity.define(
      'Told',
      Schema.Struct({ id: Schema.String, at: text, copy: text, revision: Schema.Int }),
    )
  const Told = toldAs()
  const Under = Entity.define('Under', Schema.Struct({ id: Schema.String }))
  const Domain = Entity.relate({ Told, Under }, { Under: { told: Relation.one(Told) } })
  const { at } = Domain.Told.fields
  const zoned = { withTimezone: true, mode: 'string' } as const
  const told = pg.pgTable('told', {
    id: pg.text('id').primaryKey(),
    at: pg.timestamp('at', zoned),
    copy: pg.timestamp('copy', zoned),
    revision: pg.integer('revision').notNull(),
  })
  const under = pg.pgTable('under', {
    id: pg.text('id').primaryKey(),
    told: pg.text('told').notNull(),
  })
  const Db = bind(Domain, {
    Told: { table: told },
    Under: { table: under, relations: { told: { field: under.told } } },
  })
  const both =
    /"at", and the column "at" is timestamp with time zone, .*mode: 'date'.*Schema\.DateFromString, or store UTC in a timestamp without a time zone/
  const tolds = Query.from(Domain.Told)
  const byId = Query.orderBy(Order.asc(Domain.Told.fields.id))
  const { told: link } = Domain.Under.relations

  it.each([
    ['a filter', Db.Told, tolds.pipe(Query.where(Expr.eq(at, 'x')), byId)],
    ['a comparison', Db.Told, tolds.pipe(Query.where(Expr.gt(at, 'x', binary)), byId)],
    ['an order under a collation', Db.Told, tolds.pipe(Query.orderBy(Order.asc(at, binary)))],
    [
      'a filter through a link',
      Db.Under,
      Query.from(Domain.Under).pipe(
        Query.where(Expr.eq(Expr.path(link, at), 'x')),
        Query.orderBy(Order.asc(Domain.Under.fields.id)),
      ),
    ],
  ] as ReadonlyArray<readonly [string, AnyEntityBinding, any]>)(
    'is refused in %s where the query is registered, with both ways out',
    (_, entity, body) => {
      const Asked = {
        ...Query.make('Asked', { Input: {}, Result: Query.connection(body.entity) }),
        body,
      }
      expect(() => query(Asked, { entity })).toThrow(both)
    },
  )

  it('is refused in a rule of who may see a row where the source is made', () => {
    const visible = Object.assign(() => undefined, {
      rules: (self: AnyEntityBinding) => [
        { name: 'Told.recent', body: tolds.pipe(Query.where(Expr.eq(at, 'x'))), over: self },
      ],
    })
    expect(() => source(bind({ Told }, { Told: { table: told, visible } }).Told)).toThrow(both)
  })

  it('is refused in an invariant and a precondition where the writer is made', () => {
    const Held = toldAs().pipe(
      Entity.invariant('late', ({ after }) => Expr.gt(after.at, 'x', binary), { message: 'Late' }),
    )
    expect(() => writer(bind({ Held }, { Held: { table: told } }).Held)).toThrow(both)
    const When = Mutation.write(
      'When',
      Write.update(Entity.input(Told, Schema.Struct({ id: Schema.String, copy: Schema.String })), {
        id: 'id',
        when: () => Expr.eq(Told.fields.at, 'x'),
      }),
    )
    const Alone = bind({ Told }, { Told: { table: told } })
    expect(() =>
      RemoteServer.make({
        entities: [],
        mutations: [RemoteServer.write(When, writer(Alone.Told))],
      }),
    ).toThrow(both)
  })

  it('is read, asked whether it is null, ordered as the database does, and copied', () => {
    expect(() => source(Db.Told)).not.toThrow()
    const Fine = Query.define('Fine', {}, () =>
      tolds.pipe(Query.where(Expr.isNotNull(at)), Query.orderBy(Order.desc(at))),
    )
    expect(() => query(Fine, { entity: Db.Told })).not.toThrow()
    const Copy = Mutation.write(
      'Copy',
      Write.update(Entity.input(Told, Schema.Struct({ id: Schema.String, revision: Schema.Int })), {
        id: 'id',
        expect: 'revision',
        compute: { copy: ({ row }) => row.at },
      }),
    )
    const Alone = bind({ Told }, { Told: { table: told } })
    expect(() =>
      RemoteServer.make({
        entities: [],
        mutations: [RemoteServer.write(Copy, writer(Alone.Told))],
      }),
    ).not.toThrow()
  })

  it('names the Schema that is sent as text for a Date that is not', () => {
    const Dated = Entity.define('Dated', Schema.Struct({ id: Schema.String, at: Schema.Date }))
    const dated = pg.pgTable('dated', {
      id: pg.text('id').primaryKey(),
      at: pg.timestamp('at').notNull(),
    })
    const Of = Query.define('Of', { at: Schema.Date }, ({ input }) =>
      Query.from(Dated).pipe(
        Query.where(Expr.eq(Dated.fields.at, input.at)),
        Query.orderBy(Order.asc(Dated.fields.id)),
      ),
    )
    expect(() => query(Of, { entity: bind({ Dated }, { Dated: { table: dated } }).Dated })).toThrow(
      /reads "at".*declare the field Schema\.DateFromString/,
    )
  })
})

/** A team's posts and members, on each database: ids are uuids and times are dates where it has them. */
const Post = Entity.define(
  'Post',
  Schema.Struct({
    id: Schema.String,
    owner: Schema.String,
    mood: Schema.String,
    at: Schema.DateFromString,
    until: Schema.DateFromString,
    revision: Schema.Int,
  }),
)
const Posts = Post.pipe(
  Entity.invariant('ends', ({ after }) => Expr.lte(after.at, after.until, binary), {
    message: 'Ends before it starts',
    path: ['until'],
  }),
)
const Fan = Entity.define('Fan', Schema.Struct({ id: Schema.String, user: Schema.String }))
const Related = Entity.relate({ Post: Posts, Fan }, { Fan: { post: Relation.one(Posts) } })
/** Text the database works out: the text it is given. */
const said = Expr.operator('test.said', { input: [Schema.String], output: Schema.String })
const operators = {
  memory: Operators.memory(Operators.implement(said, text => text)),
  sql: DrizzleOperators.make(
    DrizzleOperators.implement(said, ({ args: [text] }) => sql`(${text} || '')`),
  ),
}
const uuid = (n: number) => `a0eebc99-9c0b-4ef8-bb6d-${String(n).padStart(12, '0')}`
const mood = pg.pgEnum('mood', ['worst', 'best'])
const pgPosts = pg.pgTable('posts', {
  id: pg.uuid('id').primaryKey(),
  owner: pg.uuid('owner').notNull(),
  mood: mood('mood').notNull(),
  at: pg.timestamp('at', { withTimezone: true }).notNull(),
  until: pg.timestamp('until', { withTimezone: true }).notNull(),
  revision: pg.integer('revision').notNull(),
})
const pgFans = pg.pgTable('fans', {
  id: pg.uuid('id').primaryKey(),
  user: pg.uuid('user').notNull(),
  post: pg.uuid('post').notNull(),
})
const litePosts = lite.sqliteTable('posts', {
  id: lite.text('id').primaryKey(),
  owner: lite.text('owner').notNull(),
  mood: lite.text('mood').notNull(),
  at: lite.integer('at', { mode: 'timestamp_ms' }).notNull(),
  until: lite.integer('until', { mode: 'timestamp_ms' }).notNull(),
  revision: lite.integer('revision').notNull(),
})
const liteFans = lite.sqliteTable('fans', {
  id: lite.text('id').primaryKey(),
  user: lite.text('user').notNull(),
  post: lite.text('post').notNull(),
})
const indexes = `create index by_owner on posts (owner, id); create index by_mood on posts (mood, id);
  create index by_at on posts (at, id); create index by_user on fans ("user", post)`
const moment = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms)
const count = 40

const stores = {
  Postgres: {
    Db: bind(
      Related,
      {
        Post: { table: pgPosts },
        Fan: { table: pgFans, relations: { post: { field: pgFans.post } } },
      },
      { operators },
    ),
    open: async () => {
      const client = postgresOnDemand()
      await client.exec(`set timezone = 'Asia/Kolkata'; create type mood as enum ('worst', 'best');
        create table posts (id uuid primary key, owner uuid not null, mood mood not null, at timestamptz not null, until timestamptz not null, revision integer not null);
        create table fans (id uuid primary key, "user" uuid not null, post uuid not null); ${indexes};
        ${Array.from({ length: count }, (_, n) => `insert into posts values ('${uuid(n)}', '${uuid(n % 9)}', '${n % 9 === 0 ? 'best' : 'worst'}', '${moment(n).toISOString()}', '${moment(n + 9).toISOString()}', 1); insert into fans values ('${uuid(n)}', '${uuid(n % 8)}', '${uuid(n)}')`).join(';')};
        analyze`)
      return {
        layer: databaseLayer(drizzlePg({ client })),
        held: async (id: string) =>
          (
            await client.query<{ at: Date; until: Date }>(
              `select at, until from posts where id = '${id}'`,
            )
          ).rows.map(({ at, until }) => [at.getTime(), until.getTime()])[0],
        close: () => client.close(),
      }
    },
  },
  SQLite: {
    Db: bind(
      Related,
      {
        Post: { table: litePosts },
        Fan: { table: liteFans, relations: { post: { field: liteFans.post } } },
      },
      { operators },
    ),
    open: async () => {
      const client = new DatabaseSync(':memory:')
      client.exec(`create table posts (id text primary key not null, owner text not null, mood text not null, at integer not null, until integer not null, revision integer not null);
        create table fans (id text primary key not null, "user" text not null, post text not null); ${indexes};
        ${Array.from({ length: count }, (_, n) => `insert into posts values ('${uuid(n)}', '${uuid(n % 9)}', '${n % 9 === 0 ? 'best' : 'worst'}', ${moment(n).getTime()}, ${moment(n + 9).getTime()}, 1); insert into fans values ('${uuid(n)}', '${uuid(n % 8)}', '${uuid(n)}')`).join(';')};
        analyze`)
      return {
        layer: databaseLayer(drizzle({ client })),
        held: async (id: string) => {
          const row = client.prepare('select at, until from posts where id = ?').get(id)
          return row === undefined ? undefined : [Number(row.at), Number(row.until)]
        },
        close: async () => client.close(),
      }
    },
  },
}

describe.each(Object.entries(stores))('on %s', (name, { Db, open }) => {
  let opened: Awaited<ReturnType<typeof open>>
  let layer: Layer.Layer<DrizzleDatabase>
  beforeAll(async () => {
    opened = await open()
    layer = opened.layer
  }, 60_000)
  afterAll(() => opened.close())
  const { id, owner, mood: feels, at } = Related.Post.fields
  const posts = Query.from(Related.Post)

  const Owned = Query.define('Owned', { of: Schema.String }, ({ input }) =>
    posts.pipe(Query.where(Expr.eq(owner, input.of)), Query.orderBy(Order.asc(id))),
  )
  const Best = Query.define('Best', {}, () =>
    posts.pipe(Query.where(Expr.in(feels, ['best'])), Query.orderBy(Order.asc(id))),
  )
  const Since = Query.define('Since', { since: Schema.DateFromString }, ({ input }) =>
    posts.pipe(Query.where(Expr.gt(at, input.since, binary)), Query.orderBy(Order.asc(at, binary))),
  )
  const Liked = Query.define('Liked', { by: Schema.String }, ({ input }) =>
    posts.pipe(
      Query.where(
        Expr.exists(Related.Fan.relations.post, Expr.eq(Related.Fan.fields.user, input.by)),
      ),
      Query.orderBy(Order.asc(id)),
    ),
  )
  const listed = async (asked: { run: ReturnType<typeof query>['run'] }, input: unknown) =>
    (
      await Effect.runPromise(
        asked
          .run({ input, window: { first: 50 }, principal: null, viewer: undefined } as any)
          .pipe(Effect.provide(layer)),
      )
    ).edges.map(edge => Number(edge.id.slice(-12)))

  it('compares the column itself, so its index serves', async () => {
    const plans = await Effect.runPromise(
      queryPlans([
        { source: query(Owned, { entity: Db.Post }), input: { of: uuid(3) }, principal: null },
        { source: query(Best, { entity: Db.Post }), input: {}, principal: null },
        {
          source: query(Since, { entity: Db.Post }),
          input: { since: moment(30) },
          principal: null,
        },
      ]).pipe(Effect.provide(layer)),
    )
    const said = plans
      .map(plan => `${plan.query} ${plan.page}: ${plan.plan.join(' | ')}`)
      .join('\n')
    expect(said).toMatch(/Owned first: .*by_owner/)
    expect(said).toMatch(/Best first: .*by_mood/)
    expect(said).toMatch(/Since first: .*by_at/)
    if (name === 'Postgres') {
      expect(said).toMatch(/Index Cond: \(+owner = /)
      expect(said).toMatch(/Index Cond: \(+at >= /)
    }
  })

  it('lists what is meant, by its own columns and through a related row', async () => {
    expect(await listed(query(Owned, { entity: Db.Post }), { of: uuid(3) })).toEqual([
      3, 12, 21, 30, 39,
    ])
    expect(await listed(query(Owned, { entity: Db.Post }), { of: uuid(3).toUpperCase() })).toEqual(
      [],
    )
    expect(await listed(query(Owned, { entity: Db.Post }), { of: 'no uuid' })).toEqual([])
    expect(await listed(query(Since, { entity: Db.Post }), { since: moment(36) })).toEqual([
      37, 38, 39,
    ])
    expect(await listed(query(Liked, { entity: Db.Post }), { by: uuid(7) })).toEqual([
      7, 15, 23, 31, 39,
    ])
    expect(await listed(query(Liked, { entity: Db.Post }), { by: 'no uuid' })).toEqual([])
  })

  it('judges and stores the time a write sends, computes or copies', async () => {
    const Times = Schema.Struct({ id: Schema.String, at: Schema.DateFromString })
    const Move = Mutation.write(
      'Move',
      Write.update(Entity.input(Related.Post, Times), {
        id: 'id',
        when: () => Expr.lt(Related.Post.fields.at, '2026-01-01T00:00:01.000Z', binary),
      }),
    )
    const Close = Mutation.write(
      'Close',
      Write.update(
        Entity.input(Related.Post, Schema.Struct({ id: Schema.String, revision: Schema.Int })),
        {
          id: 'id',
          expect: 'revision',
          compute: { until: ({ row }) => row.at },
        },
      ),
    )
    // Text the statement works out, which the column stores as the time it says.
    const Stamp = Mutation.write(
      'Stamp',
      Write.update(
        Entity.input(Related.Post, Schema.Struct({ id: Schema.String, revision: Schema.Int })),
        { id: 'id', expect: 'revision', compute: { until: ({ row }) => said(row.at) } },
      ),
    )
    const handlers = RemoteServer.handlers(
      RemoteServer.make<string, DrizzleDatabase>({
        entities: [],
        mutations: [Move, Close, Stamp].map(each => RemoteServer.write(each, writer(Db.Post))),
      }),
      'ada',
    )
    let requests = 0
    const send = async (mutation: string, input: unknown) =>
      (
        await Effect.runPromise(
          handlers
            .FoldkitRemoteMutate({ requestId: `r${++requests}`, mutation, input })
            .pipe(Effect.result, Effect.provide(layer)),
        )
      )._tag
    const [one, two] = [uuid(1), uuid(2)]
    expect(await send('Move', { id: one, at: moment(5).toISOString() })).toBe('Success')
    expect(await opened.held(one)).toEqual([moment(5).getTime(), moment(10).getTime()])
    // Past its end, which the invariant refuses; the millisecond of its end it allows.
    expect(await send('Move', { id: one, at: moment(11).toISOString() })).toBe('Failure')
    expect(await send('Move', { id: one, at: moment(10).toISOString() })).toBe('Success')
    expect(await opened.held(one)).toEqual([moment(10).getTime(), moment(10).getTime()])
    expect(await send('Close', { id: two, revision: 1 })).toBe('Success')
    expect(await opened.held(two)).toEqual([moment(2).getTime(), moment(2).getTime()])
    const three = uuid(3)
    expect(await send('Stamp', { id: three, revision: 1 })).toBe('Success')
    expect(await opened.held(three)).toEqual([moment(3).getTime(), moment(3).getTime()])
  })
})

/** An index a comparison is served by: the column's own, or the one the README says to make. */
describe('an index on Postgres', () => {
  const served = [
    {
      of: 'a uuid',
      type: 'uuid',
      v: pg.uuid('v'),
      held: Schema.String,
      asked: uuid(3),
      index: 'v',
    },
    {
      of: 'a whole number in a double precision',
      type: 'double precision',
      v: pg.doublePrecision('v'),
      held: Schema.Int,
      asked: 3,
      index: 'v',
    },
    {
      of: 'a date read as a Date',
      type: 'date',
      v: pg.date('v', { mode: 'date' }),
      held: Schema.DateFromString,
      asked: new Date('2026-01-03T00:00:00Z'),
      index: 'v',
    },
    {
      of: 'a numeric read as a number',
      type: 'numeric',
      v: pg.numeric('v', { mode: 'number' }),
      held: Schema.Finite,
      asked: 3,
      index: '(v::double precision)',
    },
    {
      of: 'a numeric read as text',
      type: 'numeric',
      v: pg.numeric('v'),
      held: Schema.String,
      asked: '3',
      index: '(v::text)',
    },
    {
      of: 'a time',
      type: 'time',
      v: pg.time('v'),
      held: Schema.String,
      asked: '00:00:03',
      index: '(v::text)',
    },
  ]
  it.each(served)(
    'serves $of',
    async ({ type, v, held, asked, index }) => {
      const T = Entity.define(
        'T',
        Schema.Struct({ id: Schema.String, v: held as Schema.Codec<any> }),
      )
      const table = pg.pgTable('t', { id: pg.text('id').primaryKey(), v: v.notNull() })
      const Equal = Query.define('Equal', { v: held as Schema.Codec<any> }, ({ input }) =>
        Query.from(T).pipe(
          Query.where(Expr.eq(T.fields.v, input.v)),
          Query.orderBy(Order.asc(T.fields.id)),
        ),
      )
      const values = Array.from({ length: 400 }, (_, n) =>
        type === 'uuid'
          ? uuid(n)
          : type === 'date'
            ? new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)
            : type === 'time'
              ? `00:0${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`
              : String(n),
      )
      const client = new PGlite()
      await client.exec(`create table t (id text primary key, v ${type} not null);
      insert into t values ${values.map((each, n) => `('r${n}', '${each}')`).join(', ')};
      create index by_v on t (${index}); analyze`)
      const asks = query(Equal, { entity: bind({ T }, { T: { table } }).T })
      const [plan] = await Effect.runPromise(
        queryPlans([{ source: asks, input: { v: asked }, principal: null }]).pipe(
          Effect.provide(databaseLayer(drizzlePg({ client }))),
        ),
      )
      expect(plan?.plan.join(' | ')).toMatch(/by_v.*Index Cond/)
      await client.close()
    },
    60_000,
  )
})
