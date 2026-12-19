import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
const definition = Fn.params({ amount: Schema.Int, balance: Bounded })
  .returns(Bounded)
  .body(({ balance, amount }) => Num.sub(balance, amount))

const transfer = Operation.derived({
  id: 'probe.transfer',
  version: 1,
  definition,
  args: p => [p.balance, p.amount],
})
expectTypeOf(transfer.descriptor.args).toExtend<readonly [typeof Bounded, typeof Schema.Int]>()
transfer(100, 30)
// @ts-expect-error transfer takes exactly two arguments
transfer(100)
// @ts-expect-error transfer takes exactly two arguments
transfer(100, 30, 1)
Operation.derived({
  id: 'probe.badParameter',
  version: 1,
  definition,
  // @ts-expect-error no parameter named amont
  args: p => [p.balance, p.amont],
})

const flagDefinition = Fn.make(
  { enabled: Schema.Boolean, amount: Bounded },
  ({ enabled }) => enabled,
).returns(Schema.Boolean)
const flag = Operation.derived({
  id: 'probe.flag',
  version: 1,
  definition: flagDefinition,
  args: p => [p.amount, p.enabled],
})
expectTypeOf(flag.descriptor.args).toExtend<readonly [typeof Bounded, typeof Schema.Boolean]>()
// @ts-expect-error the positional parameters are ordered by args
flag(true, 1)

const addDefinition = Fn.make({ a: Bounded, b: Bounded }, ({ a, b }) => Num.add(a, b)).returns(
  Bounded,
)
const add = Operation.derived({
  id: 'probe.add',
  version: 1,
  definition: addDefinition,
  args: p => [p.a, p.b],
  claims: { commutative: true },
})
expectTypeOf(add.descriptor.claims.commutative).toEqualTypeOf<true>()
Operation.derived({
  id: 'probe.badClaim',
  version: 1,
  definition: flagDefinition,
  // @ts-expect-error a number and a boolean do not form a commutative operation
  args: p => [p.amount, p.enabled],
  claims: { commutative: true },
})

const primitive = Operation.define({
  id: 'probe.primitive',
  version: 1,
  args: [Bounded, Bounded],
  returns: Bounded,
})
expectTypeOf(primitive.descriptor.nulls).toEqualTypeOf<'strict'>()
// @ts-expect-error primitive operations also require their full argument list
primitive(100)
