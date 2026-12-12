import { Schema } from 'effect'
import * as Fn from '@doeixd/metakit/fn'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

/** A 32-bit signed integer: a result outside it is the overflow the language refuses. */
export const Int32 = Schema.Int.check(
  Schema.isBetween({ minimum: -(2 ** 31), maximum: 2 ** 31 - 1 }),
)

/** The signature `add` and `mul` share: a plain object, spread into each. */
const binary = { args: [Int32, Int32], returns: Int32 } as const

export const add = Operation.define({
  id: 'int.add',
  ...binary,
  claims: { commutative: true, identity: { value: 0, side: 'both' } },
})

export const mul = Operation.define({
  id: 'int.mul',
  ...binary,
  claims: { commutative: true, identity: { value: 1, side: 'both' } },
})

export const neg = Operation.define({ id: 'int.neg', args: [Int32], returns: Int32 })

export const Integers = Language.make({ int: { add, mul, neg } })

/** The one reusable function: `3x + 7`, checked wherever it is called. */
export const affine = Fn.make({ x: Int32 }, ({ x }) => add(mul(x, 3), 7)).returns(Int32)

/** The JavaScript interpreter: each operation's meaning, completed against the language. */
export const js = Language.complete(
  Integers,
  Operation.implementations(
    'js',
    Operation.implement(add, (a, b) => a + b),
    Operation.implement(mul, (a, b) => a * b),
    Operation.implement(neg, a => -a),
  ),
)
