/**
 * Type inference and negative checks for `Rec` (`make`, `with`, `pick`, `omit`,
 * `merge`) in both data-first and `pipe(...)` data-last forms (W12 item 25(b)).
 */
import { Schema, pipe } from 'effect'
import { expectTypeOf } from 'vitest'
import { Eq, Expr, Num, Path } from '@doeixd/metakit'
import * as Rec from '../src/ops/rec.js'

const Pos = Schema.Struct({
  row: Schema.Int,
  col: Schema.Int,
})
type Pos = typeof Pos.Type

const Item = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  active: Schema.Boolean,
})
type Item = typeof Item.Type

const Extra = Schema.Struct({
  name: Schema.Int,
  score: Schema.Int,
})
type Extra = typeof Extra.Type

const Editing = Schema.TaggedStruct('Editing', {
  draft: Schema.String,
  count: Schema.Int,
})
type Editing = typeof Editing.Type

const WithOptional = Schema.Struct({
  id: Schema.Int,
  note: Schema.Option(Schema.String),
  label: Schema.optionalKey(Schema.String),
})
type WithOptional = typeof WithOptional.Type

const State = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
  item: Item,
  maybeItem: Schema.NullOr(Item),
  extra: Extra,
  maybeExtra: Schema.NullOr(Extra),
  step: Schema.Int,
  text: Schema.String,
})
type State = typeof State.Type
const $ = Path.from(State)

const Other = Schema.Struct({
  bonus: Schema.Int,
})
type Other = typeof Other.Type
const other = Path.from(Other)

// Rec.make: literals, expressions, cross-env, TaggedStruct, optional/Option fields
const litPos = Rec.make(Pos, { row: 1, col: 2 })
expectTypeOf(litPos).toEqualTypeOf<Expr.Expr<unknown, Pos>>()

const exprPos = Rec.make(Pos, { row: Num.add($.pos.row, $.step), col: 2 })
expectTypeOf(exprPos).toEqualTypeOf<Expr.Expr<State, Pos>>()

const crossEnvPos = Rec.make(Pos, { row: $.pos.row, col: other.bonus })
expectTypeOf(crossEnvPos).toEqualTypeOf<Expr.Expr<State & Other, Pos>>()

const editing = Rec.make(Editing, { draft: $.text, count: 1 })
expectTypeOf(editing).toEqualTypeOf<Expr.Expr<State, Editing>>()

const optRec = Rec.make(WithOptional, { id: 1, note: null })
// Its record is stored with `label` left out where it is read as null, and the term says so.
expectTypeOf(optRec).toEqualTypeOf<
  Expr.Expr<unknown, Path.Read<WithOptional>> & Path.StoredAt<WithOptional>
>()

// Rec.with: data-first and data-last, nullable, cross-env
const withFirst = Rec.with($.pos, { row: Num.add($.pos.row, 1) })
expectTypeOf(withFirst).toEqualTypeOf<Expr.Expr<State, Pos>>()

const withLast = pipe($.pos, Rec.with({ col: 5 }))
expectTypeOf(withLast).toEqualTypeOf<Expr.Expr<State, Pos>>()

const withCrossEnv = pipe($.pos, Rec.with({ row: other.bonus }))
expectTypeOf(withCrossEnv).toEqualTypeOf<Expr.Expr<State & Other, Pos>>()

const withNullable = pipe($.maybePos, Rec.with({ row: 0 }))
expectTypeOf(withNullable).toEqualTypeOf<Expr.Expr<State, Pos | null>>()

// Rec.pick: data-first and data-last, nullable
const pickFirst = Rec.pick($.item, r => [r.id, r.name])
expectTypeOf(pickFirst).toEqualTypeOf<Expr.Expr<State, Pick<Item, 'id' | 'name'>>>()

const pickLast = pipe(
  $.item,
  Rec.pick(r => [r.id, r.active]),
)
expectTypeOf(pickLast).toEqualTypeOf<Expr.Expr<State, Pick<Item, 'id' | 'active'>>>()

const pickNullable = pipe(
  $.maybeItem,
  Rec.pick(r => [r.name]),
)
expectTypeOf(pickNullable).toEqualTypeOf<Expr.Expr<State, Pick<Item, 'name'> | null>>()

// Rec.omit: data-first and data-last, nullable
const omitFirst = Rec.omit($.item, r => [r.active])
expectTypeOf(omitFirst).toEqualTypeOf<Expr.Expr<State, Omit<Item, 'active'>>>()

const omitLast = pipe(
  $.item,
  Rec.omit(r => [r.id, r.active]),
)
expectTypeOf(omitLast).toEqualTypeOf<Expr.Expr<State, Omit<Item, 'id' | 'active'>>>()

const omitNullable = pipe(
  $.maybeItem,
  Rec.omit(r => [r.active]),
)
expectTypeOf(omitNullable).toEqualTypeOf<Expr.Expr<State, Omit<Item, 'active'> | null>>()

// Rec.merge: data-first and data-last, overlapping keys (right wins), nullable
type ExpectedMerged = {
  readonly id: number
  readonly active: boolean
  readonly name: number
  readonly score: number
}
const mergeFirst = Rec.merge($.item, $.extra)
expectTypeOf(mergeFirst).toEqualTypeOf<Expr.Expr<State, ExpectedMerged>>()

const mergeLast = pipe($.item, Rec.merge($.extra))
expectTypeOf(mergeLast).toEqualTypeOf<Expr.Expr<State, ExpectedMerged>>()

const mergeNullableLeft = Rec.merge($.maybeItem, $.extra)
expectTypeOf(mergeNullableLeft).toEqualTypeOf<Expr.Expr<State, ExpectedMerged | null>>()

const mergeNullableRight = pipe($.item, Rec.merge($.maybeExtra))
expectTypeOf(mergeNullableRight).toEqualTypeOf<Expr.Expr<State, ExpectedMerged | null>>()

// Pipeline + Eq.is
const moved = pipe($.pos, Rec.with({ row: Num.add($.pos.row, 1) }))
expectTypeOf(Eq.is($.pos, moved)).toEqualTypeOf<Expr.Expr<State, boolean>>()

// Negative tests (each on its own line)

// @ts-expect-error missing field in Rec.make
Rec.make(Pos, { row: 1 })

Rec.make(Pos, {
  row: 1,
  col: 2,
  // @ts-expect-error extra field in Rec.make
  extra: 3,
})

Rec.make(Pos, {
  row: 1,
  // @ts-expect-error wrong field type in Rec.make
  col: 'wrong',
})

Rec.with($.pos, {
  // @ts-expect-error unknown field in Rec.with (data-first)
  nope: 1,
})

pipe(
  $.pos,
  Rec.with({
    // @ts-expect-error unknown field in Rec.with (data-last)
    nope: 1,
  }),
)

Rec.with($.pos, {
  // @ts-expect-error wrong field type in Rec.with (data-first)
  row: 'wrong',
})

pipe(
  $.pos,
  Rec.with({
    // @ts-expect-error wrong field type in Rec.with (data-last)
    row: 'wrong',
  }),
)

// @ts-expect-error unknown field in Rec.pick (data-first)
Rec.pick($.item, r => [r.nope])

pipe(
  $.item,
  // @ts-expect-error unknown field in Rec.pick (data-last)
  Rec.pick(r => [r.nope]),
)

// @ts-expect-error unknown field in Rec.omit (data-first)
Rec.omit($.item, r => [r.nope])

pipe(
  $.item,
  // @ts-expect-error unknown field in Rec.omit (data-last)
  Rec.omit(r => [r.nope]),
)
