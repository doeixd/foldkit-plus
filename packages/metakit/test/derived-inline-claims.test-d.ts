/**
 * W2 T18 (#671): `Operation.derived` with its definition written inline, and
 * a claim, infers its parameters as a definition held in a `const` does, and
 * a claim the signature cannot take is still an error.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

const plus = Operation.derived({
  id: 'probe.inlinePlus',
  version: 1,
  definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) => Num.add(a, b)).returns(
    Schema.Int,
  ),
  args: p => [p.a, p.b],
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
expectTypeOf(plus.descriptor.args).toExtend<readonly [typeof Schema.Int, typeof Schema.Int]>()
plus(1, 2)

const rising = Operation.derived({
  id: 'probe.inlineRising',
  version: 1,
  definition: Fn.make({ n: Schema.Int }, ({ n }) => Num.add(n, 1)).returns(Schema.Int),
  args: p => [p.n],
  claims: { monotone: ['up'] },
})
rising(3)

Operation.derived({
  id: 'probe.inlineBadClaim',
  version: 1,
  definition: Fn.make({ n: Schema.Int }, ({ n }) => Num.add(n, 1)).returns(Schema.Int),
  // @ts-expect-error: an identity is a claim about two arguments, and this operation takes one
  args: p => [p.n],
  claims: { identity: { value: 0, side: 'both' } },
})
