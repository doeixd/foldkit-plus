import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Expr, Node, Num } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

describe('W2 r4 finding E: expandDerived preserves non-finite refusals', () => {
  const echo = Fn.make({ a: Schema.Number }, ({ a }) => a).returns(Schema.Number)
  const derived = Operation.derived({
    id: 'w2.echo',
    version: 1,
    definition: echo,
    args: p => [p.a],
  })
  const foreign = Operation.implementations('echo', derived.implementation)

  it('refuses Infinity, -Infinity, and NaN just as the unexpanded call does', () => {
    const Row = Schema.Struct({ x: Schema.Number })
    const expr = Expr.in({ row: Row }, ({ row }) => derived(row.x))
    const expanded = Operation.expandDerived(expr, [derived])

    for (const bad of [Infinity, -Infinity, Number.NaN]) {
      const ref = Expr.evalResult(expr, { row: { x: bad } }, { foreign })
      const exp = Expr.evalResult(expanded, { row: { x: bad } }, { foreign })
      expect(ref).toMatchObject({ failure: { reason: 'non-finite' } })
      expect(exp).toEqual(ref)
    }

    expect(Expr.evalResult(expanded, { row: { x: 42 } }, { foreign })).toEqual(Result.succeed(42))
  })

  it('still expands when the result is statically known to be finite', () => {
    const FiniteRow = Schema.Struct({ x: Schema.Finite })
    const finiteExpr = Expr.in({ row: FiniteRow }, ({ row }) => derived(row.x))
    const finiteExpanded = Operation.expandDerived(finiteExpr, [derived])
    expect(Node.$is('Call')(Path.nodeOf(finiteExpanded))).toBe(false)
    expect(Expr.evalResult(finiteExpanded, { row: { x: 42 } })).toEqual(Result.succeed(42))

    const addOneDefinition = Fn.make({ a: Schema.Number }, ({ a }) => Num.add(a, 1)).returns(
      Schema.Number,
    )
    const addOne = Operation.derived({
      id: 'w2.addOne',
      version: 1,
      definition: addOneDefinition,
      args: p => [p.a],
    })
    const NumRow = Schema.Struct({ x: Schema.Number })
    const addExpr = Expr.in({ row: NumRow }, ({ row }) => addOne(row.x))
    const addExpanded = Operation.expandDerived(addExpr, [addOne])
    expect(Node.$is('Call')(Path.nodeOf(addExpanded))).toBe(false)
    expect(Expr.evalResult(addExpanded, { row: { x: Infinity } })).toMatchObject({
      failure: { reason: 'non-finite' },
    })
    expect(Expr.evalResult(addExpanded, { row: { x: 41 } })).toEqual(Result.succeed(42))
  })
})
