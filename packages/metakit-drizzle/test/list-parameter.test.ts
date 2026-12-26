/**
 * A constant list is one parameter however long it is, on SQLite as JSON text
 * and on Postgres as an array, and each door refuses by name a statement past
 * the number of parameters its caller says the database binds. Lists of each
 * kind, with and without nulls, are held to evaluation on PGlite and
 * node:sqlite.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import * as pg from 'drizzle-orm/pg-core'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Ord, Path, Transition } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Migration from '@doeixd/metakit/migration'
import * as Rec from '@doeixd/metakit/rec'
import * as Sql from '@doeixd/metakit/sql'
import * as Stored from '@doeixd/metakit/sql/stored'
import * as Drizzle from '../src/index.js'
import { drizzleQuery } from './support/drizzleQuery.js'

const Row = Schema.Struct({
  id: Schema.Int,
  n: Schema.NullOr(Schema.Int),
  x: Schema.NullOr(Schema.Finite),
  s: Schema.NullOr(Schema.String),
  b: Schema.NullOr(Schema.Boolean),
})
const { row } = Path.forSchema(Schema.Struct({ row: Row }))
const MAX = Number.MAX_SAFE_INTEGER

const texts = ['a', 'A', '', ' a', 'a,"b\\{}\'', 'NULL', 'null', '\u{1f600}', '\u{ffff}', 'é', '7']
const rows: ReadonlyArray<typeof Row.Type> = [
  { id: 0, n: null, x: null, s: null, b: null },
  { id: 1, n: MAX, x: 0.1, s: '7', b: true },
  { id: 2, n: -MAX, x: 0.30000000000000004, s: 'A', b: false },
  { id: 3, n: 0, x: 5e-324, s: '\u{ffff}', b: true },
  { id: 4, n: 7, x: 7, s: 'a,"b\\{}\'', b: false },
  ...texts.map((s, at) => ({ id: 5 + at, n: at, x: at + 0.5, s, b: true })),
]

/** `list` with `more` candidates no row holds. */
const longer = <A>(list: ReadonlyArray<A>, more: number, each: (at: number) => A) => [
  ...list,
  ...Array.from({ length: more }, (_, at) => each(at)),
]
const lists = (more: number) => ({
  integers: [row.n, longer([MAX, 0, 7], more, at => 1000 + at)] as const,
  'integers and fractions': [row.n, longer([7, 0.5, MAX], more, at => 1000.5 + at)] as const,
  fractions: [row.x, longer([0.1, 0.3, 5e-324, 1.5], more, at => 1000.25 + at)] as const,
})
const textLists = (more: number) => ({
  texts: longer(['a', 'a,"b\\{}\'', '\u{1f600}', 'NULL', '\u{ffff}'], more, at => `t${at}`),
})
const terms = (
  more: number,
): Readonly<Record<string, Expr.Expr<{ readonly row: typeof Row.Type }, boolean | null>>> =>
  Object.fromEntries([
    ...Object.entries(lists(more)).flatMap(([name, [read, list]]) => [
      [`in ${name}`, Eq.in(read, list)],
      [`in ${name} or null`, Eq.in(read, [...list, null])],
      [`among ${name}`, Eq.among(read, list)],
      [`among ${name} or null`, Eq.among(read, [...list, null])],
      [`not in ${name}`, Bool.not(Eq.in(read, list))],
    ]),
    ...Object.entries(textLists(more)).flatMap(([name, list]) => [
      [`in ${name}`, Eq.in(row.s, list)],
      [`among ${name} or null`, Eq.among(row.s, [...list, null])],
      [`not in ${name}`, Bool.not(Eq.in(row.s, list))],
    ]),
    ['in a boolean', Eq.in(row.b, [true])],
    ['among nulls alone', Eq.among(row.n, [null])],
    ['in nulls alone', Eq.in(row.n, [null])],
    ['among none', Eq.among(row.n, [])],
    ['in none', Eq.in(row.n, [])],
  ])

type Lowered = { readonly text: string; readonly params: ReadonlyArray<unknown> }
interface Store {
  readonly ask: (value: Lowered) => Promise<ReadonlyArray<unknown>>
  readonly close: () => unknown
}

/** Each database's text column folds case, which a comparison by code point does not. */
const postgres = async (): Promise<Store> => {
  const db = await PGlite.create()
  await db.exec(
    `CREATE COLLATION "folded" (provider = icu, locale = '@colStrength=secondary', deterministic = false);
     CREATE TABLE "t" ("id" int, "n" int8, "x" float8, "s" text COLLATE "folded", "b" boolean)`,
  )
  // PGlite's ICU accepts other spellings of the collation and folds nothing under them.
  const folds = await db.query<{ v: boolean }>(`SELECT 'a' = 'A' COLLATE "folded" AS "v"`)
  if (folds.rows[0]?.v !== true) throw new Error('the collation folds no case')
  for (const { id, n, x, s, b } of rows)
    await db.query('INSERT INTO "t" VALUES ($1, $2, $3, $4, $5)', [id, n, x, s, b])
  return {
    ask: async ({ text, params }) =>
      (
        await db.query<{ v: unknown }>(`SELECT ${text} AS "v" FROM "t" ORDER BY "id"`, [...params])
      ).rows.map(({ v }) => v),
    close: () => db.close(),
  }
}

const sqlite = async (): Promise<Store> => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE "t" ("id" int, "n" int, "x" real, "s" text COLLATE NOCASE, "b" int)')
  const insert = db.prepare('INSERT INTO "t" VALUES (?, ?, ?, ?, ?)')
  for (const { id, n, x, s, b } of rows) insert.run(id, n, x, s, b === null ? null : Number(b))
  return {
    ask: async ({ text, params }) =>
      db
        .prepare(`SELECT ${text} AS "v" FROM "t" ORDER BY "id"`)
        .all(...params.map(param => (typeof param === 'string' ? param : Number(param))))
        .map(({ v }) => (v === null ? null : v === 1)),
    close: () => db.close(),
  }
}

describe.each([
  ['postgres', postgres],
  ['sqlite', sqlite],
] as const)('%s', (dialect, open) => {
  let store: Store
  beforeAll(async () => {
    store = await open()
  }, 60_000)
  afterAll(() => store.close())

  it.each([0, 1, 300])('answers a list and %i more as evaluation does', async more => {
    for (const [name, term] of Object.entries(terms(more))) {
      const given = await store.ask(Result.getOrThrow(Sql.toValue(term, { dialect })))
      const wanted = rows.map(held => Result.getOrNull(Expr.evalResult(term, { row: held })))
      expect({ [name]: given }).toEqual({ [name]: wanted })
    }
  })

  it('writes one text for a list of any length, with one parameter for each test', () => {
    const [few, many] = [1, 5000].map(terms)
    for (const [name, term] of Object.entries(few!)) {
      const short = Result.getOrThrow(Sql.toWhere(term, { dialect }))
      const long = Result.getOrThrow(Sql.toWhere(many![name]!, { dialect }))
      expect({ [name]: long.text }).toEqual({ [name]: short.text })
      expect(long.params.length).toBeLessThanOrEqual(name.includes('texts') ? 2 : 1)
    }
  })

  it('gives a query library the same list', () => {
    const columns = {
      postgres: () => pg.pgTable('t', { n: pg.bigint('n', { mode: 'number' }) }),
      sqlite: () => lite.sqliteTable('t', { n: lite.integer('n') }),
    }
    const lowered = Drizzle.toWhere(Eq.in(row.n, [1, 2, 3]), columns[dialect](), { dialect })
    const list = dialect === 'sqlite' ? '[1,2,3]' : '{"1","2","3"}'
    expect(drizzleQuery(dialect, Result.getOrThrow(lowered)).params).toEqual([list])
  })

  const three = Bool.and(Ord.gt(row.n, 1), Bool.and(Ord.lt(row.n, 9), Eq.is(row.b, true)))
  const write = Transition.make({
    state: Row,
    input: Schema.Struct({ n: Schema.Int, s: Schema.String }),
    when: ({ state }) => Ord.gt(state.id, 0),
    apply: ({ state, input }) => [
      Transition.set(state.n, input.n),
      Transition.set(state.s, input.s),
    ],
  })
  const table = {
    postgres: () =>
      pg.pgTable('t', {
        id: pg.integer('id'),
        n: pg.bigint('n', { mode: 'number' }),
        s: pg.text('s'),
        b: pg.boolean('b'),
      }),
    sqlite: () =>
      lite.sqliteTable('t', {
        id: lite.integer('id'),
        n: lite.integer('n'),
        s: lite.text('s'),
        b: lite.integer('b', { mode: 'boolean' }),
      }),
  }[dialect]
  type Door = (
    parameterLimit?: number,
  ) => Result.Result<{ readonly params: ReadonlyArray<unknown> }, { readonly message: string }>
  const doors: Readonly<Record<string, Door>> = {
    'Sql.toWhere': (parameterLimit?: number) => Sql.toWhere(three, { dialect, parameterLimit }),
    'Sql.toValue': (parameterLimit?: number) => Sql.toValue(three, { dialect, parameterLimit }),
    'Sql.toUpdate': (parameterLimit?: number) =>
      Sql.toUpdate('t', write, { n: 1, s: 'a' }, { dialect, parameterLimit }),
    'Drizzle.toWhere': (parameterLimit?: number) =>
      Result.map(Drizzle.toWhere(three, table(), { dialect, parameterLimit }), each =>
        drizzleQuery(dialect, each),
      ),
  }
  it.each(Object.entries(doors))('%s refuses a statement past the limit it is given', (_, door) => {
    const { length } = Result.getOrThrow(door()).params
    expect(length).toBeGreaterThan(1)
    expect(Result.isSuccess(door(length))).toBe(true)
    expect(Result.getOrThrow(Result.flip(door(length - 1))).message).toContain(
      `${dialect} binds at most ${length - 1} parameters in one statement, and this one binds more`,
    )
    expect(Result.isFailure(door(0))).toBe(true)
  })

  const Counts = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const counts = Path.forSchema(Schema.Struct({ row: Counts })).row
  const unbound = Ord.gt(counts.a, counts.b)
  const copy = Transition.make({
    state: Counts,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, state.b)],
  })
  const same = Migration.make({
    from: Counts,
    to: Counts,
    transform: ({ from }) => Rec.make(Counts, { a: from.b, b: from.a }),
  })
  const drizzled = {
    postgres: () => pg.pgTable('t', { a: pg.integer('a'), b: pg.integer('b') }),
    sqlite: () => lite.sqliteTable('t', { a: lite.integer('a'), b: lite.integer('b') }),
  }[dialect]
  type Bound = (parameterLimit?: number) => Result.Result<unknown, { readonly message: string }>
  /** Functions that take a `parameterLimit`, over a statement that binds nothing or little; the others share their renderer. */
  const bounded: Readonly<Record<string, Bound>> = {
    'Sql.toWhere': parameterLimit => Sql.toWhere(unbound, { dialect, parameterLimit }),
    'Sql.toValue': parameterLimit => Sql.toValue(unbound, { dialect, parameterLimit }),
    'Sql.toUpdate': parameterLimit => Sql.toUpdate('t', copy, {}, { dialect, parameterLimit }),
    'Sql.migrationPreflight': parameterLimit =>
      Sql.migrationPreflight('t', same, { dialect, parameterLimit }),
    'Sql.migrationUpdate': parameterLimit =>
      Sql.migrationUpdate('t', same, { dialect, parameterLimit }),
    'Sql.migrationSelect': parameterLimit =>
      Sql.migrationSelect('t', same, { dialect, parameterLimit }),
    'Aggregates.toSql': parameterLimit =>
      AggregatesSql.toSql(
        Aggregates.any(Counts, each => Ord.gt(each.a, each.b)),
        { dialect, parameterLimit },
      ),
    'Stored.toWhere': parameterLimit =>
      Effect.runSync(
        Stored.toWhere(unbound, { dialect, parameterLimit }).pipe(
          Effect.provide(Artifact.EvidenceStore.layerMemory),
          Effect.result,
        ),
      ),
    'Stored.toUpdate': parameterLimit =>
      Effect.runSync(
        Stored.toUpdate('t', copy, {}, { dialect, parameterLimit }).pipe(
          Effect.provide(Artifact.EvidenceStore.layerMemory),
          Effect.result,
        ),
      ),
    'Drizzle.toWhere': parameterLimit =>
      Drizzle.toWhere(unbound, drizzled(), { dialect, parameterLimit }),
    'Drizzle.toUpdate': parameterLimit =>
      Drizzle.toUpdate(copy, {}, drizzled(), { dialect, parameterLimit }),
  }
  it.each(Object.entries(bounded))(
    '%s refuses a limit that is no count, whatever the statement binds',
    (_, door) => {
      expect(
        Result.match(door(), { onFailure: ({ message }) => message, onSuccess: () => 'taken' }),
      ).toBe('taken')
      const said = [NaN, -1, 1.5, Infinity, -Infinity, 2 ** 53, JSON.parse('"7"')].map(limit =>
        Result.match(door(limit), {
          onFailure: ({ message }) => message,
          onSuccess: () => 'taken',
        }),
      )
      expect(said).toEqual(
        ['NaN', '-1', '1.5', 'Infinity', '-Infinity', '9007199254740992', 'a string'].map(shown =>
          expect.stringContaining(`parameterLimit is ${shown}, which is no count of parameters`),
        ),
      )
    },
  )

  it('takes a limit of 0 for a statement that binds nothing', () => {
    expect(Sql.toWhere(unbound, { dialect, parameterLimit: 0 })).toEqual(
      Sql.toWhere(unbound, { dialect }),
    )
  })
})

/** PGlite has no form of a JavaScript array for an enum, and a `uuid` has no `=` with `text`. */
it('asks an enum or a uuid column of a list', async () => {
  const db = await PGlite.create()
  const ids = [
    '6f1b7d3e-0c53-4f0e-9b0c-2a4a4a3c9d10',
    '0b2f5b6a-7a57-4b52-8a41-5f0d6f0c1e22',
  ] as const
  await db.exec(`CREATE TYPE mood AS ENUM ('sad', 'ok'); CREATE TABLE "u" ("m" mood, "k" uuid);
    INSERT INTO "u" VALUES ('sad', '${ids[0]}'), ('ok', '${ids[1]}')`)
  const table = pg.pgTable('u', { m: pg.pgEnum('mood', ['sad', 'ok'])('m'), k: pg.uuid('k') })
  const U = Schema.Struct({ m: Schema.Literals(['sad', 'ok']), k: Schema.String })
  const held = Path.forSchema(Schema.Struct({ row: U })).row
  const asked = async (term: Expr.Expr<{ readonly row: typeof U.Type }, boolean | null>) => {
    const { text, params } = drizzleQuery(
      'postgres',
      Result.getOrThrow(Drizzle.toWhere(term, table, { dialect: 'postgres' })),
    )
    return (await db.query(`SELECT "m" FROM "u" WHERE ${text}`, [...params])).rows
  }
  expect(await asked(Eq.in(held.m, ['ok']))).toEqual([{ m: 'ok' }])
  expect(await asked(Eq.in(held.k, [ids[0]]))).toEqual([{ m: 'sad' }])
  await db.close()
}, 60_000)
