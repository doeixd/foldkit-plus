/**
 * Type inference and negative checks for `Arr` in both data-first and `.pipe(...)`
 * data-last forms (W12 item 25(c), row 115).
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Eq, Expr, Ord, Path } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'

const Item = Schema.Struct({
  id: Schema.String,
  done: Schema.Boolean,
  active: Schema.Boolean,
  price: Schema.Int,
})
type Item = typeof Item.Type

const Cell = Schema.Literals(['empty', 'X', 'O'])
type Cell = typeof Cell.Type

const State = Schema.Struct({
  items: Schema.Array(Item),
  maybeItems: Schema.NullOr(Schema.Array(Item)),
  nums: Schema.Array(Schema.Int),
  tags: Schema.Array(Schema.String),
  board: Schema.Tuple([Cell, Cell, Cell]),
  pair: Schema.Tuple([Schema.String, Schema.Int]),
  head: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
  index: Schema.Int,
  pairIndex: Schema.Literals([0, 1]),
  label: Schema.String,
})
type State = typeof State.Type
const $ = Path.from(State)

const Input = Schema.Struct({
  cell: Schema.Literals([0, 1, 2]),
  threshold: Schema.Int,
})
type Input = typeof Input.Type
const input = Path.from(Input)

const addOp = Operation.define({
  id: 'dualTest.add',
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
  },
})

// at: data-first and data-last, list and tuple (literal, literal-union, computed)
expectTypeOf(Arr.at($.nums, $.index)).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf($.nums.pipe(Arr.at($.index))).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf($.pair.pipe(Arr.at(0))).toEqualTypeOf<Expr.Expr<State, string>>()
expectTypeOf($.pair.pipe(Arr.at(1))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf($.pair.pipe(Arr.at($.pairIndex))).toEqualTypeOf<Expr.Expr<State, string | number>>()
expectTypeOf($.pair.pipe(Arr.at($.index))).toEqualTypeOf<Expr.Expr<State, string | number | null>>()
expectTypeOf($.head.pipe(Arr.at(0))).toEqualTypeOf<Expr.Expr<State, string>>()
expectTypeOf($.board.pipe(Arr.at(input.cell))).toEqualTypeOf<Expr.Expr<State & Input, Cell>>()

// with: data-first and data-last, list and tuple
expectTypeOf(Arr.with($.board, input.cell, 'X')).toEqualTypeOf<
  Expr.Expr<State & Input, readonly [Cell, Cell, Cell]>
>()
expectTypeOf($.board.pipe(Arr.with(input.cell, 'X'))).toEqualTypeOf<
  Expr.Expr<State & Input, readonly [Cell, Cell, Cell]>
>()
expectTypeOf($.pair.pipe(Arr.with(0, 'ok'))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, number]>
>()
expectTypeOf($.pair.pipe(Arr.with(1, 7))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, number]>
>()
expectTypeOf($.head.pipe(Arr.with(3, 1))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, ...Array<number>]>
>()

// any / every: data-last callback inference, non-nullable and nullable, cross-env, chained after with
expectTypeOf($.items.pipe(Arr.any(each => Eq.is(each.done, true)))).toEqualTypeOf<
  Expr.Expr<State, boolean>
>()
expectTypeOf($.maybeItems.pipe(Arr.any(each => Eq.is(each.done, true)))).toEqualTypeOf<
  Expr.Expr<State, boolean | null>
>()
expectTypeOf($.nums.pipe(Arr.every(n => Ord.gt(n, 0)))).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf($.nums.pipe(Arr.every(n => Ord.gt(n, input.threshold)))).toEqualTypeOf<
  Expr.Expr<State & Input, boolean>
>()
expectTypeOf(
  $.board.pipe(
    Arr.with(input.cell, 'X'),
    Arr.every(c => Eq.is(c, 'X')),
  ),
).toEqualTypeOf<Expr.Expr<State & Input, boolean>>()

// count: 0-arg pipe and filtered data-last
expectTypeOf($.items.pipe(Arr.count())).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf($.maybeItems.pipe(Arr.count())).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf($.items.pipe(Arr.count(each => each.done))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf($.maybeItems.pipe(Arr.count(each => each.done))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()

// sum / min / max: data-last without and with filter
expectTypeOf($.items.pipe(Arr.sum(each => each.price))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf($.maybeItems.pipe(Arr.sum(each => each.price))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.sum(
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf($.items.pipe(Arr.min(each => each.price))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.min(
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf($.items.pipe(Arr.max(each => each.price))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.max(
      each => each.price,
      each => each.active,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()

// find: data-last with test only and with projection
expectTypeOf($.items.pipe(Arr.find(each => each.active))).toEqualTypeOf<
  Expr.Expr<State, Item | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.find(
      each => each.active,
      each => each.id,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, string | null>>()

// keep: data-last, non-nullable and nullable, chained
expectTypeOf($.items.pipe(Arr.keep(each => each.done))).toEqualTypeOf<
  Expr.Expr<State, ReadonlyArray<Item>>
>()
expectTypeOf($.maybeItems.pipe(Arr.keep(each => each.done))).toEqualTypeOf<
  Expr.Expr<State, ReadonlyArray<Item> | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.keep(each => each.active),
    Arr.sum(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()

// reduce: data-last without and with filter
expectTypeOf($.items.pipe(Arr.reduce(addOp, each => each.price))).toEqualTypeOf<
  Expr.Expr<State, number>
>()
expectTypeOf($.maybeItems.pipe(Arr.reduce(addOp, each => each.price))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(
  $.items.pipe(
    Arr.reduce(
      addOp,
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()

// isEmpty / nonEmpty / has: pipeable
expectTypeOf($.items.pipe(Arr.isEmpty)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf($.items.pipe(Arr.nonEmpty)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf($.tags.pipe(Arr.has('vip'))).toEqualTypeOf<Expr.Expr<State, boolean>>()

// Negative tests (each on its own line)

// @ts-expect-error non-numeric index in data-last Arr.at
$.board.pipe(Arr.at($.label))

// @ts-expect-error out-of-range literal index on tuple in data-last Arr.at
$.pair.pipe(Arr.at(2))

// @ts-expect-error wrong value type for list in data-last Arr.with
$.board.pipe(Arr.with(0, 'Z'))

// @ts-expect-error wrong value type for tuple position in data-last Arr.with
$.pair.pipe(Arr.with(1, 'x'))

// @ts-expect-error out-of-range literal index on tuple in data-last Arr.with
$.pair.pipe(Arr.with(2, 7))

// @ts-expect-error computed index on heterogeneous tuple in data-last Arr.with
$.pair.pipe(Arr.with($.index, 'x'))

// @ts-expect-error non-boolean predicate in data-last Arr.any
$.items.pipe(Arr.any(each => each.price))

// @ts-expect-error non-boolean predicate in data-last Arr.every
$.nums.pipe(Arr.every(n => n))

// @ts-expect-error non-numeric value in data-last Arr.sum
$.items.pipe(Arr.sum(each => each.id))

$.items.pipe(
  Arr.sum(
    // @ts-expect-error non-boolean filter in data-last Arr.sum
    each => each.price,
    each => each.id,
  ),
)

// @ts-expect-error unknown property on element in data-last Arr.find
$.items.pipe(Arr.find(each => each.nonexistent))

// @ts-expect-error non-boolean predicate in data-last Arr.count
$.items.pipe(Arr.count(each => each.price))

// @ts-expect-error non-boolean predicate in data-last Arr.keep
$.items.pipe(Arr.keep(each => each.price))

// @ts-expect-error wrong value type in data-last Arr.reduce
$.items.pipe(Arr.reduce(addOp, each => each.id))

// @ts-expect-error non-array Expr piped into data-last Arr.any
$.label.pipe(Arr.any(() => true))
