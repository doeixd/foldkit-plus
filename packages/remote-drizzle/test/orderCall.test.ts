/**
 * A list ordered by a call, compiled to SQL and paged by its keys: every page
 * of it, on SQLite and on Postgres, joins up to the order the reference
 * interpreter gives. expr-operations-DESIGN §8.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { PgDialect, integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'
import { Effect, Schema } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Operators,
  Order,
  Query as Relational,
  evaluate,
  type AnyQuery,
} from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileOrderBy } from '../src/compile.js'
import { DrizzleOperators, databaseLayer, entity, orderByTerms, query } from '../src/index.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Part = Entity.define(
  'Part',
  Schema.Struct({ id: Schema.String, code: Schema.String, rank: Schema.Int }),
).pipe(Entity.annotateMembers({ code: Collation.of(Collation.binary) }))
const { fields } = Part

const distance = Expr.operator('acme.distance', {
  input: [Schema.Int, Schema.Int],
  output: Schema.Int,
})
const joined = Expr.operator('acme.joined', {
  input: [Schema.String, Schema.String],
  output: Schema.String,
  collation: 'operands',
})
/** How many characters a code has: a number that inherits its text's collation. */
const width = Expr.operator('acme.width', {
  input: [Schema.String],
  output: Schema.Int,
  collation: 'required',
})
/** A distance from zero, defined by the primitive one: compiled as what it means. */
const size = Expr.operator('acme.size', {
  input: [Schema.Int],
  output: Schema.Int,
  definedAs: rank => distance(rank, 0),
})
const operators = {
  memory: Operators.merge(
    Operators.kernel,
    Operators.memory(
      Operators.implement(distance, (rank, target) => Math.abs(rank - target)),
      Operators.implement(joined, (left, right) => `${left}${right}`),
      Operators.implement(width, code => [...code].length),
    ),
  ),
  sql: DrizzleOperators.merge(
    DrizzleOperators.kernel,
    DrizzleOperators.make(
      DrizzleOperators.implement(
        distance,
        ({ args: [rank, target] }) => sql`abs(${rank} - ${target})`,
      ),
      DrizzleOperators.implement(joined, ({ args: [left, right] }) => sql`(${left} || ${right})`),
      DrizzleOperators.implement(width, ({ args: [code] }) => sql`length(${code})`),
    ),
  ),
}

const target = Expr.input('target', Schema.Int)
const Sort = Schema.NullOr(
  Schema.Struct({
    by: Schema.Literals(['near', 'code']),
    direction: Schema.Literals(['asc', 'desc']),
  }),
)
const sort = Expr.input('sort', Sort)
const bodies = {
  Nearest: Relational.from(Part).pipe(Relational.orderBy(Order.asc(distance(fields.rank, target)))),
  Farthest: Relational.from(Part).pipe(
    Relational.orderBy(Order.desc(distance(fields.rank, target))),
  ),
  // ASCII case folded, though `code` itself is binary: the term's collation is the call's.
  Folded: Relational.from(Part).pipe(
    Relational.orderBy(Order.asc(joined(fields.code, '!'), { collation: Collation.asciiFold })),
  ),
  Bigger: Relational.from(Part).pipe(Relational.orderBy(Order.desc(size(fields.rank)))),
  // Binary, the collation `code` gives the call.
  Joined: Relational.from(Part).pipe(Relational.orderBy(Order.asc(joined(fields.code, '!')))),
  Widest: Relational.from(Part).pipe(Relational.orderBy(Order.desc(width(fields.code)))),
  CodeFolded: Relational.from(Part).pipe(
    Relational.orderBy(Order.asc(fields.code, { collation: Collation.asciiFold })),
  ),
  Chosen: Relational.from(Part).pipe(
    Relational.orderBy(
      Order.chosen(sort, { near: distance(fields.rank, target), code: fields.code }),
    ),
  ),
}
const Input = { target: Schema.Int, sort: Sort }
const descriptorOf = (name: keyof typeof bodies) => ({
  ...Query.make(name, { Input, Result: Query.connection(Part) }),
  body: bodies[name],
})

const rows = [
  { id: 'p1', code: 'b', rank: 3 },
  { id: 'p2', code: 'A', rank: 7 },
  { id: 'p3', code: 'a', rank: 5 },
  { id: 'p4', code: 'B', rank: 5 },
  { id: 'p5', code: 'c', rank: 9 },
  { id: 'p6', code: 'C', rank: 1 },
  { id: 'p7', code: '_', rank: 5 },
  { id: 'p8', code: 'b', rank: 6 },
  // Code point order and a locale's disagree on these: a locale passes over the
  // hyphen (`ab` before `a-c`) and puts `é` beside `e`, not after `z`.
  { id: 'p9', code: 'a-c', rank: 2 },
  { id: 'p10', code: 'ab', rank: 4 },
  { id: 'p11', code: 'é', rank: 8 },
  { id: 'p12', code: 'f', rank: 10 },
]
const create = 'create table parts (id text primary key, code text not null, rank integer not null)'
const sqliteParts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  rank: integer('rank').notNull(),
})
const pgParts = pgTable('parts', {
  id: pgText('id').primaryKey(),
  code: pgText('code').notNull(),
  rank: pgInteger('rank').notNull(),
})

const sqlite = new DatabaseSync(':memory:')
sqlite.exec(create)
for (const row of rows)
  sqlite.prepare('insert into parts values (?, ?, ?)').run(row.id, row.code, row.rank)
const pglite = startPglite(PGlite)
beforeAll(async () => {
  await pglite.exec(create)
  for (const row of rows) {
    await pglite.query('insert into parts values ($1, $2, $3)', [row.id, row.code, row.rank])
  }
}, 60_000)
afterAll(async () => {
  sqlite.close()
  await pglite.close()
})

/**
 * A Postgres whose database collates by a locale, which PGlite's cannot
 * (expr-operations-DESIGN §15, question 11): only there does an order that
 * left out its collation read differently. Set `FOLDKIT_LOCALE_PG` as
 * conformance.test.ts says to run against one.
 */
const localePg = process.env.FOLDKIT_LOCALE_PG
const localeDb = drizzleNodePg(localePg ?? 'postgres://unnamed')
beforeAll(async () => {
  if (localePg === undefined) return
  await localeDb.execute(sql.raw('drop table if exists parts'))
  await localeDb.execute(sql.raw(create))
  for (const row of rows)
    await localeDb.execute(sql`insert into parts values (${row.id}, ${row.code}, ${row.rank})`)
}, 60_000)
afterAll(() => localeDb.$client.end())

const backends = [
  [
    'SQLite',
    true,
    () => ({
      target: entity('Part', sqliteParts, { operators }),
      layer: databaseLayer(drizzle({ client: sqlite })),
    }),
  ],
  [
    'Postgres',
    true,
    () => ({
      target: entity('Part', pgParts, { operators }),
      layer: databaseLayer(drizzlePg({ client: pglite })),
    }),
  ],
  [
    'Postgres in a locale',
    localePg !== undefined,
    () => ({
      target: entity('Part', pgParts, { operators }),
      layer: databaseLayer(localeDb),
    }),
  ],
] as const

/** Every id the query lists, a page of `size` at a time, each page after the last one's cursor. */
const paged = async (
  name: keyof typeof bodies,
  input: Readonly<Record<string, unknown>>,
  backend: (typeof backends)[number][2],
  size: number,
) => {
  const { target: binding, layer } = backend()
  const run = query(descriptorOf(name), { entity: binding })
  const ids: Array<string> = []
  let after: string | undefined
  for (let page = 0; page < rows.length; page++) {
    const answer = await Effect.runPromise(
      run
        .run({
          input: { target: 0, sort: null, ...input },
          window: after === undefined ? { first: size } : { first: size, after },
          principal: null,
        })
        .pipe(Effect.provide(layer)),
    )
    ids.push(...answer.edges.map(edge => edge.id))
    if (answer.end._tag !== 'Cursor') return ids
    after = answer.end.cursor
  }
  throw new Error('the pages never ended')
}

/** The order the reference interpreter gives the same rows. */
const reference = (body: AnyQuery, input: Readonly<Record<string, unknown>>) =>
  evaluate(body, { target: 0, sort: null, ...input }, rows, { operators: operators.memory }).map(
    row => row.id,
  )

const cases: ReadonlyArray<readonly [keyof typeof bodies, Readonly<Record<string, unknown>>]> = [
  ['Nearest', { target: 5 }],
  ['Farthest', { target: 5 }],
  ['Folded', {}],
  ['Bigger', {}],
  ['Joined', {}],
  ['CodeFolded', {}],
  ['Widest', {}],
  ['Chosen', { target: 6, sort: { by: 'near', direction: 'desc' } }],
]

describe.each(backends)('A list ordered by a call on %s', (_, runs, backend) => {
  it.skipIf(!runs).each(cases)(
    'pages %s as the reference orders it, ties by id, at every page size',
    async (name, input) => {
      const expected = reference(bodies[name], input)
      // The fixture's order differs from its ids', so a page that ignored the call would show.
      expect(expected).not.toEqual([...expected].sort())
      for (const size of [1, 2, 3])
        expect(await paged(name, input, backend, size)).toEqual(expected)
    },
  )
})

describe('A call order compiled', () => {
  it('casts its parameter on Postgres and says where nulls go', () => {
    const terms = compileOrderBy(
      bodies.Nearest,
      entity('Part', pgParts, { operators }),
      { target: 5, sort: null },
      'Nearest',
    )
    const [first] = orderByTerms(terms, 'forward')
    expect(new PgDialect().sqlToQuery(first!).sql).toBe(
      `NULLIF(NULLIF(NULLIF(abs("parts"."rank" - cast($1 as integer)), 'NaN'::float8), 'Infinity'::float8), '-Infinity'::float8) + 0 asc nulls last`,
    )
  })

  it('folds text under its collation, on Postgres as lower(… collate "C")', () => {
    const terms = compileOrderBy(
      bodies.Folded,
      entity('Part', pgParts, { operators }),
      {},
      'Folded',
    )
    const [first] = orderByTerms(terms, 'forward')
    expect(new PgDialect().sqlToQuery(first!).sql).toBe(
      'lower(("parts"."code" || $1) COLLATE "C") asc nulls last',
    )
  })

  it('names the binary collation of a text call, which a database in a locale would not give', () => {
    const [pg] = orderByTerms(
      compileOrderBy(bodies.Joined, entity('Part', pgParts, { operators }), {}, 'Joined'),
      'forward',
    )
    expect(new PgDialect().sqlToQuery(pg!).sql).toBe(
      '(("parts"."code" || $1) collate "C") asc nulls last',
    )
  })

  it('is refused at registration by a binding that cannot run it, a chosen alternative too', () => {
    const bare = entity('Part', sqliteParts)
    for (const name of ['Nearest', 'Chosen'] as const) {
      expect(() => query(descriptorOf(name), { entity: bare })).toThrow(
        `query "${name}" needs acme.distance, which this compiler does not run`,
      )
    }
  })
})
