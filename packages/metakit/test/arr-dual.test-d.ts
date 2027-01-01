/**
 * Type inference and negative checks for `Arr` in both data-first and `pipe(...)`
 * data-last forms (W12 item 25(c), row 115).
 */
import { Schema, pipe } from 'effect'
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
expectTypeOf(pipe($.nums, Arr.at($.index))).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(pipe($.pair, Arr.at(0))).toEqualTypeOf<Expr.Expr<State, string>>()
expectTypeOf(pipe($.pair, Arr.at(1))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(pipe($.pair, Arr.at($.pairIndex))).toEqualTypeOf<Expr.Expr<State, string | number>>()
expectTypeOf(pipe($.pair, Arr.at($.index))).toEqualTypeOf<
  Expr.Expr<State, string | number | null>
>()
expectTypeOf(pipe($.head, Arr.at(0))).toEqualTypeOf<Expr.Expr<State, string>>()
expectTypeOf(pipe($.board, Arr.at(input.cell))).toEqualTypeOf<Expr.Expr<State & Input, Cell>>()

// with: data-first and data-last, list and tuple
expectTypeOf(Arr.with($.board, input.cell, 'X')).toEqualTypeOf<
  Expr.Expr<State & Input, readonly [Cell, Cell, Cell]>
>()
expectTypeOf(pipe($.board, Arr.with(input.cell, 'X'))).toEqualTypeOf<
  Expr.Expr<State & Input, readonly [Cell, Cell, Cell]>
>()
expectTypeOf(pipe($.pair, Arr.with(0, 'ok'))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, number]>
>()
expectTypeOf(pipe($.pair, Arr.with(1, 7))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, number]>
>()
expectTypeOf(pipe($.head, Arr.with(3, 1))).toEqualTypeOf<
  Expr.Expr<State, readonly [string, ...Array<number>]>
>()

// any / every: data-last callback inference, non-nullable and nullable, cross-env, chained after with
expectTypeOf(
  pipe(
    $.items,
    Arr.any(each => Eq.is(each.done, true)),
  ),
).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(
  pipe(
    $.maybeItems,
    Arr.any(each => Eq.is(each.done, true)),
  ),
).toEqualTypeOf<Expr.Expr<State, boolean | null>>()
expectTypeOf(
  pipe(
    $.nums,
    Arr.every(n => Ord.gt(n, 0)),
  ),
).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(
  pipe(
    $.nums,
    Arr.every(n => Ord.gt(n, input.threshold)),
  ),
).toEqualTypeOf<Expr.Expr<State & Input, boolean>>()
expectTypeOf(
  pipe(
    $.board,
    Arr.with(input.cell, 'X'),
    Arr.every(c => Eq.is(c, 'X')),
  ),
).toEqualTypeOf<Expr.Expr<State & Input, boolean>>()

// count: 0-arg pipe and filtered data-last
expectTypeOf(pipe($.items, Arr.count())).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(pipe($.maybeItems, Arr.count())).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.count(each => each.done),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(
  pipe(
    $.maybeItems,
    Arr.count(each => each.done),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()

// sum / min / max: data-last without and with filter
expectTypeOf(
  pipe(
    $.items,
    Arr.sum(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(
  pipe(
    $.maybeItems,
    Arr.sum(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.sum(
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.min(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.min(
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.max(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.max(
      each => each.price,
      each => each.active,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()

// find: data-last with test only and with projection
expectTypeOf(
  pipe(
    $.items,
    Arr.find(each => each.active),
  ),
).toEqualTypeOf<Expr.Expr<State, Item | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.find(
      each => each.active,
      each => each.id,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, string | null>>()

// keep: data-last, non-nullable and nullable, chained
expectTypeOf(
  pipe(
    $.items,
    Arr.keep(each => each.done),
  ),
).toEqualTypeOf<Expr.Expr<State, ReadonlyArray<Item>>>()
expectTypeOf(
  pipe(
    $.maybeItems,
    Arr.keep(each => each.done),
  ),
).toEqualTypeOf<Expr.Expr<State, ReadonlyArray<Item> | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.keep(each => each.active),
    Arr.sum(each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()

// reduce: data-last without and with filter
expectTypeOf(
  pipe(
    $.items,
    Arr.reduce(addOp, each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(
  pipe(
    $.maybeItems,
    Arr.reduce(addOp, each => each.price),
  ),
).toEqualTypeOf<Expr.Expr<State, number | null>>()
expectTypeOf(
  pipe(
    $.items,
    Arr.reduce(
      addOp,
      each => each.price,
      each => each.done,
    ),
  ),
).toEqualTypeOf<Expr.Expr<State, number>>()

// isEmpty / nonEmpty / has: pipeable
expectTypeOf(pipe($.items, Arr.isEmpty)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(pipe($.items, Arr.nonEmpty)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(pipe($.tags, Arr.has('vip'))).toEqualTypeOf<Expr.Expr<State, boolean>>()

// Negative tests (each on its own line)

// @ts-expect-error non-numeric index in data-last Arr.at
pipe($.board, Arr.at($.label))

// @ts-expect-error out-of-range literal index on tuple in data-last Arr.at
pipe($.pair, Arr.at(2))

// @ts-expect-error wrong value type for list in data-last Arr.with
pipe($.board, Arr.with(0, 'Z'))

// @ts-expect-error wrong value type for tuple position in data-last Arr.with
pipe($.pair, Arr.with(1, 'x'))

// @ts-expect-error out-of-range literal index on tuple in data-last Arr.with
pipe($.pair, Arr.with(2, 7))

// @ts-expect-error computed index on heterogeneous tuple in data-last Arr.with
pipe($.pair, Arr.with($.index, 'x'))

pipe(
  $.items,
  // @ts-expect-error non-boolean predicate in data-last Arr.any
  Arr.any(each => each.price),
)

pipe(
  $.nums,
  // @ts-expect-error non-boolean predicate in data-last Arr.every
  Arr.every(n => n),
)

pipe(
  $.items,
  // @ts-expect-error non-numeric value in data-last Arr.sum
  Arr.sum(each => each.id),
)

pipe(
  $.items,
  Arr.sum(
    // @ts-expect-error non-boolean filter in data-last Arr.sum
    each => each.price,
    each => each.id,
  ),
)

pipe(
  $.items,
  // @ts-expect-error unknown property on element in data-last Arr.find
  Arr.find(each => each.nonexistent),
)

pipe(
  $.items,
  // @ts-expect-error non-boolean predicate in data-last Arr.count
  Arr.count(each => each.price),
)

pipe(
  $.items,
  // @ts-expect-error non-boolean predicate in data-last Arr.keep
  Arr.keep(each => each.price),
)

pipe(
  $.items,
  // @ts-expect-error wrong value type in data-last Arr.reduce
  Arr.reduce(addOp, each => each.id),
)

pipe(
  // @ts-expect-error non-array Expr piped into data-last Arr.any
  $.label,
  Arr.any(() => true),
)
