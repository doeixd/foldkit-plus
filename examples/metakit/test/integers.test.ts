import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path, type Expression } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Fn from '@doeixd/metakit/fn'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Operation from '@doeixd/metakit/operation'
import { Int32, add, affine, js, mul, neg } from '../src/integers/index.js'

const Row = Schema.Struct({ a: Int32, b: Int32 })
const $ = Path.from(Row)
const MAX = 2 ** 31 - 1
const MIN = -(2 ** 31)
type Env = typeof Row.Type

const refused = (expr: Expression<Env, number>, env: Env) =>
  Result.isFailure(Expr.evalResult(expr, env, { foreign: js }))

describe('the integer language', () => {
  it('evaluates in the JavaScript interpreter', () => {
    expect(Expr.evaluate(add(mul($.a, $.b), neg($.a)), { a: 6, b: 7 }, { foreign: js })).toBe(36)
  })

  it('takes the table once in an Effect program', () => {
    const both = Effect.all([
      Interpreter.evalExpr(add($.a, $.b), { a: 6, b: 7 }),
      Interpreter.evalExpr(neg($.a), { a: 6, b: 7 }),
    ])
    expect(Effect.runSync(Effect.provide(both, Interpreter.withForeign(js)))).toEqual([13, -6])
  })

  it('refuses the overflow of each operation and lets the largest values through', () => {
    expect(refused(add($.a, $.b), { a: MAX, b: 1 })).toBe(true)
    expect(refused(add($.a, $.b), { a: MAX, b: 0 })).toBe(false)
    expect(refused(add($.a, $.b), { a: MIN, b: -1 })).toBe(true)
    expect(refused(mul($.a, $.b), { a: MAX, b: 2 })).toBe(true)
    expect(refused(mul($.a, $.b), { a: MAX, b: 1 })).toBe(false)
    expect(refused(neg($.a), { a: MIN, b: 0 })).toBe(true)
    expect(refused(neg($.a), { a: MAX, b: 0 })).toBe(false)
  })

  it('refuses an overflow in the middle of an expression, whatever the rest does', () => {
    expect(refused(add(add($.a, $.b), neg($.b)), { a: MAX, b: 1 })).toBe(true)
  })

  it('calls the one function wherever it is wanted, and checks it', () => {
    expect(Fn.run(affine, { x: 5 }, { foreign: js })).toBe(22)
    expect(Expr.evaluate(affine({ x: $.a }), { a: 5, b: 0 }, { foreign: js })).toBe(22)
    expect(refused(affine({ x: $.a }), { a: MAX, b: 0 })).toBe(true)
  })

  it('keeps the claims it declares and refuses an associativity that overflow breaks', () => {
    for (const operation of [add, mul]) {
      expect(Conformance.checkOperation(operation, js).failures).toEqual([])
    }
    const claimsMore = Operation.define({
      id: 'int.addAssociative',
      args: [Int32, Int32],
      returns: Int32,
      claims: { associative: true },
    })
    const report = Conformance.checkOperation(
      claimsMore,
      Operation.implementations(
        'js',
        Operation.implement(claimsMore, (a, b) => a + b),
      ),
    )
    expect(report.ok).toBe(false)
    expect(report.failures.join()).toContain('claims associative')
  })
})
