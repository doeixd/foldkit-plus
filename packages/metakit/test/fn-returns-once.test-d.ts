/**
 * W2 T10: a second `.returns(...)` would replace the first Schema, so it is a
 * type error on the line that writes it: on a `Fn` and on a `FnSpec`, after a
 * `where` or an `ensures`, and through what keeps the Schema at run time
 * (`body` of a declared specification, `partial`, `andThen` and `compose`
 * with a declared second function). `map` gives a function with no return
 * Schema, so it may declare one. One declaration still flows on.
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
const fixed = Fn.make({ x: Schema.Int, y: Schema.Int }, ({ x, y }) => Num.add(x, y))
  .returns(Schema.Int)
  .partial({ y: 1 })
// @ts-expect-error: partial application keeps the return Schema
fixed.returns(NonNegative)

const spec = Fn.params({ x: Schema.Int }).returns(NonNegative)
// @ts-expect-error: the same on a specification
spec.returns(Schema.Int)
// @ts-expect-error: after a where clause too
spec.where(({ x }) => Ord.gte(x, 0)).returns(Schema.Int)
// @ts-expect-error: and an ensures clause
spec.ensures(({ result }) => Ord.gte(result, 0)).returns(Schema.Int)
const bodied = spec.body(({ x }) => Num.mul(x, 1))
// @ts-expect-error: the body keeps the specification's return Schema
bodied.returns(Schema.Int)

// Composition keeps the second function's return Schema.
const second = Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, 1)).returns(Schema.Int)
const chained = double.andThen(second)
// @ts-expect-error: andThen with a declared second function
chained.returns(NonNegative)
const composed = Fn.compose(double, second)
// @ts-expect-error: compose with a declared second function
composed.returns(NonNegative)

// What starts with no return Schema may declare one.
const openSecond = Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, 1))
const chainedOpen = double.andThen(openSecond).returns(Schema.Int)
const mapped = declared.map(result => Num.add(result, 1)).returns(Schema.Int)

// `where` gives a function, not the receiver's own type: a field set on the receiver is not promised.
const tagged = Object.assign(double, { extra: 'example' as const })
// @ts-expect-error: `extra` is not kept by `where`
void tagged.where(({ x }) => Ord.gte(x, 0)).extra

// One declaration, then the rest of the chain, still builds a function.
const kept: Fn.Fn<{ readonly x: typeof Schema.Int }, number> = declared.where(({ x }) =>
  Ord.gte(x, 0),
)
const built = spec.where(({ x }) => Ord.gte(x, 0)).body(({ x }) => Num.mul(x, 1))
export { built, chainedOpen, kept, mapped }
