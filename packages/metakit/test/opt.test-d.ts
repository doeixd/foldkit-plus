/**
 * Type inference and negative checks for `Opt` in both data-first and `pipe(...)`
 * data-last forms (W12 item 27(c), rows 115 and 122).
 */
import type { Passed, StoredAt } from '../src/path.js'
import { Schema, pipe } from 'effect'
import { expectTypeOf } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'

const State = Schema.Struct({
  nullableNum: Schema.NullOr(Schema.Int),
  optNum: Schema.Option(Schema.Int),
  optKeyText: Schema.optionalKey(Schema.String),
  optUndefBool: Schema.optional(Schema.Boolean),
  status: Schema.NullOr(Schema.Literals(['open', 'closed'])),
  fallbackNum: Schema.Int,
  threshold: Schema.NullOr(Schema.Int),
})
type State = typeof State.Type
const $ = Path.from(State)

const Other = Schema.Struct({
  bonus: Schema.Int,
})
type Other = typeof Other.Type
const other = Path.from(Other)

// isNone / isSome: data-first and data-last
expectTypeOf(Opt.isNone($.nullableNum)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(pipe($.nullableNum, Opt.isNone)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(Opt.isSome($.optNum)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(pipe($.optNum, Opt.isSome)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(Opt.isNone($.optKeyText)).toEqualTypeOf<Expr.Expr<State, boolean>>()
expectTypeOf(Opt.isSome($.optUndefBool)).toEqualTypeOf<Expr.Expr<State, boolean>>()

// getOrElse: data-first and data-last, literal and expression fallback, cross-env
expectTypeOf(Opt.getOrElse($.nullableNum, 0)).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(pipe($.nullableNum, Opt.getOrElse(0))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(Opt.getOrElse($.optNum, $.fallbackNum)).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(pipe($.optNum, Opt.getOrElse($.fallbackNum))).toEqualTypeOf<Expr.Expr<State, number>>()
expectTypeOf(Opt.getOrElse($.nullableNum, other.bonus)).toEqualTypeOf<
  Expr.Expr<State & Other, number>
>()
expectTypeOf(pipe($.nullableNum, Opt.getOrElse(other.bonus))).toEqualTypeOf<
  Expr.Expr<State & Other, number>
>()
expectTypeOf(Opt.getOrElse($.nullableNum, $.threshold)).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(pipe($.nullableNum, Opt.getOrElse($.threshold))).toEqualTypeOf<
  Expr.Expr<State, number | null>
>()
expectTypeOf(Opt.getOrElse($.status, 'open')).toEqualTypeOf<Expr.Expr<State, 'open' | 'closed'>>()
expectTypeOf(pipe($.status, Opt.getOrElse('open'))).toEqualTypeOf<
  Expr.Expr<State, 'open' | 'closed'>
>()

// map: callback receives non-null Expr in both data-first and data-last forms
const mappedFirst = Opt.map($.nullableNum, v => {
  expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number>>()
  return Num.add(v, 1)
})
expectTypeOf(mappedFirst).toEqualTypeOf<Expr.Expr<State, number | null>>()

const mappedLast = pipe(
  $.nullableNum,
  Opt.map(v => {
    expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number> & StoredAt<Passed>>()
    return Num.add(v, 1)
  }),
)
expectTypeOf(mappedLast).toEqualTypeOf<Expr.Expr<State, number | null>>()

const mappedOptText = pipe(
  $.optKeyText,
  Opt.map(s => {
    expectTypeOf(s).toEqualTypeOf<Expr.Expr<State, string> & StoredAt<Passed>>()
    return Str.len(s)
  }),
)
expectTypeOf(mappedOptText).toEqualTypeOf<Expr.Expr<State, number | null>>()

const mappedCrossEnv = pipe(
  $.optNum,
  Opt.map(v => Num.add(v, other.bonus)),
)
expectTypeOf(mappedCrossEnv).toEqualTypeOf<Expr.Expr<State & Other, number | null>>()

// match: data-first and data-last, callback receives non-null Expr
const matchedFirst = Opt.match($.nullableNum, {
  onNone: () => 0,
  onSome: v => {
    expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number>>()
    return Num.add(v, 10)
  },
})
expectTypeOf(matchedFirst).toEqualTypeOf<Expr.Expr<State, number>>()

const matchedLast = pipe(
  $.optNum,
  Opt.match({
    onNone: () => 'missing',
    onSome: v => {
      expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number> & StoredAt<Passed>>()
      return Eq.is(v, 0)
    },
  }),
)
expectTypeOf(matchedLast).toEqualTypeOf<Expr.Expr<State, string | boolean>>()

// filter: data-first and data-last, callback receives non-null Expr, nullable boolean predicate allowed
const filteredFirst = Opt.filter($.nullableNum, v => {
  expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number>>()
  return Ord.gt(v, 0)
})
expectTypeOf(filteredFirst).toEqualTypeOf<Expr.Expr<State, number | null>>()

const filteredLast = pipe(
  $.nullableNum,
  Opt.filter(v => {
    expectTypeOf(v).toEqualTypeOf<Expr.Expr<State, number>>()
    return Ord.gt(v, $.threshold)
  }),
)
expectTypeOf(filteredLast).toEqualTypeOf<Expr.Expr<State, number | null>>()

// Multi-step pipeline
const pipeline = pipe(
  $.optNum,
  Opt.map(v => Num.mul(v, 2)),
  Opt.filter(v => Bool.and(Ord.gt(v, 0), Ord.lt(v, 100))),
  Opt.getOrElse(0),
)
expectTypeOf(pipeline).toEqualTypeOf<Expr.Expr<State, number>>()

// Standalone data-last helpers infer outside pipe(...): each call gives what its input holds
const standaloneMap = Opt.map((v: Expr.Expr<State, number>) => Num.add(v, 1))
expectTypeOf(standaloneMap($.nullableNum)).toEqualTypeOf<Expr.Expr<State, number | null>>()

const standaloneMatch = Opt.match({
  onNone: () => 'missing',
  onSome: (v: Expr.Expr<State, number>) => Eq.is(v, 0),
})
expectTypeOf(standaloneMatch($.optNum)).toEqualTypeOf<Expr.Expr<State, string | boolean>>()

const standaloneFilter = Opt.filter((v: Expr.Expr<State, number>) => Ord.gt(v, 0))
expectTypeOf(standaloneFilter($.nullableNum)).toEqualTypeOf<Expr.Expr<State, number | null>>()

// Negative tests (each on its own line)

// @ts-expect-error fallback of the wrong type (data-first)
Opt.getOrElse($.nullableNum, 'wrong')

// @ts-expect-error fallback of the wrong type (data-last)
pipe($.nullableNum, Opt.getOrElse('wrong'))

// @ts-expect-error fallback outside literal union (data-first)
Opt.getOrElse($.status, 'unknown')

// @ts-expect-error fallback outside literal union (data-last)
pipe($.status, Opt.getOrElse('unknown'))

// @ts-expect-error non-boolean predicate (data-first)
Opt.filter($.nullableNum, v => Num.add(v, 1))

pipe(
  $.nullableNum,
  // @ts-expect-error non-boolean predicate (data-last)
  Opt.filter(v => Num.add(v, 1)),
)
