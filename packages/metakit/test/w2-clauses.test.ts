/**
 * W2 unmet runtime clauses:
 * - T18: `Operation.derived` with an inline `Fn.make(...)` definition and claims
 *   runs and enforces contracts.
 * - T19: verified rewrite evidence applies when the argument path carries a Schema AST
 *   (`Path.from(Schema)`), and when the argument lacks one (`Path.of<T>()`),
 *   `Expr.specialize` reports `leftAlone` with `reason: 'no-schema'` (across identity,
 *   absorbing, and idempotent claims) while `Expr.residualize` leaves the call unrewritten.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Num, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'
import { attestClaims } from '../src/build.js'

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

describe('W2 T18: Operation.derived with inline Fn.make and claims', () => {
  it('constructs, evaluates, and preserves claims on an inline derived operation', () => {
    const inlineAdd = Operation.derived({
      id: 'w2.t18.runtimeInlineAdd',
      version: 1,
      definition: Fn.make({ a: Bounded, b: Bounded }, ({ a, b }) => Num.add(a, b)).returns(Bounded),
      args: p => [p.a, p.b],
      claims: {
        commutative: true,
        identity: { value: 0, side: 'both' },
      },
    })
    const foreign = Operation.implementations('w2-t18', inlineAdd.implementation)
    expect(Expr.evaluate(inlineAdd(3, 4), {}, { foreign })).toBe(7)
    expect(inlineAdd.descriptor.claims).toEqual({
      commutative: true,
      identity: { value: 0, side: 'both' },
    })
  })
})

describe('W2 T19: verified rewrite evidence requires argument Schema AST and reports no-schema', () => {
  const Row = Schema.Struct({ x: Schema.Int })
  const $typed = Path.from(Row)
  const $untyped = Path.of<{ readonly x: number }>()

  it('identity: rewrites Path.from(Schema), leaves Path.of<T>() alone with reason no-schema', () => {
    const addInt = Operation.define({
      id: 'w2.t19.add',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const foreign = Operation.implementations(
      'w2-t19-add',
      Operation.implement(addInt, (a, b) => a + b),
    )
    const attested = attestClaims(addInt.descriptor, foreign, {
      identity: [
        [0, 5],
        [5, 0],
      ],
    })
    const policy = Expr.RewritePolicy.verified([Option.getOrThrow(attested.evidence)])

    const typedRes = Expr.specialize(addInt(0, $typed.x), {}, { foreign, rewritePolicy: policy })
    expect(Node.$is('Path')(Path.nodeOf(typedRes.expr))).toBe(true)
    expect(typedRes.receipt.leftAlone.some(entry => entry.reason === 'no-schema')).toBe(false)
    expect(
      typedRes.receipt.applied.some(
        entry => Expr.Applied.$is('Claim')(entry) && entry.claim === 'identity',
      ),
    ).toBe(true)

    const untypedRes = Expr.specialize(
      addInt(0, $untyped.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    expect(Node.$is('Call')(Path.nodeOf(untypedRes.expr))).toBe(true)
    expect(
      untypedRes.receipt.leftAlone.some(
        entry => entry.reason === 'no-schema' && entry.detail.includes('identity'),
      ),
    ).toBe(true)

    const residualTyped = Expr.residualize(
      addInt(0, $typed.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    const residualUntyped = Expr.residualize(
      addInt(0, $untyped.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    expect(Node.$is('Path')(Path.nodeOf(residualTyped))).toBe(true)
    expect(Node.$is('Call')(Path.nodeOf(residualUntyped))).toBe(true)
  })

  it('absorbing: rewrites Path.from(Schema), leaves Path.of<T>() alone with reason no-schema', () => {
    const mulInt = Operation.define({
      id: 'w2.t19.mul',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { absorbing: { value: 0, result: 0, side: 'both' } },
    })
    const foreign = Operation.implementations(
      'w2-t19-mul',
      Operation.implement(mulInt, (a, b) => a * b),
    )
    const attested = attestClaims(mulInt.descriptor, foreign, {
      absorbing: [
        [0, 7],
        [7, 0],
      ],
    })
    const policy = Expr.RewritePolicy.verified([Option.getOrThrow(attested.evidence)])

    const typedRes = Expr.specialize(mulInt(0, $typed.x), {}, { foreign, rewritePolicy: policy })
    expect(Node.$is('Lit')(Path.nodeOf(typedRes.expr))).toBe(true)

    const untypedRes = Expr.specialize(
      mulInt(0, $untyped.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    expect(Node.$is('Call')(Path.nodeOf(untypedRes.expr))).toBe(true)
    expect(
      untypedRes.receipt.leftAlone.some(
        entry => entry.reason === 'no-schema' && entry.detail.includes('absorbing'),
      ),
    ).toBe(true)
  })

  it('idempotent: rewrites Path.from(Schema), leaves Path.of<T>() alone with reason no-schema', () => {
    const maxInt = Operation.define({
      id: 'w2.t19.max',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { idempotent: true },
    })
    const foreign = Operation.implementations(
      'w2-t19-max',
      Operation.implement(maxInt, (a, b) => (a >= b ? a : b)),
    )
    const attested = attestClaims(maxInt.descriptor, foreign, {
      idempotent: [
        [3, 3],
        [9, 9],
      ],
    })
    const policy = Expr.RewritePolicy.verified([Option.getOrThrow(attested.evidence)])

    const typedRes = Expr.specialize(
      maxInt($typed.x, $typed.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    expect(Node.$is('Path')(Path.nodeOf(typedRes.expr))).toBe(true)

    const untypedRes = Expr.specialize(
      maxInt($untyped.x, $untyped.x),
      {},
      { foreign, rewritePolicy: policy },
    )
    expect(Node.$is('Call')(Path.nodeOf(untypedRes.expr))).toBe(true)
    expect(
      untypedRes.receipt.leftAlone.some(
        entry => entry.reason === 'no-schema' && entry.detail.includes('idempotent'),
      ),
    ).toBe(true)
  })
})
