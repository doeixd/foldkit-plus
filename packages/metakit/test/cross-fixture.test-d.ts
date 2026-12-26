/**
 * W12 item 19: the misuse each cross-project fixture guards against is an
 * error on the line it is written, not a refusal at run time.
 */
import { Schema } from 'effect'
import { Arr, Eq, Expr, Num, Ord, Rec } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Shape = Schema.Union([
  Schema.TaggedStruct('Circle', { r: Small }),
  Schema.TaggedStruct('Rect', { w: Small, h: Small }),
])
const Point = Schema.Struct({ x: Small, y: Small })
const Item = Schema.Struct({ k: Small })

// A tagged match: a case missing, a case for a tag the union lacks, and a branch reading another variant's field.
Expr.in({ shape: Shape }, ({ shape }) =>
  // @ts-expect-error the union has a Rect case this match leaves out
  Expr.matchTagsExhaustive(shape, { Circle: () => 0 }),
)
Expr.in({ shape: Shape }, ({ shape }) =>
  // @ts-expect-error Square is no tag of the union
  Expr.matchTagsExhaustive(shape, { Circle: () => 0, Rect: () => 0, Square: () => 0 }),
)
Expr.in({ shape: Shape }, ({ shape }) =>
  Expr.matchTagsExhaustive(shape, {
    // @ts-expect-error a Circle has no `w`
    Circle: c => c.w,
    Rect: () => 0,
  }),
)

// Structured construction: a field missing, a field the Schema lacks, a field of the wrong type, a read of a field the record lacks.
// @ts-expect-error y is required
Rec.make(Point, { x: Expr.lit(1) })
// @ts-expect-error z is no field of Point
Rec.make(Point, { x: Expr.lit(1), y: Expr.lit(2), z: Expr.lit(3) })
// @ts-expect-error x is a number
Rec.make(Point, { x: Expr.lit('a'), y: Expr.lit(2) })
Rec.get(
  Rec.make(Point, { x: Expr.lit(1), y: Expr.lit(2) }),
  p =>
    // @ts-expect-error z is no field of Point
    p.z,
)

// Nested bindings: an inner binder reads a field its element lacks, and a number is no list.
Expr.in({ xs: Schema.Array(Item), ys: Schema.Array(Item) }, ({ xs, ys }) =>
  Arr.any(xs, x =>
    // @ts-expect-error y has no `w`
    Arr.any(ys, y => Eq.is(x.k, y.w)),
  ),
)
Expr.in({ n: Small }, ({ n }) =>
  // @ts-expect-error a number is not a list
  Arr.any(n, x => Eq.is(x, 1)),
)

// A shared term is one Expr value: it keeps its type in every place it is used.
Expr.in({ a: Small, b: Small }, ({ a, b }) => {
  const total = Num.add(a, b)
  // @ts-expect-error a number is not a text
  return Eq.is(total, 'text')
})
Expr.in({ a: Small }, ({ a }) =>
  // @ts-expect-error a text is not a number
  Num.add(a, 'text'),
)

// A contract-bearing call: an argument missing, an argument of the wrong type, an `ensures` reading a parameter the function lacks.
const spend = Fn.make({ balance: Small, cost: Small }, ({ balance, cost }) =>
  Num.sub(balance, cost),
)
  .where(({ balance, cost }) => Ord.lte(cost, balance))
  .returns(Small)
Expr.in({ a: Small }, ({ a }) =>
  // @ts-expect-error cost is missing
  spend({ balance: a }),
)
Expr.in({ a: Small }, ({ a }) =>
  // @ts-expect-error a text is not a cost
  spend({ balance: a, cost: 'x' }),
)
spend.ensures(({ params }) =>
  // @ts-expect-error spend has no `price`
  Ord.lte(params.price, 0),
)

// An invalid claimed law: a claim of the wrong shape, an implementation of the wrong arity or result.
Operation.define({
  id: 'fixture.bad-claim',
  version: 1,
  args: [Small, Small],
  returns: Schema.Int,
  // @ts-expect-error a claimed identity is a value and a side
  claims: { identity: 0 },
})
const mix = Operation.define({
  id: 'fixture.mix',
  version: 1,
  args: [Small, Small],
  returns: Schema.Int,
  claims: { identity: { value: 0, side: 'right' } },
})
// @ts-expect-error mix takes numbers
Operation.implement(mix, (x: string, y: number) => y)
// @ts-expect-error mix returns a number
Operation.implement(mix, (x: number, y: number) => `${x}${y}`)
