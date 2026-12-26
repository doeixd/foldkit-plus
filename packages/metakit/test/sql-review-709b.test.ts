/**
 * The second half of the outside SQL review (#709): inputs where `Sql.toValue`,
 * `Sql.toWhere` or `Sql.toUpdate` answered differently from `Expr.evalResult`
 * or `Transition.step`, each on Postgres (PGlite) and SQLite (`node:sqlite`).
 * A literal's SQL type, a nullable key, a write under a null parent, a
 * floating related sum, a bound integer on SQLite, conditionals whose arms
 * differ in kind, a match with no case, a product of tiny floats, and a wide
 * literal beside an `INTEGER` column.
 * `pnpm mutate packages/metakit/test/sql-review-709b.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Decimal } from '@doeixd/metakit/domain'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const dialects = ['postgres', 'sqlite'] as const

let pg: PGlite
let lite: DatabaseSync

const run = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown> = [],
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...(params as Array<SQLInputValue>))

/** SQLite has no boolean: 0 and 1 read as the reference's boolean. Postgres's answer is read as it comes. */
const spelled = (dialect: Sql.SqlDialect, value: unknown, like: unknown): unknown =>
  dialect === 'sqlite' && typeof like === 'boolean' && (value === 0 || value === 1)
    ? value === 1
    : value

const reference = <Env>(expr: Expr.Expr<Env, unknown>, env: Env): unknown =>
  Result.getOrElse(Expr.evalResult(expr, env), () => null)

/** Each row's `SELECT` of `expr`, ordered by `"id"`. */
const values = async (
  dialect: Sql.SqlDialect,
  table: string,
  expr: Expr.Expr<never, unknown>,
  options: Sql.SqlOptions = {},
): Promise<ReadonlyArray<unknown>> => {
  const lowered = Result.getOrThrow(Sql.toValue(expr, { dialect, ...options }))
  const rows = await run(
    dialect,
    `SELECT ${lowered.text} AS "v" FROM "${table}" ORDER BY "id"`,
    lowered.params,
  )
  return rows.map(row => row['v'])
}

const Sample = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  flag: Schema.Boolean,
  tag: Schema.Literals(['a', 'b']),
  n: Schema.Int,
  a: Decimal.make({ scale: 8 }),
})
const sample: typeof Sample.Type = {
  id: null,
  flag: true,
  tag: 'a',
  n: 1,
  a: Decimal.units(5_000_000_000_000_001, 8),
}
const { row } = Path.forEnv({ row: Sample })

const Floats = Schema.Struct({ id: Schema.Int, l: Schema.Finite, r: Schema.Finite })
const floats: ReadonlyArray<typeof Floats.Type> = [
  // Each product rounds to zero, where Postgres raises "underflow".
  { id: 1, l: 1e-200, r: 1e-200 },
  { id: 2, l: -1e-200, r: 1e-200 },
  // Exactly half the smallest subnormal: a tie, which rounds to the even zero.
  { id: 3, l: 2 ** -538, r: 2 ** -537 },
  // Just past that half, which rounds up to the smallest subnormal.
  { id: 4, l: (0.5 + 2 ** -53) * 2 ** -537, r: (1 - 2 ** -53) * 2 ** -537 },
  // A subnormal times a whole number, a zero, and ordinary products.
  { id: 5, l: 3, r: 5e-324 },
  { id: 6, l: 0, r: 1e-300 },
  { id: 7, l: 1.5, r: -2.5 },
  { id: 8, l: 2 ** 40, r: 2 ** -1000 },
]
const float = Path.forEnv({ row: Floats }).row

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
  // `n` is a Postgres `INTEGER` (int4), so a literal past int4 beside it must be widened.
  await pg.exec(`CREATE TABLE "sample" ("id" TEXT, "flag" BOOLEAN, "tag" TEXT, "n" INTEGER, "a" BIGINT);
    CREATE TABLE "floats" ("id" INTEGER, "l" DOUBLE PRECISION, "r" DOUBLE PRECISION)`)
  lite.exec(`CREATE TABLE "sample" ("id" TEXT, "flag" INTEGER, "tag" TEXT, "n" INTEGER, "a" INTEGER);
    CREATE TABLE "floats" ("id" INTEGER, "l" REAL, "r" REAL)`)
  await pg.query(`INSERT INTO "sample" VALUES ($1, $2, $3, $4, $5)`, [
    sample.id,
    sample.flag,
    sample.tag,
    sample.n,
    sample.a,
  ])
  lite
    .prepare(`INSERT INTO "sample" VALUES (?, ?, ?, ?, ?)`)
    .run(sample.id, +sample.flag, sample.tag, sample.n, sample.a)
  for (const each of floats) {
    await pg.query(`INSERT INTO "floats" VALUES ($1, $2, $3)`, [each.id, each.l, each.r])
    lite.prepare(`INSERT INTO "floats" VALUES (?, ?, ?)`).run(each.id, each.l, each.r)
  }
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

describe('a value is the reference value, of the type the reference gives', () => {
  const cases = {
    'an integer literal': Expr.lit(7),
    'a boolean literal': Expr.lit(true),
    'a fraction literal': Expr.lit(0.5),
    'a match with no case': Expr.matchOrElse(row.tag, {}, 7),
    'a literal right operand of a scaled multiplication': Decimal.mul(row.a, Decimal.units(1, 8), {
      leftScale: 8,
      rightScale: 8,
      scale: 0,
    }),
    'a remainder by a literal past int4': Num.rem(row.n, MAX),
    'an order against a literal past int4': Ord.lt(row.n, MAX),
    'an equality with a literal past int4': Eq.is(row.n, MAX),
    'membership among literals past int4': Eq.in(row.n, [MAX, 1]),
  }
  for (const dialect of dialects) {
    for (const [name, expr] of Object.entries(cases)) {
      it(`${dialect}: ${name}`, async () => {
        const expected = reference(expr, { row: sample })
        expect(expected).not.toBeNull()
        const [got] = await values(dialect, 'sample', expr)
        expect(spelled(dialect, got, expected)).toEqual(expected)
      })
    }
  }
})

describe('a number an application’s own SQL is given is an integer where the term is', () => {
  // `/` divides integers as integers, and a `REAL` operand, as SQLite's drivers bind a number, as doubles.
  const half = Operation.define({
    id: 'review709b.half',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    claims: { total: true },
  })
  const js = Operation.implementations(
    'js',
    Operation.implement(half, n => Math.trunc(n / 2)),
  )
  const foreign = lowerings(
    lowering(half, { postgres: n => piece`(${n} / 2)`, sqlite: n => piece`(${n} / 2)` }),
  )
  const halved = half(Num.add(row.n, 2))
  for (const dialect of dialects) {
    it(`${dialect}: a sum of a column and a literal, halved`, async () => {
      expect(Expr.evalResult(halved, { row: sample }, { foreign: js })).toEqual(Result.succeed(1))
      expect((await values(dialect, 'sample', halved, { foreign })).map(Number)).toEqual([1])
    })
  }
})

describe('a product of floats is the reference product, never an underflow', () => {
  const products = {
    'of two columns': Num.mul(float.l, float.r),
    'by a literal half': Num.mul(float.r, 0.5),
    'by a small literal': Num.mul(float.r, 2 ** -60),
  }
  it('the fixture holds both a tie that rounds to zero and a value just past it', () => {
    const answers = floats.map(each => reference(products['of two columns'], { row: each }))
    expect(answers[2]).toBe(0)
    expect(answers[3]).toBe(5e-324)
    // The smallest subnormal times a half is the tie as well.
    expect(reference(products['by a literal half'], { row: floats[4]! })).toBe(0)
  })
  for (const dialect of dialects) {
    for (const [name, product] of Object.entries(products)) {
      it(`${dialect}: ${name}, every row`, async () => {
        const expected = floats.map(each => reference(product, { row: each }))
        expect(await values(dialect, 'floats', product)).toEqual(expected)
      })
      it(`${dialect}: ${name}, as a predicate`, async () => {
        const positive = Ord.gt(product, 0)
        const where = Result.getOrThrow(Sql.toWhere(positive, { dialect }))
        const held = await run(
          dialect,
          `SELECT "id" FROM "floats" WHERE ${where.text} ORDER BY "id"`,
          where.params,
        )
        expect(held.map(each => Number(each['id']))).toEqual(
          floats.filter(each => reference(positive, { row: each }) === true).map(each => each.id),
        )
      })
    }
  }
  it('a CHECK over a product by a literal stores a value whose product rounds to zero', async () => {
    const Checked = Schema.Struct({ f: Schema.Finite }).pipe(
      Expr.refine($ => Ord.gte(Num.mul($.f, 0.5), 0)),
    )
    const check = Result.getOrThrow(Sql.toCheck(Checked))
    await pg.exec(`CREATE TABLE "checked" ("f" DOUBLE PRECISION, ${check})`)
    await pg.query(`INSERT INTO "checked" VALUES ($1)`, [5e-324])
    expect(Schema.is(Checked)({ f: 5e-324 })).toBe(true)
  })
  it('a CHECK over a product of two columns is refused on Postgres, which holds no subquery there', () => {
    const Checked = Schema.Struct({ l: Schema.Finite, r: Schema.Finite }).pipe(
      Expr.refine($ => Ord.gte(Num.mul($.l, $.r), 0)),
    )
    const check = Sql.toCheck(Checked)
    expect(Result.isFailure(check) && check.failure.message).toMatch(/CHECK/)
    expect(Result.isSuccess(Sql.toCheck(Checked, { dialect: 'sqlite' }))).toBe(true)
  })
})

describe('a conditional whose arms differ in kind is refused by name', () => {
  const cases = {
    'an If of a number and text': Expr.when(row.flag, { then: 7, else: 'seven' }),
    'a Match of a number and text inside an If': Expr.when(row.flag, {
      then: Expr.match(row.tag, { a: 7, b: 'seven' }),
      else: 0,
    }),
    'an If of a Match of numbers and text': Expr.when(row.flag, {
      then: Expr.match(row.tag, { a: 7, b: 8 }),
      else: 'seven',
    }),
  }
  for (const dialect of dialects) {
    for (const [name, expr] of Object.entries(cases)) {
      it(`${dialect}: ${name}`, () => {
        const lowered = Sql.toValue(expr, { dialect })
        expect(Result.isFailure(lowered) && lowered.failure.message).toMatch(/kinds of value/)
      })
    }
  }
  it('arms of one kind beside a null still lower', () => {
    const expr = Expr.when(row.flag, { then: 7, else: null })
    expect(Result.isSuccess(Sql.toValue(expr))).toBe(true)
  })
})

describe('a related sum over a field that may hold a fraction is refused', () => {
  const Owner = Schema.Struct({ id: Schema.String })
  const Part = Schema.Struct({ owner: Schema.String, f: Schema.Finite, n: Schema.Int })
  const Parts = Relation.make('Part.owner', Part)
  const { row: owner } = Path.forEnv({ row: Owner })
  const options = {
    table: 'owners',
    relations: [[Parts, { table: 'parts', foreignKey: 'owner' }]] as const,
  }
  for (const dialect of dialects) {
    it(`${dialect}: a finite field is refused, as its total depends on an order SQL does not keep`, () => {
      const lowered = Sql.toValue(
        Relation.sum(owner, Parts, each => each.f),
        { dialect, ...options },
      )
      expect(Result.isFailure(lowered) && lowered.failure.message).toMatch(/order/)
    })
    it(`${dialect}: an integer field still lowers`, () => {
      const lowered = Sql.toValue(
        Relation.sum(owner, Parts, each => each.n),
        { dialect, ...options },
      )
      expect(Result.isSuccess(lowered)).toBe(true)
    })
  }
  it("the reference total of the review's rows depends on their order", () => {
    const total = Relation.sum(owner, Parts, each => each.f)
    const of = (fs: ReadonlyArray<number>) =>
      reference(total, {
        row: {
          id: 'a',
          [Parts.slot]: { rows: fs.map(f => ({ owner: 'a', f, n: 0 })), whole: true },
        },
      })
    expect(of([2 ** 52, 0.5, -(2 ** 52), 0.5])).toBe(0.5)
    expect(of([2 ** 52, -(2 ** 52), 0.5, 0.5])).toBe(1)
  })
})

describe('an UPDATE writes the rows the reference steps', () => {
  const increase = Transition.make({
    state: Sample,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
  })
  for (const dialect of dialects) {
    it(`${dialect}: whereId on a key that holds null`, async () => {
      const stepped = Transition.step(increase, sample, {})
      expect(Result.isSuccess(stepped) && stepped.success.state.n).toBe(2)
      await run(dialect, `CREATE TABLE "keyed" ("id" TEXT, "n" INTEGER)`)
      await run(dialect, `INSERT INTO "keyed" VALUES (NULL, 1), ('x', 1)`)
      const update = Result.getOrThrow(
        Sql.toUpdate(
          'keyed',
          increase,
          {},
          { dialect, whereId: { field: s => s.id, value: null } },
        ),
      )
      await run(dialect, update.text, update.params)
      const after = await run(dialect, `SELECT "id", "n" FROM "keyed" ORDER BY "id"`)
      expect(after.map(each => [each['id'], Number(each['n'])])).toEqual(
        dialect === 'postgres'
          ? [
              ['x', 1],
              [null, 2],
            ]
          : [
              [null, 2],
              ['x', 1],
            ],
      )
      await run(dialect, `DROP TABLE "keyed"`)
    })
  }
})

describe('a write under a parent that holds no value refuses the step', () => {
  const Inner = Schema.Struct({ n: Schema.Int, m: Schema.NullOr(Schema.Int) })
  const Middle = Schema.Struct({ inner: Schema.NullOr(Inner), k: Schema.Int })
  const State = Schema.Struct({
    id: Schema.String,
    child: Schema.NullOr(Inner),
    outer: Schema.NullOr(Middle),
    saved: Schema.Int,
  })
  type State = typeof State.Type
  const writes = {
    'a field of a null struct': Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.child.n, 5), Transition.set(state.saved, 2)],
    }),
    'a nullable field of a null struct': Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.child.m, 5), Transition.set(state.saved, 2)],
    }),
    'a field two structs down': Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.outer.inner.m, 5),
        Transition.set(state.saved, 2),
      ],
    }),
  }
  const states: ReadonlyArray<State> = [
    { id: 'all', child: { n: 1, m: null }, outer: { inner: { n: 1, m: null }, k: 1 }, saved: 1 },
    { id: 'no-child', child: null, outer: { inner: { n: 1, m: 1 }, k: 1 }, saved: 1 },
    { id: 'no-inner', child: { n: 1, m: 1 }, outer: { inner: null, k: 1 }, saved: 1 },
    { id: 'no-outer', child: { n: 1, m: 1 }, outer: null, saved: 1 },
  ]
  const columns = ['child_n', 'child_m', 'outer_inner_n', 'outer_inner_m', 'outer_k', 'saved']
  const flat = (state: State): ReadonlyArray<number | null> => [
    state.child?.n ?? null,
    state.child?.m ?? null,
    state.outer?.inner?.n ?? null,
    state.outer?.inner?.m ?? null,
    state.outer?.k ?? null,
    state.saved,
  ]
  for (const dialect of dialects) {
    for (const [name, transition] of Object.entries(writes)) {
      it(`${dialect}: ${name}`, async () => {
        await run(dialect, `DROP TABLE IF EXISTS "nested"`)
        await run(
          dialect,
          `CREATE TABLE "nested" ("id" TEXT, ${columns.map(each => `"${each}" BIGINT`).join(', ')})`,
        )
        for (const state of states) {
          const placeholders = columns.map((_, i) => (dialect === 'postgres' ? `$${i + 2}` : '?'))
          await run(
            dialect,
            `INSERT INTO "nested" VALUES (${dialect === 'postgres' ? '$1' : '?'}, ${placeholders.join(', ')})`,
            [state.id, ...flat(state)],
          )
        }
        const update = Result.getOrThrow(Sql.toUpdate('nested', transition, {}, { dialect }))
        await run(dialect, update.text, update.params)
        const after = await run(
          dialect,
          `SELECT ${columns.map(each => `"${each}"`).join(', ')} FROM "nested" ORDER BY "id"`,
        )
        const expected = [...states]
          .sort((x, y) => (x.id < y.id ? -1 : 1))
          .map(state => {
            const stepped = Transition.step(transition, state, {})
            return flat(Result.isSuccess(stepped) ? stepped.success.state : state)
          })
        expect(
          after.map(each => columns.map(c => (each[c] === null ? null : Number(each[c])))),
        ).toEqual(expected)
        await run(dialect, `DROP TABLE "nested"`)
      })
    }
  }
  it('the reference refuses each write under a null parent, and takes it under a held one', () => {
    const refused = (transition: (typeof writes)[keyof typeof writes], state: State) =>
      Result.isFailure(Transition.step(transition, state, {}))
    expect(refused(writes['a field of a null struct'], states[1]!)).toBe(true)
    expect(refused(writes['a field two structs down'], states[2]!)).toBe(true)
    expect(refused(writes['a field two structs down'], states[3]!)).toBe(true)
    expect(refused(writes['a field two structs down'], states[0]!)).toBe(false)
  })
  it('a write inside an Option, which the step always refuses, is refused', () => {
    const Held = Schema.Struct({ opt: Schema.Option(Schema.Struct({ n: Schema.Int })) })
    const write = Transition.make({
      state: Held,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.opt.n, 5)],
    })
    expect(Result.isFailure(Transition.step(write, { opt: Option.some({ n: 1 }) }, {}))).toBe(true)
    const lowered = Sql.toUpdate('held', write, {})
    expect(
      Result.isFailure(lowered) &&
        lowered.failure._tag === 'LowerUnsupportedError' &&
        lowered.failure.message,
    ).toMatch(/inside the Option/)
  })
  it('a struct whose every field may be null gives no column to tell it is null by, and is refused', () => {
    const Loose = Schema.Struct({
      child: Schema.NullOr(Schema.Struct({ m: Schema.NullOr(Schema.Int) })),
    })
    const write = Transition.make({
      state: Loose,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.child.m, 5)],
    })
    const lowered = Sql.toUpdate('loose', write, {})
    expect(
      Result.isFailure(lowered) &&
        lowered.failure._tag === 'LowerUnsupportedError' &&
        lowered.failure.message,
    ).toMatch(/holds no value/)
  })
})
