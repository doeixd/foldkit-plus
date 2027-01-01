import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Num, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

it.each([Schema.Literal(1), Schema.Literals([1, 3])])(
  'expands a derived constant under its literal parameter guard',
  Value => {
    const definition = Fn.make({ x: Value }, () => 1).returns(Schema.Int)
    const Constant = Operation.derived({
      id: 'test.literalConstant',
      version: 1,
      definition,
      args: p => [p.x],
    })
    const foreign = Operation.implementations('literal constant', Constant.implementation)
    const x = Path.make<{ readonly x: number }, typeof Value.Type>(
      ['x'],
      Option.some(Schema.Int.ast),
    )
    const call = Constant(x)
    const expanded = Operation.expandDerived(call, [Constant])

    expect(Expr.evalResult(expanded, { x: 1 })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(call, { x: 1 }, { foreign })).toEqual(Result.succeed(1))
    expect(Result.isFailure(Expr.evalResult(call, { x: 2 }, { foreign }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(expanded, { x: 2 }))).toBe(true)
  },
)

it('keeps an own-nulls call whose unused argument may refuse', () => {
  const definition = Fn.make({ x: Schema.Number }, () => 1).returns(Schema.Int)
  const Constant = Operation.derived({
    id: 'test.ownConstant',
    version: 1,
    definition,
    args: p => [p.x],
    nulls: 'own',
  })
  const foreign = Operation.implementations('own constant', Constant.implementation)
  const call = Constant(Num.mul(2 ** 53, 0))
  const expanded = Operation.expandDerived(call, [Constant])
  const checked = Expr.evalResult(call, {}, { foreign })

  expect(checked).toMatchObject({ failure: { reason: 'unsafe-integer' } })
  expect(Expr.evalResult(expanded, {}, { foreign })).toEqual(checked)
  expect(Path.nodeOf(expanded)).toEqual(Path.nodeOf(call))

  const safe = Constant(0)
  expect(Expr.evalResult(Operation.expandDerived(safe, [Constant]), {})).toEqual(
    Expr.evalResult(safe, {}, { foreign }),
  )
})

it('keeps a derived call returning an unsafe integer literal under Schema.Int', () => {
  const Unsafe = Operation.derived({
    id: 'test.unsafeInt',
    version: 1,
    definition: Fn.make({}, () => 2 ** 53).returns(Schema.Int),
    args: () => [],
  })
  const foreign = Operation.implementations('unsafe integer', Unsafe.implementation)
  const call = Unsafe()
  const expanded = Operation.expandDerived(call, [Unsafe])
  const checked = Expr.evalResult(call, {}, { foreign })

  expect(Result.isFailure(checked)).toBe(true)
  expect(Expr.evalResult(expanded, {}, { foreign })).toEqual(checked)
  expect(Path.nodeOf(expanded)).toEqual(Path.nodeOf(call))
})
