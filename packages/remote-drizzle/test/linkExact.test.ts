// @vitest-environment node
/**
 * A link points at the row whose id it holds letter for letter, whatever the collation of the
 * column it is stored in: under NOCASE, or a Postgres collation that folds case, a link to "A"
 * is found equal to "a". A delete of one must leave the other's rows, a rule must not be answered
 * by them, and a read must not list or count them.
 * `pnpm mutate packages/remote-drizzle/test/linkExact.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { citext as citextExtension } from '@electric-sql/pglite/contrib/citext'
import { sql, type SQL, type Table } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  PgDialect,
  bigint as pgBigint,
  customType,
  inet,
  interval as pgInterval,
  numeric as pgNumeric,
  integer as pgInteger,
  pgTable,
  primaryKey as pgPrimaryKey,
  text as pgText,
  uuid as pgUuid,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import {
  customType as sqliteCustomType,
  integer,
  primaryKey,
  SQLiteDialect,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, type Layer } from 'effect'
import {
  Derived,
  Entity,
  Expr,
  Order,
  Query as Body,
  Relation,
  type AnyQuery,
} from 'foldkit-entity'
import { Query, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { RemoteServer, RowRequirement, type ClearRequirement } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  bind,
  databaseLayer,
  query,
  returning,
  source,
  writer,
  type AnyEntityBinding,
  type DrizzleDatabase,
} from '../src/index.js'
import { amongRows, pointsAmong, pointsAt } from '../src/pointsAt.js'
import { liteD1 } from './support/liteD1.js'

postgres()

let client: PGlite
beforeAll(async () => {
  client = await PGlite.create({ extensions: { citext: citextExtension } })
  await client.exec(
    "create extension citext; create collation folded (provider = icu, locale = '@colStrength=secondary', deterministic = false)",
  )
}, 60_000)
afterAll(() => client.close())

const only = Schema.Struct({ id: Schema.String })
const OrgFields = Entity.define('Org', only)
const TakenFields = Entity.define('Taken', only)
const TwigFields = Entity.define('Twig', only)
const ChainFields = Entity.define('Chain', only)
const TagFields = Entity.define('Tag', only)
const UserFields = Entity.define('User', only)
const Linked = Entity.relate(
  {
    Org: OrgFields,
    User: UserFields,
    Tag: TagFields,
    Taken: TakenFields,
    Loose: Entity.define('Loose', only),
    Held: Entity.define('Held', only),
    Leaf: Entity.define('Leaf', only),
    Twain: Entity.define('Twain', only),
    Twig: TwigFields,
    Chain: ChainFields,
    Pair: Entity.define('Pair', only),
  },
  {
    Org: { list: Relation.many(TakenFields), tags: Relation.many(TagFields) },
    Taken: { org: Relation.one(OrgFields, { onDelete: 'cascade' }) },
    Leaf: { of: Relation.one(TakenFields, { onDelete: 'cascade' }) },
    Twain: {
      one: Relation.one(OrgFields, { optional: true, onDelete: 'setNull', authorizedBy: 'child' }),
      other: Relation.one(OrgFields, {
        optional: true,
        onDelete: 'setNull',
        authorizedBy: 'child',
      }),
    },
    Loose: { org: Relation.one(OrgFields, { optional: true, onDelete: 'setNull' }) },
    Held: {
      org: Relation.one(OrgFields, { onDelete: 'restrict' }),
      user: Relation.one(UserFields),
    },
    Twig: { on: Relation.one(TwigFields, { optional: true, onDelete: 'cascade' }) },
    Chain: { next: Relation.one(ChainFields, { optional: true, onDelete: 'setNull' }) },
    Pair: {
      of: Relation.one(OrgFields, { onDelete: 'cascade' }),
      near: Relation.one(OrgFields, { optional: true, onDelete: 'setNull' }),
    },
  },
)
const { Held, Taken } = Linked
const Org = Linked.Org.pipe(
  Entity.derived({
    count: Derived.count(Taken.relations.org),
    mine: Derived.exists(Held.relations.org, { viewer: Held.relations.user }),
  }),
)

/** A type of the application's own, which this package knows nothing of: it folds case whatever the collation. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' })

const lite = {
  orgs: sqliteTable('orgs', { id: text('id').primaryKey() }),
  users: sqliteTable('users', { id: text('id').primaryKey() }),
  tags: sqliteTable('tags', { id: text('id').primaryKey() }),
  tagged: sqliteTable(
    'tagged',
    { org: text('org').notNull(), tag: text('tag').notNull() },
    table => [primaryKey({ columns: [table.org, table.tag] })],
  ),
  taken: sqliteTable('taken', { id: text('id').primaryKey(), org: text('org').notNull() }),
  leaves: sqliteTable('leaves', { id: text('id').primaryKey(), of: text('of_taken').notNull() }),
  twains: sqliteTable('twains', {
    id: text('id').primaryKey(),
    one: text('one'),
    other: text('other'),
  }),
  loose: sqliteTable('loose', { id: text('id').primaryKey(), org: text('org') }),
  held: sqliteTable('held', {
    id: text('id').primaryKey(),
    org: text('org').notNull(),
    user: text('user').notNull(),
  }),
  twigs: sqliteTable('twigs', { id: text('id').primaryKey(), on: text('on_twig') }),
  chains: sqliteTable('chains', { id: text('id').primaryKey(), next: text('next') }),
  pairs: sqliteTable('pairs', {
    id: text('id').primaryKey(),
    of: text('of_org').notNull(),
    near: text('near'),
  }),
}
const pg = (word: typeof pgText | typeof citext) => ({
  orgs: pgTable('orgs', { id: word('id').primaryKey() }),
  users: pgTable('users', { id: word('id').primaryKey() }),
  tags: pgTable('tags', { id: word('id').primaryKey() }),
  tagged: pgTable('tagged', { org: word('org').notNull(), tag: word('tag').notNull() }, table => [
    pgPrimaryKey({ columns: [table.org, table.tag] }),
  ]),
  taken: pgTable('taken', { id: word('id').primaryKey(), org: word('org').notNull() }),
  leaves: pgTable('leaves', { id: word('id').primaryKey(), of: word('of_taken').notNull() }),
  twains: pgTable('twains', {
    id: word('id').primaryKey(),
    one: word('one'),
    other: word('other'),
  }),
  loose: pgTable('loose', { id: word('id').primaryKey(), org: word('org') }),
  held: pgTable('held', {
    id: word('id').primaryKey(),
    org: word('org').notNull(),
    user: word('user').notNull(),
  }),
  twigs: pgTable('twigs', { id: word('id').primaryKey(), on: word('on_twig') }),
  chains: pgTable('chains', { id: word('id').primaryKey(), next: word('next') }),
  pairs: pgTable('pairs', {
    id: word('id').primaryKey(),
    of: word('of_org').notNull(),
    near: word('near'),
  }),
})
const bound = (tables: typeof lite | ReturnType<typeof pg>) =>
  bind({ ...Linked, Org }, {
    Org: {
      table: tables.orgs,
      relations: {
        list: { foreignKey: tables.taken.org },
        tags: {
          through: tables.tagged,
          localColumn: tables.tagged.org,
          foreignColumn: tables.tagged.tag,
        },
      },
    },
    User: { table: tables.users },
    Tag: { table: tables.tags },
    Taken: { table: tables.taken, relations: { org: { field: tables.taken.org } } },
    Leaf: { table: tables.leaves, relations: { of: { field: tables.leaves.of } } },
    Twain: {
      table: tables.twains,
      relations: { one: { field: tables.twains.one }, other: { field: tables.twains.other } },
    },
    Loose: { table: tables.loose, relations: { org: { field: tables.loose.org } } },
    Held: {
      table: tables.held,
      relations: { org: { field: tables.held.org }, user: { field: tables.held.user } },
    },
    Twig: { table: tables.twigs, relations: { on: { field: tables.twigs.on } } },
    Chain: { table: tables.chains, relations: { next: { field: tables.chains.next } } },
    Pair: {
      table: tables.pairs,
      relations: { of: { field: tables.pairs.of }, near: { field: tables.pairs.near } },
    },
  } as const)

/**
 * Each link in a column of `collated`: org "a" has t3 and l1, org "A" has the rest. Where
 * `apart` names a collation the ids fold too, and an index by it keeps "a" and "A" two rows.
 */
const statements = (collated: string, apart?: string) => {
  const id = apart === undefined ? 'id text primary key' : `id text ${collated} not null`
  const kept = [
    'orgs',
    'users',
    'tags',
    'taken',
    'leaves',
    'twains',
    'loose',
    'held',
    'twigs',
    'chains',
    'pairs',
  ].map(table =>
    apart === undefined ? '' : `create unique index ${table}_id on ${table} (id collate ${apart});`,
  )
  return `
  create table orgs (${id});
  create table users (${id});
  create table tags (${id});
  create table tagged (org text ${collated} not null, tag text ${collated} not null);
  create table taken (${id}, org text ${collated} not null);
  create table leaves (${id}, of_taken text ${collated} not null);
  create table twains (${id}, one text ${collated}, other text ${collated});
  create table loose (${id}, org text ${collated});
  create table held (${id}, org text ${collated} not null, "user" text ${collated} not null);
  create table twigs (${id}, on_twig text ${collated});
  create table chains (${id}, next text ${collated});
  create table pairs (${id}, of_org text ${collated} not null, near text ${collated});
  ${kept.join('\n')}
  insert into orgs values ('a'), ('A');
  insert into users values ('u'), ('U');
  insert into tags values ('x'), ('X');
  insert into tagged values ('A', 'X'), ('a', 'x');
  insert into taken values ('t1', 'A'), ('t2', 'A'), ('t3', 'a');
  insert into leaves values ('f1', 't3'), ('F1', 'T3'), ('f2', 'T3');
  insert into twains values ('w1', 'a', 'A');
  insert into loose values ('l1', 'a'), ('L1', 'A'), ('l2', 'A');
  insert into held values ('h2', 'A', 'U');
  insert into twigs values ('b', null), ('B', null), ('b1', 'b'), ('B1', 'B'), ('c1', 'b1'), ('c2', 'B1'),
    ('d', 'b'), ('D', 'b'), ('e', 'D'), ('z', null), ('Z', 'z');
  insert into chains values ('k', null), ('K', 'k');
  insert into pairs values ('p', 'a', null), ('P', 'A', 'a');
`
}

interface Opened {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly Db: ReturnType<typeof bound>
  readonly rows: (of: string) => Promise<ReadonlyArray<string>>
}
const joined = (rows: ReadonlyArray<Record<string, unknown>>) =>
  rows.map(row => Object.values(row).map(String).join(':')).sort()

const remove = (
  of: AnyEntityBinding,
  { layer }: Opened,
  id: string,
  clearing: ReadonlyArray<ClearRequirement> = [],
) =>
  Effect.runPromise(
    writer(of)
      .delete({ id, expect: Option.none(), when: Option.none(), clearing, principal: 'u' })
      .pipe(Effect.result, Effect.provide(layer)),
  )

const deletes = (open: () => Promise<Opened>) => {
  it('takes, clears and is held by the rows that link to it alone', async () => {
    const at = await open()
    expect(await remove(at.Db.Org, at, 'a')).toMatchObject({
      _tag: 'Success',
      success: {
        _tag: 'Deleted',
        cascaded: [
          { entity: 'Leaf', id: 'f1' },
          { entity: 'Taken', id: 't3' },
          { entity: 'Pair', id: 'p' },
        ],
        cleared: [
          { entity: 'Loose', id: 'l1' },
          { entity: 'Twain', id: 'w1' },
          { entity: 'Pair', id: 'P' },
        ],
      },
    })
    expect(await at.rows('orgs')).toEqual(['A'])
    expect(await at.rows('pairs')).toEqual(['P:A:null'])
    expect(await at.rows('taken')).toEqual(['t1:A', 't2:A'])
    expect(await at.rows('leaves')).toEqual(['F1:T3', 'f2:T3'])
    expect(await at.rows('loose')).toEqual(['L1:A', 'l1:null', 'l2:A'])
    expect(await at.rows('twains')).toEqual(['w1:null:A'])
    expect(await remove(at.Db.Org, at, 'A')).toMatchObject({
      _tag: 'Success',
      success: { _tag: 'Referenced' },
    })
  })
}

const everything = (open: () => Promise<Opened>, judged = rules) => {
  deletes(open)
  judged(open)
  it('takes the rows below it in its own table, and none below another', async () => {
    const at = await open()
    expect(await remove(at.Db.Twig, at, 'b')).toMatchObject({ success: { _tag: 'Deleted' } })
    expect(await at.rows('twigs')).toEqual(['B1:B', 'B:null', 'Z:z', 'c2:B1', 'z:null'])
    expect(await remove(at.Db.Twig, at, 'z')).toMatchObject({
      success: { cascaded: [{ entity: 'Twig', id: 'Z' }] },
    })
    expect(await at.rows('twigs')).toEqual(['B1:B', 'B:null', 'c2:B1'])
  })
  it('clears the link of a row whose id differs from the deleted one’s by its letters', async () => {
    const at = await open()
    expect(await remove(at.Db.Chain, at, 'k')).toMatchObject({
      success: { cleared: [{ entity: 'Chain', id: 'K' }] },
    })
    expect(await at.rows('chains')).toEqual(['K:null'])
  })
  it('reads back the one row a mutation names', async () => {
    const at = await open()
    const patches = await Effect.runPromise(
      returning.row(at.Db.Taken, 't3').pipe(Effect.provide(at.layer)),
    )
    expect(patches.map(({ id }) => id)).toEqual(['t3'])
    expect(
      await Effect.runPromise(returning.row(at.Db.Chain, 'k').pipe(Effect.provide(at.layer))),
    ).toMatchObject([{ id: 'k' }])
  })

  const read = (at: Opened, ids: ReadonlyArray<string>, field: string, windowed: boolean) =>
    Effect.runPromise(
      source<string>(at.Db.Org)
        .read({
          ids: [...ids],
          fields: [field],
          principal: 'u',
          viewer: Option.some({ entity: 'User', id: 'u' }),
          ...(windowed ? { windows: { [field]: { first: 1 } } } : {}),
        })
        .pipe(
          Effect.map(found =>
            Object.fromEntries(found.map(record => [record.id, record.values[field]])),
          ),
          Effect.provide(at.layer),
        ),
    )
  it.each([
    ['list', { a: ['Taken:t3'], A: ['Taken:t1', 'Taken:t2'] }],
    ['tags', { a: ['Tag:x'], A: ['Tag:X'] }],
  ])('lists the %s of each org', async (field, wanted) => {
    const at = await open()
    expect(await read(at, ['a', 'A'], field, false)).toEqual(wanted)
    expect(await read(at, ['a'], field, false)).toEqual({ a: wanted.a })
    expect(await read(at, ['a', 'A'], field, true)).toMatchObject({
      a: { refs: wanted.a },
      A: { refs: wanted.A.slice(0, 1) },
    })
  })
  it('refuses a cursor that names a row of another org', async () => {
    const at = await open()
    const after = (org: string) =>
      Effect.runPromise(
        source<string>(at.Db.Org)
          .read({
            ids: [org],
            fields: ['list'],
            principal: 'u',
            windows: { list: { first: 2, after: 'Taken:t2' } },
          })
          .pipe(Effect.result, Effect.provide(at.layer)),
      )
    expect(await after('A')).toMatchObject({ _tag: 'Success' })
    expect(await after('a')).toMatchObject({ _tag: 'Failure' })
  })
  it('counts the rows of each org', async () => {
    const at = await open()
    expect(await read(at, ['a', 'A'], 'count', false)).toEqual({ a: 1, A: 2 })
    expect(await read(at, ['a'], 'count', false)).toEqual({ a: 1 })
  })
  it('finds none of another viewer’s rows', async () => {
    expect(await read(await open(), ['a', 'A'], 'mine', false)).toEqual({ a: null, A: null })
  })
}

const orgs = Body.from(Org).pipe(Body.orderBy(Order.asc(Org.fields.id)))
const asked = async (at: Opened, body: AnyQuery) => {
  const Asked = {
    ...Query.make('Asked', { Input: {}, Result: Query.connection(body.entity) }),
    body,
  }
  const server = RemoteServer.make<string, DrizzleDatabase>({
    entities: Object.values(at.Db).map(each => source<string>(each)),
    queries: [query(Asked, { entity: at.Db.Org })],
    viewer: id => Option.some({ entity: 'User', id }),
  })
  const answer = await Effect.runPromise(
    RemoteServer.handlers(server, 'u')
      .FoldkitRemoteQuery({ query: 'Asked', input: {}, window: {} })
      .pipe(Effect.result, Effect.provide(at.layer)),
  )
  return answer
}

const both = RowRequirement.Body({
  query: Body.from(Linked.Twain).pipe(
    Body.where(Expr.isNotNull(Linked.Twain.relations.other)),
    Body.orderBy(Order.asc(Linked.Twain.fields.id)),
  ),
  input: {},
  context: { viewer: Option.none(), now: Option.none() },
})
const otherStays: ReadonlyArray<ClearRequirement> = [
  {
    entity: 'Twain',
    requires: { before: Option.none(), after: Option.none() },
    kept: [{ relation: 'one', requires: { holds: both, reason: Option.none() } }],
  },
]

/** Rules that read a link: of a type a rule may read. */
const rules = (open: () => Promise<Opened>) => {
  it('asks a rule of a row whose other link stays', async () => {
    const at = await open()
    expect(await remove(at.Db.Org, at, 'a', otherStays)).toMatchObject({
      _tag: 'Success',
      success: { _tag: 'Deleted' },
    })
  })
  it('asks a rule of related rows of the rows that link to it alone', async () => {
    const at = await open()
    expect(
      JSON.stringify(await asked(at, orgs.pipe(Body.where(Expr.exists(Held.relations.org))))),
    ).toMatch(/"Org:A"/)
    expect(
      JSON.stringify(await asked(at, orgs.pipe(Body.where(Expr.exists(Held.relations.org))))),
    ).not.toMatch(/"Org:a"/)
  })
}

/** Rules that read a link of a type no rule may read: what they guard is refused, not let through. */
const refusedRules = (open: () => Promise<Opened>) => {
  it('refuses what a rule would have to read the link for', async () => {
    const at = await open()
    expect(await remove(at.Db.Org, at, 'a', otherStays)).toMatchObject({
      _tag: 'Failure',
      failure: { message: expect.stringContaining('the column "other" is citext') },
    })
    expect(await at.rows('orgs')).toEqual(['A', 'a'])
    await expect(asked(at, orgs.pipe(Body.where(Expr.exists(Held.relations.org))))).rejects.toThrow(
      'is citext, which compares text otherwise',
    )
  })
}

/** One row by an id its column finds it by, though the row is sent under another. */
const spelled = (
  exec: (statements: string) => Promise<unknown>,
  layer: Layer.Layer<DrizzleDatabase>,
  rows: () => Promise<ReadonlyArray<string>>,
  each: { readonly table: Table; readonly type: string; readonly id: string; readonly as: string },
) => {
  const Row = Entity.define('Row', Schema.Struct({ id: Schema.String, n: Schema.Int }))
  const Db = bind({ Row }, { Row: { table: each.table } })
  const write = writer(Db.Row)
  const update = (id: string) =>
    Effect.runPromise(
      write
        .update({
          entity: Row,
          id,
          operation: Option.none(),
          request: 'r',
          values: { n: 2 },
          increments: {},
          assignments: {},
          links: {},
          expect: Option.none(),
          when: Option.none(),
          principal: undefined,
        })
        .pipe(Effect.provide(layer)),
    )
  const server = RemoteServer.make<null, DrizzleDatabase>({ entities: [source(Db.Row)] })
  const read = (...ids: ReadonlyArray<string>) =>
    Effect.runPromise(
      RemoteServer.handlers(server, null)
        .FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: ids.map(id => ({ entity: 'Row', id, fields: ['n'] })),
        })
        .pipe(Effect.provide(layer)),
    )
  return async () => {
    await exec(
      `drop table if exists spelled; create table spelled (id ${each.type} primary key, n integer not null); insert into spelled values ('${each.id}', 1)`,
    )
    expect(await read(each.as)).toEqual({ entities: [], settled: [] })
    // Asked for by both, it is the one row, once and by the id it has.
    expect(await read(each.as, each.id)).toMatchObject({
      entities: [{ id: each.id, values: { n: 1 } }],
    })
    expect(await update(each.as)).toEqual(Option.none())
    expect(
      await Effect.runPromise(
        write
          .delete({ id: each.as, expect: Option.none(), when: Option.none(), principal: undefined })
          .pipe(Effect.provide(layer)),
      ),
    ).toMatchObject({ _tag: 'Absent' })
    expect(await rows()).toEqual([`${each.id}:1`])
    expect(Option.isSome(await update(each.id))).toBe(true)
    expect(await rows()).toEqual([`${each.id}:2`])
  }
}
const uuid = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

describe('the index of a link', () => {
  const link = sqliteTable('kids', { id: text('id').primaryKey(), of: text('of') })
  const pgLink = pgTable('kids', { id: pgText('id').primaryKey(), of: pgText('of') })
  it.each(['', 'collate nocase'])('serves on SQLite, declared "text %s"', collated => {
    const client = new DatabaseSync(':memory:')
    client.exec(
      `create table kids (id text primary key, "of" text ${collated}); create index kids_of on kids ("of")`,
    )
    const plan = (where: SQL) => {
      const { sql: statement, params } = new SQLiteDialect().sqlToQuery(
        sql`explain query plan select * from kids where ${where}`,
      )
      return JSON.stringify(client.prepare(statement).all(...params.map(String)))
    }
    expect(plan(pointsAt(link.of, 'a'))).toMatch(/SEARCH kids USING INDEX kids_of/)
    expect(plan(pointsAmong(link.of, sql`select id from kids`))).toMatch(
      /SEARCH kids USING INDEX kids_of/,
    )
  })
  it.each(['', 'collate folded'])('serves on Postgres, declared "text %s"', async collated => {
    await client.exec(
      `drop table if exists kids; create table kids (id text primary key, "of" text ${collated}); create index kids_of on kids ("of")`,
    )
    const { sql: statement, params } = new PgDialect().sqlToQuery(pointsAt(pgLink.of, 'a'))
    const explained = (statement: string, params?: Array<unknown>) =>
      client.transaction(async tx => {
        await tx.exec(
          'set local enable_seqscan = off; set local enable_hashjoin = off; set local enable_mergejoin = off',
        )
        return (await tx.query(`explain ${statement}`, params)).rows
      })
    const rows = await explained(`select * from kids where ${statement}`, params)
    // A join on two columns looks each id up in the index too.
    const joining = new PgDialect().sqlToQuery(pointsAt(pgLink.of, sql`parents.id`)).sql
    expect(
      JSON.stringify(
        await explained(
          `select * from (values ('a'), ('b')) as parents(id) join kids on ${joining}`,
        ),
      ),
    ).toMatch(/Index Cond: /)
    expect(JSON.stringify(rows)).toMatch(/Index Cond: \(of = 'a'::text\)/)
  })
  it('asks a link that has no collation by the plain equality', () => {
    const counted = pgTable('kids', { id: pgInteger('id').primaryKey(), of: pgInteger('of') })
    expect(new PgDialect().sqlToQuery(pointsAt(counted.of, counted.id)).sql).toBe(
      '"kids"."of" = "kids"."id"',
    )
  })
})

/**
 * Every `=` and `in` this package writes by hand, but in `pointsAt.ts`. None decides by a link or an
 * id: those that compare one (`whereIds`, `among`, `kept`) read rows then sorted by letter, or lock them.
 * One not listed fails here: ask `pointsAt`, `pointsAmong` or `isRow`.
 */
it('no other module compares a link with an id', () => {
  const src = new URL('../src/', import.meta.url)
  const compared = /\}\)? (?:=|<>|!=|(?:not )?in) [($]|\b(?:eq|ne|inArray|notInArray|among)\(/
  const found = readdirSync(src).flatMap(file =>
    file === 'pointsAt.ts'
      ? []
      : readFileSync(new URL(file, src), 'utf8')
          .split('\n')
          .map(line => line.trim())
          .filter(line => compared.test(line) && !line.startsWith('*'))
          .map(line => `${file}: ${line}`),
  )
  expect(found.sort()).toEqual([
    'among.ts: return inArray(',
    'among.ts: return sql`${read} in (select value from json_each(${json}))`',
    'checks.ts: : parts.push(sql`${of} in (${list})`),',
    'checks.ts: ? sql`left(${column}, ${characters}) = ${text}`',
    'checks.ts: ? sql`right(${column}, ${characters}) = ${text}`',
    "checks.ts: dialect === 'postgres' ? sql`(${condition} and ${column} <> ${NAN})` : condition",
    "checks.ts: dialect === 'postgres' ? sql`(${condition} or ${column} = ${NAN})` : condition",
    'compile.ts: onNone: () => (sent === column ? eq(column, taken(column, value)) : sql`${sent} = ${value}`),',
    'compile.ts: sql`${held} = ${sent === column ? stored(taken(column, value)) : value}`,',
    'cursor.ts: onSome: ({ key, value: folded }) => eq(key, folded(held)),',
    'cursor.ts: onSome: ({ key, value: letters }) => and(equal, eq(key, letters(held)))!,',
    'index.ts: among(idColumn(binding), ids)',
    'index.ts: among(side.parent, parentKeys),',
    'index.ts: const each = sql`(select ${once}${side.parentKey} as p from ${binding.table} where ${among(side.parentKey, [...parents])}) as foldkit_parents`',
    'index.ts: const kept = sql`(select foldkit_parents.p, foldkit_parents.p, ${targetId}, ${letters(targetId)} from ${each}, ${joined} where ${pointsAt(side.parent, sql`foldkit_parents.p`)} and (${targetId}, ${letters(targetId)}) in (${first(sql`${targetId}, ${letters(targetId)}`)}))`',
    'index.ts: eq(book.table.operation, operation),',
    'index.ts: eq(book.table.scope, scope),',
    'index.ts: eq(book.table.target, Entity.refKey({ entity: binding.name, id })),',
    'index.ts: sql`(select count(*) from ${edge.owner.table} where ${clearedBy([edge], id)}) = ${ids.length} and (select count(*) from ${edge.owner.table} where ${clearedBy([edge], id)} and ${amongRows(idColumn(edge.owner), ids)}) = ${ids.length}`',
    'index.ts: where: sql`(${side.parent}, ${letters(side.parent)}, ${targetId}, ${letters(targetId)}) in ${kept}`,',
    'index.ts: where: withFilters(among(side.parent, parentKeys), computed.where, countPolicy),',
    'index.ts: { where: and(among(idColumn(relation.entity), held), targetVisible) },',
    'keyForm.ts: was === null ? sql`${storedText(column)} is null` : sql`${storedText(column)} = ${was}`',
    'parentLock.ts: .where(among(idColumn, sorted))',
    'termRead.ts: onNone: () => sql`${column} = ${from}`,',
  ])
})

describe('a row asked for by another spelling of its id is not there', () => {
  it.each([
    ['another case under NOCASE', 'text collate nocase', text('id').primaryKey(), 'a', 'A'],
  ] as const)('on SQLite: %s', async (_, type, id, held, as) => {
    const client = new DatabaseSync(':memory:')
    await spelled(
      async statements => client.exec(statements),
      databaseLayer(drizzle({ client })),
      async () => joined(client.prepare('select * from spelled').all()),
      { table: sqliteTable('spelled', { id, n: integer('n').notNull() }), type, id: held, as },
    )()
  })
  it.each([
    [
      'another case under a folding collation',
      'text collate folded',
      pgText('id').primaryKey(),
      'a',
      'A',
    ],
    ['another case in citext', 'citext', citext('id').primaryKey(), 'a', 'A'],
    ['a uuid in capitals', 'uuid', pgUuid('id').primaryKey(), uuid, uuid.toUpperCase()],
    ['another scale', 'numeric', pgNumeric('id').primaryKey(), '1', '1.0'],
    [
      'no scale',
      'numeric(6, 2)',
      pgNumeric('id', { precision: 6, scale: 2 }).primaryKey(),
      '1.00',
      '1',
    ],
    ['a day in hours', 'interval', pgInterval('id').primaryKey(), '1 day', '24:00:00'],
    [
      'an amount without its sign',
      'money',
      customType<{ data: string }>({ dataType: () => 'money' })('id').primaryKey(),
      '$5.00',
      '5',
    ],
    ['another number', 'bigint', pgBigint('id', { mode: 'string' }).primaryKey(), '5', '05'],
  ] as const)('on Postgres: %s', async (_, type, id, held, as) => {
    await spelled(
      statements => client.exec(statements),
      databaseLayer(drizzlePg({ client })),
      async () =>
        joined((await client.query<Record<string, unknown>>('select * from spelled')).rows),
      { table: pgTable('spelled', { id, n: pgInteger('n').notNull() }), type, id: held, as },
    )()
  })
})

describe('a row whose id its column writes another way is found by the id it is sent as', () => {
  const stored = { toDriver: (id: string) => `x${id}`, fromDriver: (held: string) => held.slice(1) }
  const Row = Entity.define('Row', only)
  const found = (table: Table, id: string, layer: Layer.Layer<DrizzleDatabase>) =>
    Effect.runPromise(
      returning.row(bind({ Row }, { Row: { table } }).Row, id).pipe(
        Effect.map(patches => patches.map(patch => patch.id)),
        Effect.provide(layer),
      ),
    )
  it('on SQLite, by a type that encodes it', async () => {
    const id = sqliteCustomType<{ data: string; driverData: string }>({
      dataType: () => 'text',
      ...stored,
    })
    const client = new DatabaseSync(':memory:')
    client.exec("create table coded (id text primary key); insert into coded values ('xa'), ('a')")
    const table = sqliteTable('coded', { id: id('id').primaryKey() })
    const db = drizzle({ client })
    expect(await found(table, 'a', databaseLayer(db))).toEqual(['a'])
    expect(
      await db
        .select()
        .from(table)
        .where(amongRows(table.id, ['a', 'b'])),
    ).toEqual([{ id: 'a' }])
  })
  it.each([
    [
      'a type that encodes it',
      'citext',
      customType<{ data: string; driverData: string }>({ dataType: () => 'citext', ...stored })(
        'id',
      ),
      'xa',
      'a',
    ],
    [
      'a type written with more than was sent',
      'inet',
      customType<{ data: string }>({ dataType: () => 'inet' })('id'),
      '10.0.0.1',
      '10.0.0.1',
    ],
    [
      'a type unknown here, written with more than was sent',
      'money',
      customType<{ data: string; driverData: string }>({
        dataType: () => 'money',
        fromDriver: held => held.slice(1),
      })('id'),
      '5',
      '5.00',
    ],
    ['inet as Drizzle has it', 'inet', inet('id'), '10.0.0.1', '10.0.0.1'],
  ] as const)('on Postgres, by %s', async (_, type, id, held, sent) => {
    await client.exec(
      `drop table if exists coded; create table coded (id ${type} primary key); insert into coded values ('${held}')`,
    )
    const table = pgTable('coded', { id: id.primaryKey() })
    const db = drizzlePg({ client })
    expect(await found(table, sent, databaseLayer(db))).toEqual([sent])
    expect(
      await db
        .select()
        .from(table)
        .where(amongRows(table.id, [sent])),
    ).toEqual([{ id: sent }])
  })
})

describe('numbers and spans of one value, written two ways', () => {
  const Parent = Entity.define('Parent', only)
  const Child = Entity.define('Child', only)
  const Family = Entity.relate(
    { Parent, Child },
    {
      Parent: { children: Relation.many(Child) },
      Child: { parent: Relation.one(Parent, { onDelete: 'cascade' }) },
    },
  )
  const Solo = Entity.define('Solo', only)
  const Solos = Query.make('Solos', { Input: {}, Result: Query.connection(Solo) })
  const amount = customType<{ data: number; driverData: string }>({
    dataType: () => 'numeric',
    fromDriver: Number,
  })
  const family = (column: (name: string) => ReturnType<typeof pgNumeric>) => {
    const parents = pgTable('parents', { id: column('id').primaryKey() })
    const children = pgTable('children', {
      id: column('id').primaryKey(),
      of: column('of').notNull(),
    })
    return bind(Family, {
      Parent: { table: parents, relations: { children: { foreignKey: children.of } } },
      Child: { table: children, relations: { parent: { field: children.of } } },
    })
  }
  const spans = pgTable('children', { id: pgInterval('id').primaryKey() })
  const cursorOf = (at: { readonly _tag: string; readonly cursor?: string }) =>
    Option.getOrThrow(Option.fromUndefinedOr(at.cursor))
  const make = (type: string, one: string, other: string) =>
    client.exec(`
      drop table if exists parents, children;
      create table parents (id ${type} not null);
      create table children (id ${type} not null, "of" ${type});
      insert into parents values ('${one}'), ('${other}');
      insert into children values ('${one}', '${one}'), ('${other}', '${other}');`)

  it('are two ids, each with its own children, and one goes without the other', async () => {
    await make('numeric', '1', '1.0')
    const Db = family(name => pgNumeric(name))
    const layer = databaseLayer(drizzlePg({ client }))
    const records = await Effect.runPromise(
      source<string>(Db.Parent)
        .read({ ids: ['1', '1.0'], fields: ['children'], principal: 'u' })
        .pipe(Effect.provide(layer)),
    )
    expect(Object.fromEntries(records.map(({ id, values }) => [id, values]))).toMatchObject({
      '1': { children: ['Child:1'] },
      '1.0': { children: ['Child:1.0'] },
    })
    await Effect.runPromise(
      writer(Db.Parent)
        .delete({ id: '1', expect: Option.none(), when: Option.none(), principal: undefined })
        .pipe(Effect.provide(layer)),
    )
    expect((await client.query('select id::text, "of"::text from children')).rows).toEqual([
      { id: '1.0', of: '1.0' },
    ])
  })
  it.each([
    ['numeric', '1', '1.0', pgTable('children', { id: pgNumeric('id').primaryKey() })],
    ['interval', '1 day', '24:00:00', spans],
  ] as const)('are each in one page, as %s', async (type, one, other, table) => {
    await make(type, one, other)
    const Db = bind({ Solo }, { Solo: { table } })
    const list = query(Solos, { entity: Db.Solo, orderBy: () => [] })
    const page = (window: { first: number; after?: string } | { last: number; before?: string }) =>
      Effect.runPromise(
        list
          .run({ input: {}, window, principal: null })
          .pipe(Effect.provide(databaseLayer(drizzlePg({ client })))),
      )
    const first = await page({ first: 1 })
    const second = await page({ first: 1, after: cursorOf(first.end) })
    const ids = [...first.edges, ...second.edges].map(edge => edge.id)
    expect([...ids].sort()).toEqual([one, other])
    const last = await page({ last: 1 })
    const before = await page({ last: 1, before: cursorOf(last.start) })
    expect([...before.edges, ...last.edges].map(edge => edge.id)).toEqual(ids)
  })
  it('are one id where the column is read as a number', async () => {
    await make('numeric', '1.0', '2')
    const at = pgTable('children', { id: amount('id').primaryKey() })
    const db = drizzlePg({ client })
    expect(await db.select().from(at).where(pointsAt(at.id, '1'))).toEqual([{ id: 1 }])
    const read = pgTable('children', { id: pgNumeric('id', { mode: 'number' }).primaryKey() })
    expect(await db.select().from(read).where(pointsAt(read.id, '1'))).toEqual([{ id: 1 }])
  })
})

const kinds = [
  ['links', undefined],
  ['links and ids', 'binary'],
] as const
describe.each(kinds)('SQLite, %s under NOCASE', (_, apart) => {
  everything(async () => {
    const client = new DatabaseSync(':memory:')
    client.exec(statements('collate nocase', apart))
    return {
      layer: databaseLayer(drizzle({ client })),
      Db: bound(lite),
      rows: async of => joined(client.prepare(`select * from ${of}`).all()),
    }
  })
})
describe.each(kinds)('D1, %s under NOCASE', (_, apart) => {
  everything(async () => {
    const client = new DatabaseSync(':memory:')
    client.exec(statements('collate nocase', apart))
    return {
      layer: databaseLayer(drizzleD1(liteD1(client))),
      Db: bound(lite),
      rows: async of => joined(client.prepare(`select * from ${of}`).all()),
    }
  })
})
describe.each([
  ['links under a collation that folds case', pgText, statements('collate folded')],
  ['links and ids under a collation that folds case', pgText, statements('collate folded', '"C"')],
  [
    'links and ids in citext',
    citext,
    statements('collate folded', '"C"')
      .replaceAll('text collate folded', 'citext')
      .replaceAll('(id collate "C")', '((id::text) collate "C")'),
  ],
] as const)('Postgres, %s', (_, word, made) => {
  const open = async (): Promise<Opened> => {
    await client.exec(
      `drop table if exists orgs, users, tags, tagged, taken, leaves, twains, loose, held, twigs, chains, pairs; ${made}`,
    )
    return {
      layer: databaseLayer(drizzlePg({ client })),
      Db: bound(pg(word)),
      rows: async of =>
        joined((await client.query<Record<string, unknown>>(`select * from ${of}`)).rows),
    }
  }
  everything(open, word === citext ? refusedRules : rules)
})
