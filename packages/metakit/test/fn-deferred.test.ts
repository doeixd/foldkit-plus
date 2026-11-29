import { Expr, Node, Null, Ord, Path } from '@doeixd/metakit'
import { coreOps, evalNode } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import { lowerNode, SqlPiece } from '@doeixd/metakit/sql'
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
  expect(result.failure).toMatchObject({
    _tag: 'UnstatedGuard',
    contract: 'fn: param n',
    check: 'effect/schema/isInt',
  })
  expect(result.failure.message).toContain('cannot state the check effect/schema/isInt')
})

test('guardOf recognizes a hand-built guard and SQL lowers it as a CASE', () => {
  const row = Path.from(Schema.Struct({ n: Schema.Int }))
  const cond = Ord.lt(row.n, 3).node
  const contract = 'probe: small'
  const body = Expr.lit(2).node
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
  const lowered = Result.getOrThrow(
    lowerNode(manual, { dialect: 'sqlite', rowPrefix: Path.root() }),
  )
  // A recognised guard lowers to one CASE with no ELSE and never binds its contract label; the
  // unrecognised Match lowers to a CASE over the label values instead.
  const text = lowered.map(piece => (SqlPiece.$is('Text')(piece) ? piece.text : '?')).join('')
  expect(text).toBe('(CASE WHEN (? < ?) THEN ? END)')
  expect(lowered).toEqual(
    Result.getOrThrow(lowerNode(generated, { dialect: 'sqlite', rowPrefix: Path.root() })),
  )
  expect(lowered).not.toContainEqual(SqlPiece.Value({ value: contract }))
})

test('a guard can name a contract ok and still refuse', () => {
  const cond = Expr.lit(false).node
  const body = Expr.lit(2).node
  const contract = 'ok'
  const guarded = Fn.guard([{ cond, contract }], body)
  expect(Fn.guardOf(guarded)).toEqual(Option.some({ cond, contract, body }))
  expect(evalNode(guarded, {})).toMatchObject({
    reason: 'unmatched',
    detail: expect.stringContaining('"ok"'),
  })
})

test('a projection off a computed argument states its message once, with the projection as the check', () => {
  const Positive = Schema.Int.check(Schema.isGreaterThan(0))
  const f = Fn.make({ p: Schema.Struct({ x: Positive }) }, ({ p }) => p.x)
  const row = Path.from(Schema.Struct({ q: Schema.NullOr(Schema.Struct({ x: Schema.Int })) }))
  const computed = Null.coalesce(row.q, Expr.lit({ x: 1 }))
  const result = f.deferred({ p: computed })
  if (!Result.isFailure(result)) throw new Error('Expected an unstated guard')
  expect(result.failure).toMatchObject({
    _tag: 'UnstatedGuard',
    contract: 'fn: param p',
    check: 'projection .x',
  })
  const message = result.failure.message
  expect(message.split('cannot project').length - 1).toBe(1)
  expect(message).not.toContain('cannot state the check [metakit/fn]')
})
