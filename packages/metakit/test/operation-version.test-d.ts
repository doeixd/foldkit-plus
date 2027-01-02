/**
 * `version` is 1 when omitted (#713), and a signature spread from a plain object types the
 * operation, its claims and its implementation as one written inline does.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const Int = Schema.Int
const binary = { args: [Int, Int], returns: Int } as const

const add = Operation.define({ id: 'int.add', ...binary, claims: { commutative: true } })
expectTypeOf(add.descriptor.version).toEqualTypeOf<1>()
// `commutative` type-checks only when `Args` inferred as a two-element tuple from the spread.
expectTypeOf(add.descriptor.args).toHaveProperty('1')
expectTypeOf(add.descriptor.claims.commutative).toEqualTypeOf<true>()

const addV2 = Operation.define({ id: 'int.add', version: 2, ...binary })
expectTypeOf(addV2.descriptor.version).toEqualTypeOf<2>()

const neg = Operation.define({ id: 'int.neg', args: [Int], returns: Int })
expectTypeOf(neg.descriptor.version).toEqualTypeOf<1>()
Operation.define({
  id: 'int.neg2',
  args: [Int],
  returns: Int,
  // @ts-expect-error commutative needs two arguments, which the unary signature lacks
  claims: { commutative: true },
})

Operation.implement(add, (a, b) => {
  expectTypeOf(a).toEqualTypeOf<number>()
  expectTypeOf(b).toEqualTypeOf<number>()
  return a + b
})
// @ts-expect-error an implementation must return the result Schema's type
Operation.implement(add, (a, b) => `${a}${b}`)
// @ts-expect-error an implementation must take the declared argument types
Operation.implement(neg, (a: string) => a.length)

const halve = Operation.derived({
  id: 'int.halve',
  definition: Fn.make({ n: Int }, ({ n }) => n).returns(Int),
  args: p => [p.n],
})
expectTypeOf(halve.descriptor.version).toEqualTypeOf<1>()
