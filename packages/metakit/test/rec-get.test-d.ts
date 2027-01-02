/**
 * Type inference and negative checks for `Rec.get` in both data-first and
 * `pipe(...)` data-last forms (W12 item 25(b)).
 */
import { Schema, pipe } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Expr, Path, Rec } from '@doeixd/metakit'

const Pos = Schema.Struct({
  row: Schema.Int,
  col: Schema.Int,
})

const Outer = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
})

const WithOptionals = Schema.Struct({
  id: Schema.Int,
  note: Schema.Option(Schema.String),
  label: Schema.optionalKey(Schema.String),
})

const State = Schema.Struct({
  pos: Pos,
  maybePos: Schema.NullOr(Pos),
  outer: Outer,
  opt: WithOptionals,
  positions: Schema.Array(Pos),
  index: Schema.Int,
})
type State = typeof State.Type
const $ = Path.from(State)

// Data-first and data-last on a plain struct
const rowFirst = Rec.get($.pos, r => r.row)
expectTypeOf(rowFirst).toEqualTypeOf<Expr.Expr<State, number>>()

const colLast = pipe(
  $.pos,
  Rec.get(r => r.col),
)
expectTypeOf(colLast).toEqualTypeOf<Expr.Expr<State, number>>()

// Nullable struct propagates null
const maybeRowFirst = Rec.get($.maybePos, r => r.row)
expectTypeOf(maybeRowFirst).toEqualTypeOf<Expr.Expr<State, number | null>>()

const maybeColLast = pipe(
  $.maybePos,
  Rec.get(r => r.col),
)
expectTypeOf(maybeColLast).toEqualTypeOf<Expr.Expr<State, number | null>>()

// Option and optionalKey fields read as T | null
const noteExpr = Rec.get($.opt, r => r.note)
expectTypeOf(noteExpr).toEqualTypeOf<Expr.Expr<State, string | null>>()

const labelExpr = pipe(
  $.opt,
  Rec.get(r => r.label),
)
expectTypeOf(labelExpr).toEqualTypeOf<Expr.Expr<State, string | null>>()

// Chained nested struct reads
const nestedCol = pipe(
  $.outer,
  Rec.get(o => o.pos),
  Rec.get(p => p.col),
)
expectTypeOf(nestedCol).toEqualTypeOf<Expr.Expr<State, number>>()

const nestedMaybeRow = pipe(
  $.outer,
  Rec.get(o => o.maybePos),
  Rec.get(p => p.row),
)
expectTypeOf(nestedMaybeRow).toEqualTypeOf<Expr.Expr<State, number | null>>()

// Rec.get over Rec.make and Arr.at
const fromMake = pipe(
  Rec.make(Pos, { row: $.index, col: 0 }),
  Rec.get(p => p.row),
)
expectTypeOf(fromMake).toEqualTypeOf<Expr.Expr<State, number>>()

const fromArrAt = pipe(
  Arr.at($.positions, $.index),
  Rec.get(p => p.col),
)
expectTypeOf(fromArrAt).toEqualTypeOf<Expr.Expr<State, number | null>>()

// Negative cases: nonexistent fields must fail to compile
// @ts-expect-error nonexistent field in Rec.get (data-first)
Rec.get($.pos, r => r.nope)

pipe(
  $.pos,
  // @ts-expect-error nonexistent field in Rec.get (data-last)
  Rec.get(r => r.nope),
)

pipe(
  $.outer,
  Rec.get(o => o.pos),
  // @ts-expect-error nonexistent field on nested Rec.get result
  Rec.get(p => p.nope),
)

// @ts-expect-error non-object Expr passed to Rec.get
Rec.get($.index, r => r)
