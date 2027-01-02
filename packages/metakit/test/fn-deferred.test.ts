import { Eq, Expr, Node, Opt, Ord, Path } from '@doeixd/metakit'
import { coreOps, evalNode } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import { lowerNode, pieces, SqlPiece } from '@doeixd/metakit/sql'
import { Option, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

test('deferred calls guard literals at evaluation and use null for absent optional arguments', () => {
  const small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
  const f = Fn.make({ n: small, label: Schema.optionalKey(Schema.String) }, ({ n }) => n)
  const label = Expr.lit(null)

  expect(() => f({ n: Expr.lit(3) })).toThrow()
  const refused = Result.getOrThrow(f.deferred({ n: Expr.lit(3), label }))
  expect(() => Expr.evaluate(refused, {})).toThrow('fn: param n')
  const accepted = Result.getOrThrow(f.deferred({ n: Expr.lit(2), label }))
  expect(Expr.evaluate(accepted, {})).toBe(2)
})

test('deferred calls return the guard error when the term does not establish isInt', () => {
  const f = Fn.make({ n: Schema.Int }, ({ n }) => n)
  const result = f.deferred({ n: Expr.lit(0.5) })
  expect(Result.isFailure(result)).toBe(true)
  if (Result.isSuccess(result)) throw new Error('Expected an unstated guard')
  expect(result.failure).toBeInstanceOf(Fn.UnstatedGuard)
  expect(result.failure.reason).toEqual(
    Fn.Unstated.SchemaCheck({
      subject: Fn.GuardSubject.Param({ name: 'n' }),
      at: [],
      id: Option.some('effect/schema/isInt'),
      describe: 'effect/schema/isInt',
    }),
  )
  expect(result.failure.message).toContain(
    'parameter "n": the guarded call cannot state the Schema check effect/schema/isInt',
  )
})

const reasonOf = (result: Result.Result<unknown, Fn.UnstatedGuard>): Fn.Unstated => {
  if (Result.isSuccess(result)) throw new Error('Expected an unstated guard')
  return result.failure.reason
}

const isInt = (subject: Fn.GuardSubject, at: ReadonlyArray<string> = []): Fn.Unstated =>
  Fn.Unstated.SchemaCheck({
    subject,
    at,
    id: Option.some('effect/schema/isInt'),
    describe: 'effect/schema/isInt',
  })

test.each([
  {
    name: 'a nested field of a parameter names its path',
    reason: () =>
      reasonOf(
        Fn.make({ p: Schema.Struct({ x: Schema.Int }) }, ({ p }) => p.x).deferred({
          p: Expr.lit({ x: 0.5 }),
        }),
      ),
    expected: isInt(Fn.GuardSubject.Param({ name: 'p' }), ['x']),
  },
  {
    name: 'the return Schema names the result',
    reason: () =>
      reasonOf(
        Fn.make({ n: Schema.Number }, ({ n }) => n)
          .returns(Schema.Int)
          .deferred({ n: Expr.lit(0.5) }),
      ),
    expected: isInt(Fn.GuardSubject.Result()),
  },
  {
    name: 'a composed parameter names its obligation',
    reason: () => {
      const half = Fn.make({ n: Schema.Number }, ({ n }) => n)
      const whole = Fn.make({ m: Schema.Int }, ({ m }) => m)
      return reasonOf(half.andThen(whole).deferred({ n: Expr.lit(0.5) }))
    },
    expected: isInt(Fn.GuardSubject.Obligation({ kind: 'param', label: 'compose.param:m' })),
  },
  {
    name: 'a decoding parameter refuses a symbolic argument',
    reason: () =>
      reasonOf(
        Fn.make({ n: Schema.NumberFromString }, ({ n }) => n).deferred({ n: Expr.lit('1') }),
      ),
    expected: Fn.Unstated.SymbolicDecode({ param: 'n' }),
  },
  {
    name: 'an optional parameter that refuses null cannot tell null from absence',
    reason: () =>
      reasonOf(
        Fn.make({ n: Schema.optionalKey(Schema.Int) }, () => Expr.lit(1)).deferred({
          n: Expr.lit(2),
        }),
      ),
    expected: Fn.Unstated.ExplicitNull({ param: 'n' }),
  },
  {
    name: 'an ensures clause reading all of params',
    reason: () =>
      reasonOf(
        Fn.make({ n: Schema.Number }, ({ n }) => n)
          .ensures(({ params }) => Eq.is(params, { n: 1 }))
          .deferred({ n: Path.from(Schema.Struct({ n: Schema.Number })).n }),
      ),
    expected: Fn.Unstated.WholeParams(),
  },
])('$name', ({ reason, expected }) => {
  expect(reason()).toEqual(expected)
})

test('guardOf recognizes a hand-built guard and SQL lowers it as a CASE', () => {
  const row = Path.from(Schema.Struct({ n: Schema.Int }))
  const cond = Path.nodeOf(Ord.lt(row.n, 3))
  const contract = 'probe: small'
  const body = Path.nodeOf(Expr.lit(2))
  const parts = {
    on: Node.If({
      cond: Node.Call({ op: coreOps['null.coalesce'], args: [cond, Node.Lit({ value: false })] }),
      then: Node.Lit({ value: 'ok' }),
      otherwise: Node.Lit({ value: contract }),
    }),
    cases: [['ok', body]] as const,
  }
  const manual = Node.Match({ ...parts, otherwise: Option.none() })
  const generated = Fn.guard([{ cond, contract }], body)
  const shape = Option.some({ cond, contract, body })

  expect(Fn.guardOf(manual)).toEqual(shape)
  expect(Fn.guardOf(generated)).toEqual(shape)
  expect(Fn.guardOf(Node.Match({ ...parts, otherwise: Option.some(body) }))).toEqual(Option.none())
  expect(evalNode(generated, { n: 1 })).toBe(2)
  expect(evalNode(generated, { n: 5 })).toMatchObject({ reason: 'unmatched' })
  const lowered = pieces(
    Result.getOrThrow(lowerNode(manual, { dialect: 'sqlite', rowPrefix: Path.root() })),
  )
  // A recognised guard lowers to one CASE with no ELSE and never binds its contract label; the
  // unrecognised Match lowers to a CASE over the label values instead.
  const text = lowered.map(piece => (SqlPiece.$is('Text')(piece) ? piece.text : '?')).join('')
  expect(text).toBe('(CASE WHEN (? < ?) THEN ? END)')
  expect(lowered).toEqual(
    pieces(Result.getOrThrow(lowerNode(generated, { dialect: 'sqlite', rowPrefix: Path.root() }))),
  )
  expect(lowered).not.toContainEqual(SqlPiece.Value({ value: contract }))
})

test('a guard can name a contract ok and still refuse', () => {
  const cond = Path.nodeOf(Expr.lit(false))
  const body = Path.nodeOf(Expr.lit(2))
  const contract = 'ok'
  const guarded = Fn.guard([{ cond, contract }], body)
  expect(Fn.guardOf(guarded)).toEqual(Option.some({ cond, contract, body }))
  expect(evalNode(guarded, {})).toMatchObject({
    reason: 'unmatched',
    detail: expect.stringContaining('"ok"'),
  })
})

test('a projection off a computed argument names the parameter, not the projected field', () => {
  const Positive = Schema.Int.check(Schema.isGreaterThan(0))
  const f = Fn.make({ p: Schema.Struct({ x: Positive }) }, ({ p }) => p.x)
  const row = Path.from(Schema.Struct({ q: Schema.NullOr(Schema.Struct({ x: Schema.Int })) }))
  const computed = Opt.getOrElse(row.q, Expr.lit({ x: 1 }))
  const result = f.deferred({ p: computed })
  expect(reasonOf(result)).toEqual(
    Fn.Unstated.Projection({
      subject: Fn.GuardSubject.Param({ name: 'p' }),
      path: ['x'],
      of: Fn.ProjectedFrom.Computed(),
    }),
  )
  if (Result.isSuccess(result)) throw new Error('Expected an unstated guard')
  expect(result.failure.message).toBe(
    '[metakit/fn] parameter "p": cannot project ".x" off a computed value; pass a Path or literal.',
  )
})
