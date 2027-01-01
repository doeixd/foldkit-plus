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
import { Node, Path, type Expression } from '@doeixd/metakit'
import { evalNode, residualizeNode, settleNode, Settled } from '@doeixd/metakit/build'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { bigint, doublePrecision, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Order,
  evaluateEach,
  Relation,
  type EntityEnv,
  type Predicate,
} from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, query } from '../src/index.js'
import { postgres } from '../src/pg.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Fields = Entity.define(
  'Row',
  Schema.Struct({
    id: Schema.String,
    m: Schema.NullOr(Schema.Int),
    r: Schema.NullOr(Schema.Number),
    name: Schema.NullOr(Schema.String),
  }),
)
const { Row } = Entity.relate(
  { Row: Fields },
  { Row: { peer: Relation.one(Fields, { optional: true }) } },
)
const { id, m, r, name } = Row.fields

type Stored = {
  readonly id: string
  readonly m: number | null
  readonly r: number | null
  readonly name: string | null
  readonly peer: string | null
}
const nothing = { m: null, r: null, name: null, peer: null }
/** `m + m` of the row `past` is past the safe range, so evaluation refuses it. */
const plainRows: ReadonlyArray<Stored> = [
  { ...nothing, id: 'none' },
  { ...nothing, id: 'past', m: 2 ** 52, r: 1.5, name: 'a' },
  { ...nothing, id: 'small', m: 3, r: 2.5, name: 'b' },
  { ...nothing, id: 'infinite', r: Infinity },
]
/** What evaluation refuses as it stands, and one of the two databases cannot store. */
const nul = { ...nothing, id: 'nul', name: 'a\u0000b' }
const nan = { ...nothing, id: 'nan', r: NaN }
/** `stored`, and for each a row that links to it. */
const linked = (stored: ReadonlyArray<Stored>): ReadonlyArray<Stored> =>
  [...stored, ...stored.map(row => ({ ...nothing, id: `to-${row.id}`, peer: row.id }))].sort(
    (a, b) => (a.id < b.id ? -1 : 1),
  )
const rows = linked([...plainRows, nul, nan])
const absent = { q: null, list: null, search: null, names: null }

const inputs = {
  q: Schema.NullOr(Schema.Int),
  list: Schema.NullOr(Schema.Array(Schema.Int)),
  search: Schema.NullOr(Schema.String),
  names: Schema.NullOr(Schema.Array(Schema.String)),
}
const q = Expr.input('q', inputs.q)
const list = Expr.input('list', Schema.Array(Schema.Int))
const search = Expr.input('search', inputs.search)
const names = Expr.input('names', Schema.Array(Schema.String))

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
]
/** A number and a text that may themselves be refused, each beside a null. */
const ofFields = (
  number: Expression<EntityEnv, number | null>,
  written: Expression<EntityEnv, string | null>,
): ReadonlyArray<readonly [string, Predicate]> => [
  ['in(number, null)', Expr.in(number, list)],
  ['in(number, none)', Expr.in(number, [])],
  ['add(number, null)', Expr.gt(Expr.add(number, q), 0)],
  ['eq(number, null)', Expr.eq(number, q)],
  ['lt(null, number)', Expr.lt(q, number)],
  ['in(text, null)', Expr.in(written, names)],
  ['in(text, none)', Expr.in(written, [])],
  ['eq(text, null)', Expr.eq(written, search)],
  ['lt(text, null)', Expr.lt(written, search, { collation: Collation.binary })],
  ['contains(text, null)', Expr.contains(written, search)],
]
const wrapped = (each: ReadonlyArray<readonly [string, Predicate]>) =>
  each.flatMap(([called, term]) =>
    Object.entries(around).map(([wrapper, wrap]) => [`${wrapper}: ${called}`, wrap(term)] as const),
  )
const own = wrapped(ofFields(Expr.field(r), Expr.field(name)))
const terms = [...wrapped(calls), ...own]
const reached = wrapped(
  ofFields(Expr.path(Row.relations.peer, r), Expr.path(Row.relations.peer, name)),
)
/** Each term asked of the row a link leads to, beside the same one over a row that holds those fields. */
const linkedTerms = reached.map(([named, term], at) => [named, term, own[at]![1]] as const)

/**
 * An Entity's text is declared to hold no NUL and a write refuses one, so a fold and a column's SQL
 * rest on that (semantics.md §1, "SQL columns"). The row that holds one all the same is asked only
 * about a membership, whose null rests on nothing the needle holds.
 */
const askable =
  (named: string) =>
  (row: { readonly id: string }): boolean =>
    !row.id.endsWith('nul') || named.includes('in(')
const env = (row: object) => ({ row, input: absent })
/** What evaluation gives: a truth, null, or that it is refused. */
const plain = (value: unknown): unknown => (Node.isRefusal(value) ? 'refused' : value)
const reference = (term: Predicate, row: object) => plain(evalNode(Path.nodeOf(term), env(row)))

const asQuery = (term: Predicate) =>
  Query.define('Rows', inputs, () =>
    Query.from(Row).pipe(Query.where(term), Query.orderBy(Order.asc(id))),
  )

const wrong = (
  check: (
    term: Predicate,
    rows: ReadonlyArray<Stored>,
  ) => { readonly got: unknown; readonly want: unknown },
) =>
  terms.flatMap(([named, term]) => {
    const { got, want } = check(term, rows.filter(askable(named)))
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
      wrong((term, rows) => {
        const left = residualizeNode(Path.nodeOf(term), { input: absent })
        return {
          got: rows.map(row => plain(evalNode(left, env(row)))),
          want: rows.map(row => reference(term, row)),
        }
      }),
    ).toEqual([])
  })

  it('is settled by the inputs alone only where every row answers so', () => {
    expect(
      wrong((term, rows) => {
        const want = rows.map(row => reference(term, row))
        return Settled.$match(settleNode(Path.nodeOf(term), { input: absent }), {
          Known: ({ value }) => ({ got: rows.map(() => plain(value)), want }),
          Open: () => ({ got: want, want }),
        })
      }),
    ).toEqual([])
  })

  it('is matched and refused in memory as evaluation says', () => {
    expect(
      wrong((term, rows) => {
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

const lite = sqliteTable('rows', {
  id: text('id').primaryKey(),
  m: integer('m'),
  r: real('r'),
  name: text('name'),
  peer: text('peer'),
})
const pg = pgTable('rows', {
  id: pgText('id').primaryKey(),
  m: bigint('m', { mode: 'number' }),
  r: doublePrecision('r'),
  name: pgText('name'),
  peer: pgText('peer'),
})
const Lite = bind({ Row }, { Row: { table: lite, relations: { peer: { field: lite.peer } } } })
const Pg = bind({ Row }, { Row: { table: pg, relations: { peer: { field: pg.peer } } } })

describe.each(['SQLite', 'PGlite'] as const)('%s', store => {
  const entity = store === 'SQLite' ? Lite.Row : Pg.Row
  const held = linked([...plainRows, store === 'SQLite' ? nul : nan])
  const pglite = startPglite(PGlite)
  let db: ReturnType<typeof databaseLayer>
  beforeAll(async () => {
    if (store === 'SQLite') {
      const client = new DatabaseSync(':memory:')
      client.exec(
        'create table rows (id text primary key, m integer, r real, name text, peer text)',
      )
      const insert = client.prepare('insert into rows values (?, ?, ?, ?, ?)')
      for (const row of held) insert.run(row.id, row.m, row.r, row.name, row.peer)
      db = databaseLayer(drizzle({ client }))
    } else {
      await pglite.exec(
        'create table rows (id text primary key, m bigint, r double precision, name text, peer text)',
      )
      for (const row of held)
        await pglite.query('insert into rows values ($1, $2, $3, $4, $5)', [
          row.id,
          row.m,
          row.r,
          row.name,
          row.peer,
        ])
      db = databaseLayer(drizzlePg({ client: pglite }))
    }
  })
  afterAll(() => pglite.close())

  /** Each term whose rows are not the ones `holds` says, with both. */
  const faults = async (
    asked: ReadonlyArray<readonly [string, Predicate, (row: Stored) => boolean]>,
  ): Promise<ReadonlyArray<string>> => {
    const found: Array<string> = []
    for (const [named, term, holds] of asked) {
      const page = await Effect.runPromise(
        query(asQuery(term), { entity })
          .run({ input: absent, window: { first: 99 }, principal: undefined })
          .pipe(Effect.provide(db), Effect.result),
      )
      const got = Result.isFailure(page)
        ? page.failure.message
        : page.success.edges.filter(askable(named)).map(e => e.id)
      const want = held
        .filter(askable(named))
        .filter(holds)
        .map(row => row.id)
      if (JSON.stringify(got) !== JSON.stringify(want))
        found.push(`${named}: ${JSON.stringify(got)}, where evaluation gives ${want}`)
    }
    return found
  }

  it('shows the rows evaluation says hold, and no other', async () => {
    expect(
      await faults(
        terms.map(([named, term]) => [named, term, row => reference(term, row) === true] as const),
      ),
    ).toEqual([])
  }, 60_000)

  it('and where a link leads to the field asked', async () => {
    const at = new Map(held.map(row => [row.id, row]))
    expect(
      await faults(
        linkedTerms.map(([named, term, ofRow]) => {
          const holds = (row: Stored) => {
            const { r, name } = (row.peer === null ? undefined : at.get(row.peer)) ?? nothing
            return reference(ofRow, { ...row, r, name }) === true
          }
          return [named, term, holds] as const
        }),
      ),
    ).toEqual([])
  }, 60_000)
})
