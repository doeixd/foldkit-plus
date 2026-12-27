/**
 * A set is one value whatever order its members were added in. Two patterns
 * have no order, so a read of them under `Schema.Unknown` lists them as they
 * were added, and equality answers by that order (#989). A repair refuses the
 * equality by name, and still lets a term count such a set.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const [a, b] = [/a/, /b/]
const env = { x: new Set([a, b]), y: new Set([b, a]) }
const equal = Expr.in({ x: Schema.Unknown, y: Schema.Unknown }, ({ x, y }) => Eq.is(x, y))

describe('a set of two patterns, added in either order', () => {
  it.fails('is not called different from itself by evaluation', () => {
    expect(Expr.evalResult(equal, env)).not.toEqual(Result.succeed(false))
  })

  it.fails('is not called different from itself on a page', () => {
    expect(Compile.expr(equal)(env)).not.toEqual({ ok: true, value: false })
  })

  it('has a size, which needs no order', () => {
    const count = Expr.in({ x: Schema.Any }, ({ x }) => Arr.count(x))
    expect(Expr.evalResult(count, { x: env.x })).toEqual(Result.succeed(2))
  })
})
