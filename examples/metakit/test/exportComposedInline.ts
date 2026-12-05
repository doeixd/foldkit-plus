/** Declaration-emit fixture for an inline derived definition (#686). */
import { Schema } from 'effect'
import { Num, type Expression } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const inlineNoClaim = Operation.derived({
  id: 'composed.inlineNoClaim',
  version: 1,
  definition: Fn.make({ a: Count, b: Count }, ({ a, b }) => Num.add(a, b)).returns(Count),
  args: p => [p.a, p.b],
})

export const sum = inlineNoClaim(1, 2)

export const inlineWithClaim = Operation.derived({
  id: 'composed.inlineWithClaim',
  version: 1,
  definition: Fn.make({ a: Count, b: Count }, ({ a, b }) => Num.add(a, b)).returns(Count),
  args: p => [p.a, p.b],
  claims: { commutative: true },
})

export const claimedSum: Expression<unknown, number> = inlineWithClaim(1, 2)

// @ts-expect-error the inline definition also gives the operation exactly two arguments
inlineWithClaim(1)
