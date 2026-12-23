/**
 * W2: `Operation.implementations` brings along what a derived operation was
 * defined with, and refuses two derived operations defined with different
 * implementations of one key unless the list names the one to use.
 */
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

const Inner = Operation.define({
  id: 'w2.inner',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})
const increment = Operation.implement(Inner, x => x + 1)
const double = Operation.implement(Inner, x => x * 2)
const definition = Fn.make({ x: Schema.Int }, ({ x }) => Inner(x)).returns(Schema.Int)
const via = (id: string, inner: Operation.Implementation) =>
  Operation.derived({
    id,
    version: 1,
    definition,
    args: p => [p.x],
    foreign: Operation.implementations(id, inner),
  })
const ViaIncrement = via('w2.viaIncrement', increment)
const ViaDouble = via('w2.viaDouble', double)
const ViaIncrementToo = via('w2.viaIncrementToo', increment)

it('refuses two derived operations defined with different implementations of one key', () => {
  expect(() =>
    Operation.implementations('both', ViaIncrement.implementation, ViaDouble.implementation),
  ).toThrow(
    /two implementations of "w2\.inner@1" by the tables it is made from; pass the one to use/,
  )
})

it('takes the implementation the list names over the ones brought along', () => {
  const foreign = Operation.implementations(
    'both',
    ViaIncrement.implementation,
    ViaDouble.implementation,
    double,
  )
  expect(Expr.evaluate(ViaIncrement(3), {}, { foreign })).toBe(6)
  expect(Expr.evaluate(ViaDouble(3), {}, { foreign })).toBe(6)
})

it('accepts two derived operations defined with the same implementation', () => {
  const foreign = Operation.implementations(
    'same',
    ViaIncrement.implementation,
    ViaIncrementToo.implementation,
  )
  expect(Expr.evaluate(ViaIncrementToo(3), {}, { foreign })).toBe(4)
})
