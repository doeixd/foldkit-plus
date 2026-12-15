/**
 * W2 unmet type-level clauses:
 * - T10: a second `.returns(...)` on a `Fn` or `FnSpec` is a type error.
 * - T18: `Operation.derived` with an inline `Fn.make(...)` definition and a claim
 *   infers its parameters and accepts valid claims while rejecting invalid ones.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num, Ord } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

// --- T10: second .returns() is a type error ---

const fnWithReturn = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(NonNegative)
// @ts-expect-error: second .returns() on Fn is forbidden
fnWithReturn.returns(Schema.Int)
// @ts-expect-error: second .returns() after .where() on Fn is forbidden
fnWithReturn.where(({ x }) => Ord.gte(x, 0)).returns(Schema.Int)
// @ts-expect-error: second .returns() after .ensures() on Fn is forbidden
fnWithReturn.ensures(({ result }) => Ord.gte(result, 0)).returns(Schema.Int)

const specWithReturn = Fn.params({ x: Schema.Int }).returns(NonNegative)
// @ts-expect-error: second .returns() on FnSpec is forbidden
specWithReturn.returns(Schema.Int)
// @ts-expect-error: second .returns() after .where() on FnSpec is forbidden
specWithReturn.where(({ x }) => Ord.gte(x, 0)).returns(Schema.Int)
// @ts-expect-error: second .returns() after .ensures() on FnSpec is forbidden
specWithReturn.ensures(({ result }) => Ord.gte(result, 0)).returns(Schema.Int)

// --- T18: Operation.derived with inline Fn.make(...) and claims ---

const inlineAdd = Operation.derived({
  id: 'w2.t18.inlineAdd',
  version: 1,
  definition: Fn.make({ a: Bounded, b: Bounded }, ({ a, b }) => Num.add(a, b)).returns(Bounded),
  args: p => [p.a, p.b],
  claims: {
    commutative: true,
    identity: { value: 0, side: 'both' },
  },
})
expectTypeOf(inlineAdd.descriptor.args).toExtend<readonly [typeof Bounded, typeof Bounded]>()
expectTypeOf(inlineAdd.descriptor.claims.commutative).toEqualTypeOf<true>()
expectTypeOf(inlineAdd.descriptor.claims.identity.value).toEqualTypeOf<0>()
expectTypeOf(inlineAdd.descriptor.claims.identity.side).toEqualTypeOf<'both'>()
inlineAdd(1, 2)
// @ts-expect-error inlineAdd takes two number arguments
inlineAdd(1)
// @ts-expect-error inlineAdd rejects string arguments
inlineAdd('a', 2)

Operation.derived({
  id: 'w2.t18.badInlineClaim',
  version: 1,
  definition: Fn.make({ a: Bounded }, ({ a }) => a).returns(Bounded),
  // @ts-expect-error identity claim requires a binary operation
  args: p => [p.a],
  claims: { identity: { value: 0, side: 'both' } },
})

export { fnWithReturn, inlineAdd, specWithReturn }
