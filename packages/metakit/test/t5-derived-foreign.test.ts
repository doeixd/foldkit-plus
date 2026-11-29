import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

const Inner = Operation.define({
  id: 'inner',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})
const definition = Fn.make({ x: Schema.Int }, ({ x }) => Inner(x)).returns(Schema.Int)
const increment = Operation.implement(Inner, x => x + 1)
const double = Operation.implement(Inner, x => x * 2)
const spec = {
  id: 'outer',
  version: 1,
  definition,
  args: <A>(p: { readonly x: A }) => [p.x] as const,
}

it('runs inner operations supplied only by the evaluator', () => {
  const Outer = Operation.derived(spec)
  const foreign = Operation.implementations('evaluation', Outer.implementation, double)

  expect(Expr.evaluate(Outer(3), {}, { foreign })).toBe(6)
})

it('prefers the evaluating implementation to the definition-time one', () => {
  const Outer = Operation.derived({
    ...spec,
    foreign: Operation.implementations('definition', increment),
  })
  const foreign = Operation.implementations('evaluation', Outer.implementation, double)

  expect(Expr.evaluate(Outer(3), {}, { foreign })).toBe(6)
})

it('brings the definition-time implementation along in a table built with Operation.implementations', () => {
  const Outer = Operation.derived({
    ...spec,
    foreign: Operation.implementations('definition', increment),
  })
  const foreign = Operation.implementations('evaluation', Outer.implementation)

  expect(Object.keys(foreign).sort()).toEqual(['inner@1', 'outer@1'])
  expect(Expr.evaluate(Outer(3), {}, { foreign })).toBe(4)
})

it('runs the body only from the evaluating table: one built by hand without the inner key refuses', () => {
  const Outer = Operation.derived({
    ...spec,
    foreign: Operation.implementations('definition', increment),
  })
  const foreign = { [Outer.implementation.key]: Outer.implementation.entry }

  // The inner call's refusal arrives inside the outer implementation's failure.
  expect(Expr.evalResult(Outer(3), {}, { foreign })).toMatchObject({
    failure: {
      reason: 'failed',
      at: 'outer',
      detail: 'outer@1: inner: inner@1: no implementation was given',
    },
  })
})

it('brings along a derived-of-derived operation’s definition-time implementations', () => {
  const Middle = Operation.derived({
    ...spec,
    id: 'middle',
    foreign: Operation.implementations('definition', increment),
  })
  const topDefinition = Fn.make({ x: Schema.Int }, ({ x }) => Middle(x)).returns(Schema.Int)
  const Top = Operation.derived({
    ...spec,
    id: 'top',
    definition: topDefinition,
    foreign: Operation.implementations('middle', Middle.implementation),
  })
  const foreign = Operation.implementations('evaluation', Top.implementation)

  expect(Object.keys(foreign).sort()).toEqual(['inner@1', 'middle@1', 'top@1'])
  expect(Expr.evaluate(Top(3), {}, { foreign })).toBe(4)
})
