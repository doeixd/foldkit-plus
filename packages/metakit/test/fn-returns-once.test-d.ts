/**
 * W2 T10: a second `.returns(...)` would replace the first Schema, so it is a
 * type error on the line that writes it, on a `Fn` and on a `FnSpec`, also
 * after a `where` or an `ensures` in between. One declaration still flows on.
 */
import { Schema } from 'effect'
import { Num, Ord } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'

const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const double = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2))
const declared = double.returns(Schema.Int)
// @ts-expect-error: the return Schema is already declared
declared.returns(NonNegative)
// @ts-expect-error: a where clause in between keeps it declared
declared.where(({ x }) => Ord.gte(x, 0)).returns(NonNegative)
// @ts-expect-error: and an ensures clause
declared.ensures(({ result }) => Ord.gte(result, 0)).returns(NonNegative)

const spec = Fn.params({ x: Schema.Int }).returns(NonNegative)
// @ts-expect-error: the same on a specification
spec.returns(Schema.Int)
// @ts-expect-error: after a where clause too
spec.where(({ x }) => Ord.gte(x, 0)).returns(Schema.Int)

// One declaration, then the rest of the chain, still builds a function.
const kept: Fn.Fn<{ readonly x: typeof Schema.Int }, number> = declared.where(({ x }) =>
  Ord.gte(x, 0),
)
const built = spec.where(({ x }) => Ord.gte(x, 0)).body(({ x }) => Num.mul(x, 1))
export { built, kept }
