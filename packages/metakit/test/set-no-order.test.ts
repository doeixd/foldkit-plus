import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { UNORDERED_MEMBER } from '../src/loweredTable.js'

const refusal = { reason: 'unsupported', at: 'eq.is', detail: UNORDERED_MEMBER }
const [a, b] = [/a/, /b/]
const env = { x: new Set([a, b]), y: new Set([b, a]) }
const equal = Expr.in({ x: Schema.Unknown, y: Schema.Unknown }, ({ x, y }) => Eq.is(x, y))

describe('a set of two patterns, added in either order', () => {
  it('refuses equality in evaluation', () => {
    expect(Expr.evalResult(equal, env)).toMatchObject({ failure: refusal })
  })

  it('refuses equality on a page', () => {
    expect(Compile.expr(equal)(env)).toMatchObject({ ok: false, refusal })
  })

  it('has a size, which needs no order', () => {
    const count = Expr.in({ x: Schema.Any }, ({ x }) => Arr.count(x))
    expect(Expr.evalResult(count, { x: env.x })).toEqual(Result.succeed(2))
  })
})
