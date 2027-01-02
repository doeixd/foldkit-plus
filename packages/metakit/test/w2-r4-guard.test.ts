import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Opt, Num, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'
import { substituteEnsuresCall } from '../src/fnSubstitute.js'
import { wrap } from '../src/ops/core.js'
import * as Sql from '../src/sql.js'

const toSqliteParams = (params: ReadonlyArray<unknown>): ReadonlyArray<SQLInputValue> =>
  params.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new Error(`unexpected SQLite param: ${String(value)}`)
  })

type Open = Readonly<Record<string, unknown>>

describe('W2 r4 finding B: omitted optional-key argument in guarded Fn call', () => {
  const optional = Fn.make({ a: Schema.optionalKey(Schema.Int) }, () => 1)

  it('accepts an omitted optional-key parameter, matching runChecked', () => {
    expect(Fn.runChecked(optional, {})).toEqual(Result.succeed(1))
    expect(Expr.evalResult(optional({}), {})).toEqual(Fn.runChecked(optional, {}))
    expect(Expr.evalResult(optional({ a: 2 }), {})).toEqual(Fn.runChecked(optional, { a: 2 }))
    expect(() => optional({ a: 2.5 })).toThrow()
  })

  it('reads an omitted optional-key parameter as null in body', () => {
    const readOpt = Fn.make({ a: Schema.optionalKey(Schema.Int) }, ({ a }) => Opt.getOrElse(a, 0))
    expect(Fn.runChecked(readOpt, {})).toEqual(Result.succeed(0))
    expect(Expr.evalResult(readOpt({}), {})).toEqual(Fn.runChecked(readOpt, {}))
  })

  it('keeps an omitted optional key absent in whole-params ensures', () => {
    const whole = Fn.params({ a: Schema.optionalKey(Schema.Int) })
      .ensures(({ params }) => Eq.is(params, {}))
      .body(() => 1)
    expect(Fn.runChecked(whole, {})).toEqual(Result.succeed(1))
    expect(Expr.evalResult(whole({}), {})).toEqual(Fn.runChecked(whole, {}))
  })

  it('distinguishes a missing parameter from a permitted null in whole-params ensures', () => {
    // A Schema-backed read projects missing optional fields to null. Check the arguments before projection.
    const params = Path.make<Open, { a?: number | null; b?: number | null }>(['params'])
    const nil = Node.Lit({ value: null })
    const args = new Map([
      ['a', nil],
      ['b', nil],
    ])
    const read = substituteEnsuresCall(
      Path.nodeOf(params),
      args,
      Node.Lit({ value: 1 }),
      new Set(['a']),
    )
    expect(Expr.evalResult(wrap(read), {})).toEqual(Result.succeed({ b: null }))
  })
})

describe('W2 r4 finding C: explicit null for an optional-key parameter', () => {
  const optional = Fn.make({ a: Schema.optionalKey(Schema.Int) }, () => 1)
  const aPath = Path.make<Open, number>(['a'])
  const aOptNullablePath = Path.from(
    Schema.Struct({ a: Schema.optionalKey(Schema.NullOr(Schema.Int)) }),
  ).a

  it('throws at build for a literal null when the optional parameter does not admit null', () => {
    expect(Result.isFailure(Fn.runChecked(optional, { a: null }))).toBe(true)
    // @ts-expect-error explicit null is rejected at compile time and at build time
    expect(() => optional({ a: null })).toThrow()
  })

  it('throws at build (pointing to f.bare) for a non-literal argument when the optional parameter does not admit null', () => {
    expect(Result.isFailure(Fn.runChecked(optional, { a: null }))).toBe(true)
    expect(() => optional({ a: aPath })).toThrow(/parameter "a".*f\.bare/s)
  })

  it('allows a symbolic argument and literal null when the optional parameter explicitly admits null', () => {
    const optNullable = Fn.make({ a: Schema.optionalKey(Schema.NullOr(Schema.Int)) }, () => 1)
    const call = optNullable({ a: aOptNullablePath })
    for (const input of [{}, { a: null }, { a: 2 }]) {
      expect(Fn.runChecked(optNullable, input)).toEqual(Result.succeed(1))
      expect(Expr.evalResult(call, input)).toEqual(Fn.runChecked(optNullable, input))
    }
    expect(Expr.evalResult(optNullable({}), {})).toEqual(Result.succeed(1))
    expect(Expr.evalResult(optNullable({ a: null }), {})).toEqual(Result.succeed(1))

    const openPath = Path.make<Open, number | null>(['a'])
    const openCall = optNullable({ a: openPath })
    expect(Result.isFailure(Fn.runChecked(optNullable, { a: 2.5 }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(openCall, { a: 2.5 }))).toBe(true)
  })
})

describe('W2 r4 finding D: parameter type enforced when argument is not known to fit', () => {
  const unknownStr = Path.make<Open, string>(['a'], Option.some(Schema.Unknown.ast))
  const unknownNum = Path.make<Open, number>(['a'], Option.some(Schema.Unknown.ast))
  const unknownBool = Path.make<Open, boolean>(['a'], Option.some(Schema.Unknown.ast))
  const unknownArr = Path.make<Open, ReadonlyArray<string>>(['a'], Option.some(Schema.Unknown.ast))
  const unknownStruct = Path.make<Open, { readonly x?: number | null }>(
    ['a'],
    Option.some(Schema.Unknown.ast),
  )

  it('refuses a non-string value for Schema.String over an Unknown path, and skips check for a typed String path', () => {
    const f = Fn.make({ a: Schema.String }, () => 1)
    const call = f({ a: unknownStr })
    expect(Result.isFailure(Fn.runChecked(f, { a: 3 }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { a: 3 }))).toBe(true)
    expect(Expr.evalResult(call, { a: 'ok' })).toEqual(Fn.runChecked(f, { a: 'ok' }))

    const typed = Path.from(Schema.Struct({ a: Schema.String })).a
    const typedCall = f({ a: typed })
    expect(JSON.stringify(Path.nodeOf(typedCall))).not.toContain('str.startsWith')
    expect(Expr.evalResult(typedCall, { a: 'ok' })).toEqual(Result.succeed(1))
  })

  it('refuses a non-number value for Schema.Number and non-boolean for Schema.Boolean over Unknown paths', () => {
    const numFn = Fn.make({ a: Schema.Number }, () => 1)
    const numCall = numFn({ a: unknownNum })
    expect(Result.isFailure(Fn.runChecked(numFn, { a: 'bad' }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(numCall, { a: 'bad' }))).toBe(true)
    expect(Expr.evalResult(numCall, { a: 3 })).toEqual(Fn.runChecked(numFn, { a: 3 }))

    const typedNum = Path.from(Schema.Struct({ a: Schema.Number })).a
    expect(JSON.stringify(Path.nodeOf(numFn({ a: typedNum })))).not.toContain('ord.lte')

    const boolFn = Fn.make({ a: Schema.Boolean }, () => 1)
    const boolCall = boolFn({ a: unknownBool })
    expect(Result.isFailure(Fn.runChecked(boolFn, { a: 3 }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(boolCall, { a: 3 }))).toBe(true)
    expect(Expr.evalResult(boolCall, { a: false })).toEqual(Fn.runChecked(boolFn, { a: false }))
  })

  it('refuses a wrong array element type for Schema.Array(Schema.String) over an Unknown path', () => {
    const strings = Fn.make({ a: Schema.Array(Schema.String) }, () => 1)
    const call = strings({ a: unknownArr })
    expect(Result.isFailure(Fn.runChecked(strings, { a: [3] }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { a: [3] }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { a: 3 }))).toBe(true)
    expect(Expr.evalResult(call, { a: ['ok'] })).toEqual(Fn.runChecked(strings, { a: ['ok'] }))

    const typedArr = Path.from(Schema.Struct({ a: Schema.Array(Schema.String) })).a
    expect(JSON.stringify(Path.nodeOf(strings({ a: typedArr })))).not.toContain('str.startsWith')
  })

  it('throws at build for a non-empty Struct parameter when the argument is not known to be an object', () => {
    const OptStruct = Schema.Struct({ x: Schema.optionalKey(Schema.NullOr(Schema.Int)) })
    const shape = Fn.make({ a: OptStruct }, () => 1)
    expect(Result.isFailure(Fn.runChecked(shape, { a: 3 }))).toBe(true)
    expect(() => shape({ a: unknownStruct })).toThrow(/parameter "a".*f\.bare/s)

    const typed = Path.from(Schema.Struct({ a: OptStruct })).a
    const typedCall = shape({ a: typed })
    expect(Expr.evalResult(typedCall, { a: { x: 2 } })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(typedCall, { a: {} })).toEqual(Result.succeed(1))
  })
})

describe('W2 r4 finding G: unused argument that refuses propagates refusal', () => {
  const nn = Fn.make({ a: Schema.Unknown }, () => 1)
  const Row = Schema.Struct({ x: Schema.NullOr(Schema.Number) })

  it('propagates refusal of an unused argument in evaluation and lowers cleanly to SQL', () => {
    const aPath = Path.from(Schema.Struct({ a: Schema.NullOr(Schema.Number) })).a
    const call = nn({ a: Num.mul(aPath, aPath) })

    expect(Expr.evalResult(call, { a: 1e8 })).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
    expect(Expr.evalResult(call, { a: 5 })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(call, { a: null })).toEqual(Result.succeed(1))

    const pred = Expr.in({ row: Row }, ({ row }) => Eq.is(nn({ a: Num.mul(row.x, row.x) }), 1))
    const pgWhere = Sql.toWhere(pred, { dialect: 'postgres' })
    expect(Result.isSuccess(pgWhere)).toBe(true)
    const sqWhere = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'sqlite' }))
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, x DOUBLE PRECISION)')
      const ins = db.prepare('INSERT INTO t VALUES (?, ?)')
      ins.run('big', 1e8)
      ins.run('small', 5)
      ins.run('null', null)
      const rows = db
        .prepare(`SELECT id, (${sqWhere.text}) AS answer FROM t ORDER BY id`)
        .all(...toSqliteParams(sqWhere.params))
        .map(r => [String(r['id']), r['answer']])
      expect(rows).toEqual([
        ['big', null],
        ['null', 1],
        ['small', 1],
      ])
    } finally {
      db.close()
    }
  })
})
