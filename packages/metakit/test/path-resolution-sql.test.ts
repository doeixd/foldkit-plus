import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Opt, Ord, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { dialects, open, pgArray, sqlValue, type Database } from './support/sqlStress.js'

const Numbers = Schema.Record(Schema.String, Schema.Int)
const Row = Schema.Struct({
  prices: Numbers,
  held: Schema.Record(Schema.String, Schema.Option(Schema.Int)),
  nums: Schema.Array(Schema.Int),
  choice: Schema.Union([
    Schema.Struct({ tag: Schema.Literal('Y'), n: Schema.Int }),
    Schema.Struct({ tag: Schema.Literal('N') }),
  ]),
  extra: Schema.StructWithRest(Schema.Struct({ base: Schema.Int }), [Numbers]),
  groups: Schema.Record(Schema.String, Numbers),
})
type Row = typeof Row.Type
type Env = { readonly row: Row }

const rows: readonly Row[] = [
  {
    prices: { apple: 7, '0': -1 },
    held: { n: Option.some(7) },
    nums: [7, -1],
    choice: { tag: 'Y', n: 7 },
    extra: { base: 0, n: 7 },
    groups: { a: { '0': 7 } },
  },
  {
    prices: { apple: -1, '0': 7 },
    held: { n: Option.none() },
    nums: [-1, 7],
    choice: { tag: 'Y', n: -1 },
    extra: { base: 7, n: -1 },
    groups: { a: { '0': -1 } },
  },
  {
    prices: {},
    held: {},
    nums: [],
    choice: { tag: 'N' },
    extra: { base: 7 },
    groups: {},
  },
  {
    prices: { '0': 0 },
    held: { n: Option.some(-1) },
    nums: [1],
    choice: { tag: 'Y', n: 0 },
    extra: { base: 0, n: 8 },
    groups: { a: {} },
  },
]

const { row } = Path.forEnv({ row: Row })
// Variable positions and variant-only fields are runtime bindings. Check their
// actual declaration before using them in the same numeric comparisons.
const integer = (parent: Path.Path<Env, unknown>, key: string) => {
  const child: unknown = Reflect.get(parent, key)
  if (!Path.isPath(child) || Option.getOrThrow(Path.astOf(child)) !== Schema.Int.ast)
    throw new Error('Expected an integer path for ' + key)
  return Expr.fromNode<Env, number | null>(Path.nodeOf(child))
}

const comparisons = (value: Expr.Expr<Env, number | null>) => ({
  equal: Eq.is(value, 7),
  different: Eq.isNot(value, 7),
  nullable: Eq.equals(value, 7),
  absent: Opt.isNone(value),
  present: Opt.isSome(value),
  below: Ord.lt(value, 7),
  above: Ord.gt(value, 0),
  atMost: Ord.lte(value, 7),
  atLeast: Ord.gte(value, 7),
  negated: Bool.not(Ord.gt(value, 0)),
  conjunction: Bool.and(Opt.isSome(value), Ord.gt(value, 0)),
  disjunction: Bool.or(Opt.isNone(value), Ord.gt(value, 0)),
  nested: Bool.not(Bool.or(Eq.is(value, 7), Ord.lt(value, 0))),
})

const places = {
  field: row.extra.base!,
  array: integer(row.nums, '0'),
  variant: integer(row.choice, 'n'),
}

/** Keys no Schema names, for which a flattened table has no column. */
const openKeys = {
  record: row.prices['apple']!,
  numeric: row.prices['0']!,
  option: row.held['n']!,
  rest: row.extra['n']!,
  nestedNumeric: row.groups['a']!['0']!,
}

describe.each(dialects)('%s reads declared paths', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
    const list = dialect === 'postgres' ? 'bigint[]' : 'text'
    await db.exec(`CREATE TABLE samples (
      id integer, extra_base bigint, nums ${list}, choice_n bigint)`)
    const params = Array.from({ length: 4 }, (_, i) =>
      dialect === 'postgres' ? '$' + (i + 1) : '?',
    )
    for (const [id, sample] of rows.entries()) {
      expect(Schema.is(Row)(sample)).toBe(true)
      const { nums, choice, extra } = sample
      Result.getOrThrow(
        await db.run(`INSERT INTO samples VALUES (${params.join(', ')})`, [
          id,
          extra.base,
          dialect === 'postgres' ? pgArray(2, nums) : JSON.stringify(nums),
          'n' in choice ? choice.n : null,
        ]),
      )
    }
  }, 30_000)
  afterAll(() => db.close())

  it.each(Object.entries(openKeys))('declines %s, a key with no column', (_, place) => {
    for (const term of Object.values(comparisons(place))) {
      expect(rows.map(row => Expr.evaluate(term, { row }))).toHaveLength(rows.length)
      for (const found of [Sql.toValue(term, { dialect }), Sql.toWhere(term, { dialect })]) {
        expect(Result.isFailure(found)).toBe(true)
        if (Result.isFailure(found)) expect(found.failure.message).toMatch(/key of an open record/)
      }
    }
  })

  for (const [name, place] of Object.entries(places)) {
    it.each(Object.entries(comparisons(place)))(name + ' %s', async (_, term) => {
      const expected = rows.map(row => Expr.evaluate(term, { row }))
      const value = Result.getOrThrow(Sql.toValue(term, { dialect }))
      const got = Result.getOrThrow(
        await db.run(`SELECT (${value.text}) AS answer FROM samples ORDER BY id`, value.params),
      )
      expect(got.map(item => sqlValue('boolean', item['answer']))).toEqual(expected)
      const where = Result.getOrThrow(Sql.toWhere(term, { dialect }))
      const kept = Result.getOrThrow(
        await db.run(`SELECT id FROM samples WHERE ${where.text} ORDER BY id`, where.params),
      )
      expect(kept.map(item => item['id'])).toEqual(
        expected.flatMap((v, i) => (v === true ? [i] : [])),
      )
    })
  }
})
