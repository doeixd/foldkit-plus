import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt, Num, Ord, Path, Verdict } from '../src/index.js'
import * as Node from '../src/node.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
const BoundedAdd = Operation.derived({
  id: 'test.boundedAdd',
  version: 1,
  definition: Fn.make({ a: Bounded, b: Bounded }, ({ a, b }) => Num.add(a, b)).returns(Bounded),
  args: p => [p.a, p.b],
})
const foreign = Operation.implementations('bounded', BoundedAdd.implementation)
const expand = <E, A>(expr: Expr.Expr<E, A>) => Operation.expandDerived(expr, [BoundedAdd])

it('checks the exact arity of a derived call before building an expression', () => {
  expect(Expr.evaluate(BoundedAdd(1, 2), {}, { foreign })).toBe(3)
  expect(() => {
    // @ts-expect-error simulate an unchecked call with a missing argument
    BoundedAdd(1)
  }).toThrow('test.boundedAdd@1 expects 2 arguments, got 1')
  expect(() => {
    // @ts-expect-error simulate an unchecked call with an extra argument
    BoundedAdd(1, 2, 3)
  }).toThrow('test.boundedAdd@1 expects 2 arguments, got 3')
})

it('preserves argument and result refusals under expansion and coalesce', () => {
  const badResult = BoundedAdd(9000, 9000)
  const badArgument = BoundedAdd(-1, 2)
  for (const { call, checked, inlined } of [
    { call: badResult, checked: 'returns contract', inlined: 'fn: returns' },
    { call: badArgument, checked: 'argument 1', inlined: 'fn: param a' },
  ]) {
    expect(Expr.evalResult(call, {}, { foreign })).toMatchObject({
      failure: { detail: expect.stringContaining(checked) },
    })
    expect(Expr.evalResult(expand(call), {})).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining(inlined) },
    })
  }
  for (const { expr, value } of [
    { expr: BoundedAdd(1, 2), value: 3 },
    { expr: Opt.getOrElse(1, badResult), value: 1 },
    { expr: BoundedAdd(null, -1), value: null },
  ]) {
    expect(Expr.evalResult(expr, {}, { foreign })).toEqual(Result.succeed(value))
    expect(Expr.evalResult(expand(expr), {})).toEqual(Result.succeed(value))
  }
})

it('names a transfer and preserves its precondition in evaluation and SQLite', () => {
  const definition = Fn.params({ amount: Schema.Int, balance: Bounded })
    .where(({ balance, amount }) => Ord.gte(balance, amount))
    .returns(Bounded)
    .ensures(({ params, result }) => Ord.lte(result, params.balance))
    .body(({ balance, amount }) => Num.sub(balance, amount))
  const transfer = Operation.derived({
    id: 'probe.transfer',
    version: 1,
    definition,
    args: p => [p.balance, p.amount],
  })
  const foreign = Operation.implementations('transfer', transfer.implementation)
  const $ = Path.from(Schema.Struct({ balance: Bounded, amount: Schema.Int }))
  const call = transfer($.balance, $.amount)
  const expanded = Operation.expandDerived(call, [transfer])
  const bad = { balance: 10, amount: 30 }
  const good = { balance: 100, amount: 30 }

  expect(Expr.evalResult(call, bad, { foreign })).toMatchObject({
    failure: {
      reason: 'failed',
      detail: 'probe.transfer@1: [metakit/fn] where contract failed: precondition did not hold',
    },
  })
  expect(Expr.evalResult(expanded, bad)).toMatchObject({
    failure: { reason: 'unmatched', detail: 'no case names "fn: where"' },
  })
  expect(Expr.evalResult(call, good, { foreign })).toEqual(Result.succeed(70))
  expect(Expr.evalResult(expanded, good)).toEqual(Result.succeed(70))
  const sql = Result.getOrThrow(
    Sql.toWhere(Ord.gt(expanded, 0), { dialect: 'sqlite', rowPrefix: Path.root() }),
  )
  expect(sql.text).toMatch(/CASE WHEN .+ THEN \(CASE WHEN/)
  expect(sql.text).not.toContain(' ELSE ')
})

it('checks a composed function’s intermediate return even when the final body ignores it', () => {
  const debit = Fn.make({ balance: Bounded }, ({ balance }) => Num.sub(balance, 30)).returns(
    Bounded,
  )
  const definition = debit.map(() => 1).returns(Schema.Int)
  const debitAndCount = Operation.derived({
    id: 'test.debitAndCount',
    version: 1,
    definition,
    args: p => [p.balance],
  })
  const foreign = Operation.implementations('debit and count', debitAndCount.implementation)
  const call = debitAndCount(10)
  expect(Expr.evalResult(call, {}, { foreign })).toMatchObject({
    failure: { reason: 'failed', detail: expect.stringContaining('intermediate return Schema') },
  })
  expect(Expr.evalResult(Operation.expandDerived(call, [debitAndCount]), {})).toMatchObject({
    failure: { reason: 'unmatched', detail: expect.stringContaining('fn: returns (') },
  })

  const valid = debitAndCount(100)
  expect(Expr.evalResult(valid, {}, { foreign })).toEqual(Result.succeed(1))
  expect(Expr.evalResult(Operation.expandDerived(valid, [debitAndCount]), {})).toEqual(
    Result.succeed(1),
  )
})

it('lowers expanded result and argument guards to SQL in both dialects', async () => {
  const Row = Schema.Struct({ a: Schema.NullOr(Bounded), b: Schema.NullOr(Bounded) })
  const $ = Path.from(Row)
  const sqlite = new DatabaseSync(':memory:')
  const pg = await PGlite.create()
  try {
    sqlite.exec('CREATE TABLE rows (id TEXT PRIMARY KEY, a INTEGER, b INTEGER)')
    await pg.exec('CREATE TABLE rows (id TEXT PRIMARY KEY, a BIGINT, b BIGINT)')
    const fixture = [
      { id: 'badResult', a: 9000, b: 9000 },
      { id: 'badArg', a: -1, b: 2 },
      { id: 'good', a: 1, b: 2 },
      { id: 'nullArg', a: null, b: -1 },
    ] as const
    for (const r of fixture) {
      sqlite.prepare('INSERT INTO rows VALUES (?, ?, ?)').run(r.id, r.a, r.b)
      await pg.query('INSERT INTO rows VALUES ($1, $2, $3)', [r.id, r.a, r.b])
    }

    for (const { expr, selectedIds } of [
      { expr: Ord.gt(BoundedAdd($.a, $.b), 0), selectedIds: ['good'] },
      {
        expr: Ord.gt(Opt.getOrElse(1, BoundedAdd($.a, $.b)), 0),
        selectedIds: ['badArg', 'badResult', 'good', 'nullArg'],
      },
    ]) {
      const expanded = expand(expr)
      const sq = Result.getOrThrow(
        Sql.toWhere(expanded, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const ps = Result.getOrThrow(
        Sql.toWhere(expanded, { dialect: 'postgres', rowPrefix: Path.root() }),
      )
      expect(sq.text).not.toContain(' ELSE ')
      expect(ps.text).not.toContain(' ELSE ')
      const params = sq.params.map(value => {
        if (value === null || typeof value === 'number' || typeof value === 'string') return value
        throw new Error(`unexpected SQLite parameter: ${String(value)}`)
      })
      const sqIds = sqlite
        .prepare(`SELECT id FROM rows WHERE ${sq.text} ORDER BY id`)
        .all(...params)
        .map(row => String(row['id']))
      const pgIds = (
        await pg.query<{ id: string }>(`SELECT id FROM rows WHERE ${ps.text} ORDER BY id`, [
          ...ps.params,
        ])
      ).rows.map(r => r.id)
      expect(sqIds).toEqual(selectedIds)
      expect(pgIds).toEqual(selectedIds)
    }
  } finally {
    sqlite.close()
    await pg.close()
  }
}, 30_000)

it('keeps an own-null call whose explicit null would become an omitted parameter', () => {
  const definition = Fn.make({ n: Schema.optionalKey(Schema.Int) }, () => 2).returns(Schema.Int)
  const OwnNull = Operation.derived({
    id: 'test.ownNull',
    version: 1,
    definition,
    args: p => [p.n],
    nulls: 'own',
  })
  const foreign = Operation.implementations('own null', OwnNull.implementation)
  const call = OwnNull(null)
  const expanded = Operation.expandDerived(call, [OwnNull])
  const original = Expr.evalResult(call, {}, { foreign })
  expect(Result.isFailure(original)).toBe(true)
  expect(Expr.evalResult(expanded, {}, { foreign })).toEqual(original)
})

it('keeps a call with an integer or custom check that rulesOfExact cannot discharge', () => {
  const fractionDefinition = Fn.make({ a: Schema.Int }, ({ a }) => Num.add(a, 0.5)).returns(
    Schema.Int,
  )
  const Fraction = Operation.derived({
    id: 'test.fraction',
    version: 1,
    definition: fractionDefinition,
    args: p => [p.a],
  })
  const call = Fraction(2)
  const expanded = Operation.expandDerived(call, [Fraction])
  expect(Path.nodeOf(expanded)).toEqual(Path.nodeOf(call))
  expect(Node.$is('Call')(Path.nodeOf(expanded))).toBe(true)
  expect(Sql.toWhere(Ord.gt(expanded, 0))).toMatchObject({
    failure: { parts: [{ detail: expect.stringContaining('test.fraction') }] },
  })

  const Even = Schema.Int.check(Schema.makeFilter(n => (n % 2 === 0 ? undefined : 'must be even')))
  const evenDefinition = Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) =>
    Num.add(a, b),
  ).returns(Even)
  const AddEven = Operation.derived({
    id: 'test.addEven',
    version: 1,
    definition: evenDefinition,
    args: p => [p.a, p.b],
  })
  const evenCall = AddEven(1, 2)
  const evenExpanded = Operation.expandDerived(evenCall, [AddEven])
  expect(Path.nodeOf(evenExpanded)).toEqual(Path.nodeOf(evenCall))
  expect(Sql.toWhere(Ord.gt(evenExpanded, 0))).toMatchObject({
    failure: { parts: [{ detail: expect.stringContaining('test.addEven@1') }] },
  })
  expect(Fn.runChecked(AddEven.definition, { a: 1, b: 2 })).toMatchObject({
    failure: { phase: 'returns' },
  })
  const foreign = Operation.implementations('even', AddEven.implementation)
  expect(Expr.evalResult(evenExpanded, {}, { foreign })).toMatchObject({
    failure: { reason: 'failed', detail: expect.stringContaining('returns contract failed') },
  })
})

describe('Operation.derived & Operation.expandDerived (#648 #7 & #597)', () => {
  it('derives JS implementation, preserves named identity in Artifact/Language, and expands cleanly to SQL and Z3', async () => {
    const discountFn = Fn.params({ price: Bounded, off: Bounded })
      .returns(Bounded)
      .body(({ price, off }) =>
        Expr.when(Ord.gte(price, off), { then: Num.sub(price, off), else: 0 }),
      )

    const Discount = Operation.derived({
      id: 'pricing.discount',
      version: 1,
      definition: discountFn,
      args: p => [p.price, p.off],
      claims: { total: true },
    })

    // 1. Auto-derived JS implementation matches canonical Fn
    const impls = Operation.implementations('derived', Discount.implementation)
    const Order = Schema.Struct({ price: Bounded, coupon: Bounded })
    const $ = Path.from(Order)
    const finalPrice = Discount($.price, $.coupon)

    expect(Expr.evaluate(finalPrice, { price: 100, coupon: 30 }, { foreign: impls })).toBe(70)
    expect(Expr.evaluate(finalPrice, { price: 20, coupon: 50 }, { foreign: impls })).toBe(0)

    // 2. Preserves named operation identity in Language and portable Artifact
    const PricingLang = Language.make({ pricing: { discount: Discount } })
    const reg = await Effect.runPromise(Artifact.registry(PricingLang))
    const encoded = await Effect.runPromise(Artifact.encodeExpr(finalPrice))
    expect(
      encoded.nodes.some(
        e => e._tag === 'Call' && e.op._tag === 'Foreign' && e.op.id === 'pricing.discount',
      ),
    ).toBe(true)
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(JSON.parse(JSON.stringify(encoded)), {
        env: { price: Bounded, coupon: Bounded },
        result: Bounded,
        registry: reg,
      }),
    )
    expect(Expr.evaluate(decoded, { price: 100, coupon: 30 }, { foreign: impls })).toBe(70)

    // 3. Expanding derived ops enables SQL lowering and Z3 verification without hand-written lowerings!
    const rule = Expr.in({ row: Order }, ({ row }) =>
      Ord.lte(Discount(row.price, row.coupon), row.price),
    )
    const expanded = Operation.expandDerived(rule, [Discount])
    const sqlWhere = Sql.toWhere(expanded, { dialect: 'postgres' })
    expect(Result.isSuccess(sqlWhere)).toBe(true)

    const proofFn = Fn.params({ price: Bounded, off: Bounded })
      .returns(Bounded)
      .ensures(({ params, result }) => Ord.lte(result, params.price))
      .body(({ price, off }) => Operation.expandDerived(Discount(price, off), [Discount]))
    expect(Verdict.isTrue(await Effect.runPromise(Prove.fn(proofFn)))).toBe(true)
  })

  it('validates args at definition time and enforces expansion budget', () => {
    const f = Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) => Num.add(a, b)).returns(
      Schema.Int,
    )

    expect(() =>
      Operation.derived({
        id: 'test.badOrder',
        version: 1,
        definition: f,
        args: p => [p.a],
      }),
    ).toThrow(/missing parameter/)

    expect(() =>
      Operation.derived({
        id: 'test.dupOrder',
        version: 1,
        definition: f,
        args: p => [p.a, p.a],
      }),
    ).toThrow(/duplicate parameter/)

    const AddDerived = Operation.derived({
      id: 'test.add',
      version: 1,
      definition: f,
      args: p => [p.a, p.b],
    })
    const nested = Expr.in({ x: Schema.Int }, ({ x }) =>
      AddDerived(AddDerived(x, 1), AddDerived(x, 2)),
    )
    expect(() => Operation.expandDerived(nested, [AddDerived], { maxNodes: 3 })).toThrow(RangeError)

    // Preserves nulls: 'strict' semantics after expandDerived even when Fn body ignores parameter
    const constFn = Fn.make({ x: Schema.Int }, () => 42).returns(Schema.Int)
    const StrictConst = Operation.derived({
      id: 'test.strictConst',
      version: 1,
      definition: constFn,
      args: p => [p.x],
    })
    const strictImpls = Operation.implementations('strict', StrictConst.implementation)
    const callNull = Expr.in({ x: Schema.NullOr(Schema.Int) }, ({ x }) => StrictConst(x))
    const expandedNull = Operation.expandDerived(callNull, [StrictConst])
    expect(Expr.evaluate(callNull, { x: null }, { foreign: strictImpls })).toBeNull()
    expect(Expr.evaluate(expandedNull, { x: null })).toBeNull()
    expect(Expr.evaluate(expandedNull, { x: 7 })).toBe(42)
  })

  it('requires the function to declare a return Schema', () => {
    const definition = Fn.make({ x: Schema.Int }, ({ x }) => x)
    expect(() =>
      Operation.derived({
        id: 'test.missingReturns',
        version: 1,
        definition,
        args: p => [p.x],
      }),
    ).toThrow(/needs a return Schema declared with \.returns/)
  })
})
