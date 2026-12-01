/**
 * A literal `undefined` is outside the value domain (#722): every checked constructor refuses
 * it, so no reader meets one. Evaluation read it as present and residualize as null, so
 * `null.coalesce(undefined, x)` gave `x` one way and `null` the other.
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Build from '@doeixd/metakit/build'

const $ = Path.from(Schema.Struct({ x: Schema.Int }))
const coalesceNull = Build.call<{ readonly x: number }, number>(Build.coreOps['null.coalesce'], [
  null,
  $.x,
])
const refusal = /a literal must be .*got undefined/

describe('a literal undefined', () => {
  it('is refused by every checked constructor, at the top and inside', () => {
    // @ts-expect-error `undefined` is not a `PlainLiteral`
    expect(() => Expr.lit(undefined)).toThrow(refusal)
    expect(() => Build.toNode(undefined)).toThrow(refusal)
    expect(() => Build.call(Build.coreOps['null.coalesce'], [undefined, $.x])).toThrow(refusal)
    expect(() => Build.toNode([1, undefined])).toThrow(/a literal must be/)
    expect(() => Build.toNode({ a: undefined })).toThrow(/a literal must be/)
  })

  it('is refused by the decoder, so a decoded tree holds none', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(coalesceNull))
    const withValue = (value: unknown) => ({
      ...wire,
      node: {
        _tag: 'Call',
        op: { _tag: 'Core', id: 'null.coalesce' },
        args: [
          { _tag: 'Lit', value },
          { _tag: 'Path', segments: ['x'] },
        ],
      },
    })
    const decode = (raw: unknown) =>
      Effect.runSync(
        Effect.result(Artifact.decodeExpr(raw, { env: { x: Schema.Int }, result: Schema.Int })),
      )
    expect(Result.isSuccess(decode(withValue(null)))).toBe(true)
    expect(Result.isFailure(decode(withValue(undefined)))).toBe(true)
  })

  it('leaves null, which every reader reads alike', () => {
    expect(Expr.evaluate(coalesceNull, { x: 7 })).toBe(7)
    expect(Expr.evaluate(Expr.residualize(coalesceNull, {}), { x: 7 })).toBe(7)
  })
})
