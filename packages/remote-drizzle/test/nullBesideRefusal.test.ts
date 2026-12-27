// @vitest-environment node
/**
 * A simplification that knows a call's answer from one operand may drop the
 * other only where that one cannot be refused: a refusal decides before a null
 * (`packages/metakit/docs/semantics.md` §1). Every operator that takes two
 * operands, over every pair of a null, a constant, a field and a sum past the
 * safe range, inside every connective that could hide a refusal, is asked of
 * each reader that simplifies. The reference is metakit's plain evaluation,
 * which has the whole row and folds nothing.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Node, type Expression } from '@doeixd/metakit'
import { evalNode, residualizeNode, settleNode, Settled } from '@doeixd/metakit/build'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { bigint, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import { Entity, Expr, Order, evaluateEach, type EntityEnv, type Predicate } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, query } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

const Row = Entity.define(
  'Row',
  Schema.Struct({
    id: Schema.String,
    m: Schema.NullOr(Schema.Int),
    name: Schema.NullOr(Schema.String),
  }),
)
const { id, m, name } = Row.fields
/** `m + m` of the row \`past\` is past the safe range, so evaluation refuses it. */
const rows = [
  { id: 'none', m: null, name: null },
  { id: 'past', m: 2 ** 52, name: 'a' },
  { id: 'small', m: 3, name: 'b' },
]
const absent = { q: null, list: null, search: null }

const inputs = {
  q: Schema.NullOr(Schema.Int),
  list: Schema.NullOr(Schema.Array(Schema.Int)),
  search: Schema.NullOr(Schema.String),
}
const q = Expr.input('q', inputs.q)
const list = Expr.input('list', Schema.Array(Schema.Int))
const search = Expr.input('search', inputs.search)

const past = Expr.add(m, m)
const numbers: Readonly<Record<string, Num>> = {
  null: q,
  'a constant': Expr.literal(3),
  'a field': Expr.field(m),
  'a refused sum': past,
}
const truths = {
  null: Expr.eq(q, 1),
  'a field': Expr.eq(m, 3),
  'a refused sum': Expr.gt(past, 1),
}
type Num = Expression<EntityEnv, number | null>

const overNumbers: Readonly<Record<string, (left: Num, right: Num) => Predicate>> = {
  add: (left, right) => Expr.gt(Expr.add(left, right), 0),
  sub: (left, right) => Expr.gt(Expr.sub(left, right), 0),
  eq: (left, right) => Expr.eq(left, right),
  lt: (left, right) => Expr.lt(left, right),
  lte: (left, right) => Expr.lte(left, right),
  gt: (left, right) => Expr.gt(left, right),
  gte: (left, right) => Expr.gte(left, right),
}
const overTruths: Readonly<Record<string, (left: Predicate, right: Predicate) => Predicate>> = {
  and: (left, right) => Expr.and(left, right),
  or: (left, right) => Expr.or(left, right),
}

/** Each way a condition can read another's null as a value. */
const around: Readonly<Record<string, (term: Predicate) => Predicate>> = {
  itself: term => term,
  not: term => Expr.not(term),
  isNull: term => Expr.isNull(term),
  isNotNull: term => Expr.isNotNull(term),
  'or with a field': term => Expr.or(Expr.isNull(term), Expr.eq(m, 3)),
  'isNull of an and with null': term => Expr.isNull(Expr.and(term, Expr.eq(q, 1))),
}

const calls: ReadonlyArray<readonly [string, Predicate]> = [
  ...Object.entries(overNumbers).flatMap(([operator, call]) =>
    Object.entries(numbers).flatMap(([left, a]) =>
      Object.entries(numbers).map(
        ([right, b]) => [`${operator}(${left}, ${right})`, call(a, b)] as const,
      ),
    ),
  ),
  ...Object.entries(overTruths).flatMap(([operator, call]) =>
    Object.entries(truths).flatMap(([left, a]) =>
      Object.entries(truths).map(
        ([right, b]) => [`${operator}(${left}, ${right})`, call(a, b)] as const,
      ),
    ),
  ),
  ...Object.entries(numbers).flatMap(
    ([needle, a]) =>
      [
        [`in(${needle}, null)`, Expr.in(a, list)],
        [`in(${needle}, a constant)`, Expr.in(a, [3])],
      ] as const,
  ),
  ['contains(a field, null)', Expr.contains(name, search)],
]
const terms = calls.flatMap(([called, term]) =>
  Object.entries(around).map(([wrapper, wrap]) => [`${wrapper}: ${called}`, wrap(term)] as const),
)

const env = (row: object) => ({ row, input: absent })
/** What evaluation gives: a truth, null, or that it is refused. */
const plain = (value: unknown): unknown => (Node.isRefusal(value) ? 'refused' : value)
const reference = (term: Predicate, row: object) => plain(evalNode(term.node, env(row)))

const asQuery = (term: Predicate) =>
  Query.define('Rows', inputs, () =>
    Query.from(Row).pipe(Query.where(term), Query.orderBy(Order.asc(id))),
  )

const wrong = (check: (term: Predicate) => { readonly got: unknown; readonly want: unknown }) =>
  terms.flatMap(([named, term]) => {
    const { got, want } = check(term)
    return JSON.stringify(got) === JSON.stringify(want)
      ? []
      : [`${named}: ${JSON.stringify(got)}, where evaluation gives ${JSON.stringify(want)}`]
  })

describe('a null operand beside one evaluation refuses', () => {
  it('is met by the terms: some are refused, some null, some true', () => {
    const answers = new Set(terms.flatMap(([, term]) => rows.map(row => reference(term, row))))
    expect(answers).toEqual(new Set(['refused', null, true, false]))
  })

  it('answers the same once metakit has simplified it by the inputs', () => {
    expect(
      wrong(term => {
        const left = residualizeNode(term.node, { input: absent })
        return {
          got: rows.map(row => plain(evalNode(left, env(row)))),
          want: rows.map(row => reference(term, row)),
        }
      }),
    ).toEqual([])
  })

  it('is settled by the inputs alone only where every row answers so', () => {
    expect(
      wrong(term => {
        const want = rows.map(row => reference(term, row))
        return Settled.$match(settleNode(term.node, { input: absent }), {
          Known: ({ value }) => ({ got: rows.map(() => plain(value)), want }),
          Open: () => ({ got: want, want }),
        })
      }),
    ).toEqual([])
  })

  it('is matched and refused in memory as evaluation says', () => {
    expect(
      wrong(term => {
        const { matched, refused } = evaluateEach(asQuery(term).body, absent, rows)
        return {
          got: [matched.map(row => row.id), refused.map(row => row.id)],
          want: [true, 'refused'].map(answer =>
            rows.filter(row => reference(term, row) === answer).map(row => row.id),
          ),
        }
      }),
    ).toEqual([])
  })
})

const Lite = bind(
  { Row },
  {
    Row: {
      table: sqliteTable('rows', {
        id: text('id').primaryKey(),
        m: integer('m'),
        name: text('name'),
      }),
    },
  },
)
const Pg = bind(
  { Row },
  {
    Row: {
      table: pgTable('rows', {
        id: pgText('id').primaryKey(),
        m: bigint('m', { mode: 'number' }),
        name: pgText('name'),
      }),
    },
  },
)
const insert = `insert into rows values ${rows
  .map(row => `('${row.id}', ${row.m}, ${row.name === null ? null : `'${row.name}'`})`)
  .join(', ')}`

describe.each(['SQLite', 'PGlite'] as const)('%s', store => {
  const pglite = new PGlite()
  let db: ReturnType<typeof databaseLayer>
  beforeAll(async () => {
    if (store === 'SQLite') {
      const client = new DatabaseSync(':memory:')
      client.exec(`create table rows (id text primary key, m integer, name text); ${insert}`)
      db = databaseLayer(drizzle({ client }))
    } else {
      await pglite.exec(`create table rows (id text primary key, m bigint, name text); ${insert}`)
      db = databaseLayer(drizzlePg({ client: pglite }))
    }
  })
  afterAll(() => pglite.close())

  it('shows the rows evaluation says hold, and no other', async () => {
    const entity = store === 'SQLite' ? Lite.Row : Pg.Row
    const faults: Array<string> = []
    for (const [named, term] of terms) {
      const page = await Effect.runPromise(
        query(asQuery(term), { entity })
          .run({ input: absent, window: { first: 9 }, principal: undefined })
          .pipe(Effect.provide(db), Effect.result),
      )
      const got = Result.isFailure(page) ? page.failure.message : page.success.edges.map(e => e.id)
      const want = rows.filter(row => reference(term, row) === true).map(row => row.id)
      if (JSON.stringify(got) !== JSON.stringify(want))
        faults.push(`${named}: ${JSON.stringify(got)}, where evaluation gives ${want}`)
    }
    expect(faults).toEqual([])
  }, 60_000)
})
