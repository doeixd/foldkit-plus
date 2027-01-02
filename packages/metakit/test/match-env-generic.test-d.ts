// A builder generic in its environment `E` returns what `Expr.match`, `matchOrElse`,
// `matchTags`, `matchTagsExhaustive`, `all`, `any`, `Rec.make`, `Rec.with` and `Arr.make` build
// over `E` as an `Expr<E, A>` (SS-T1, rule 39): their result's environment is the intersection of
// their inputs' environments, taken over the inputs, so a type parameter `E` stays `E`.
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Arr, Expr, Path, Rec } from '../src/index.js'
import type { PathAccessor } from '../src/path.js'

const Row = Schema.Struct({
  e: Schema.Literals(['open', 'Open', 'closed']),
  s: Schema.NullOr(Schema.String),
  n: Schema.Number,
  b: Schema.Boolean,
  shape: Schema.Union([
    Schema.TaggedStruct('Circle', { r: Schema.Number }),
    Schema.TaggedStruct('Square', { side: Schema.Number }),
  ]),
})
type Row = typeof Row.Type
const Pair = Schema.Struct({ x: Schema.Number, y: Schema.Number })
const Nums = Schema.Array(Schema.Number)
const other = Expr.in({ other: Schema.Number }, ({ other }) => other)

export const num = <E>(r: PathAccessor<E, Row>, a: Expr.Expr<E, number>): Expr.Expr<E, number> =>
  Expr.match(r.e, { open: a, Open: 1, closed: r.n })

export const txt = <E>(
  r: PathAccessor<E, Row>,
  label: string,
  a: Expr.Expr<E, string | null>,
): Expr.Expr<E, string | null> => Expr.matchOrElse(r.s, { [label]: a }, r.s)

export const tags = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, number> =>
  Expr.matchTagsExhaustive(r.shape, { Circle: c => c.r, Square: s => s.side })

export const tagsOrElse = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, number> =>
  Expr.matchTags(r.shape, { Circle: c => c.r }, r.n)

export const both = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, boolean> => Expr.all(r.b, true)

export const either = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, boolean> => Expr.any(r.b, r.b)

export const pair = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, typeof Pair.Type> =>
  Rec.with(Rec.make(Pair, { x: r.n, y: 1 }), { y: r.n })

export const list = <E>(r: PathAccessor<E, Row>): Expr.Expr<E, ReadonlyArray<number>> =>
  Arr.make(Nums, [r.n, 2])

// A case over another environment is still that environment's: the result needs both.
export const foreign = <E>(r: PathAccessor<E, Row>) => {
  // @ts-expect-error the `closed` case needs `{ other }`, which `E` may not hold
  const matched: Expr.Expr<E, number> = Expr.match(r.e, { open: 1, Open: 2, closed: other })
  // @ts-expect-error the fallback needs `{ other }`
  const orElse: Expr.Expr<E, number> = Expr.matchOrElse(r.e, { open: 1 }, other)
  // @ts-expect-error the second term needs `{ other }`
  const joined: Expr.Expr<E, boolean> = Expr.all(
    r.b,
    Expr.lit(true),
    Expr.in({ other: Schema.Boolean }, ({ other }) => other),
  )
  // @ts-expect-error `x` needs `{ other }`
  const made: Expr.Expr<E, typeof Pair.Type> = Rec.make(Pair, { x: other, y: r.n })
  return [matched, orElse, joined, made] as const
}

// Over concrete environments the result is still their intersection.
const row = Path.forSchema(Row)
type RowEnv = typeof Row.Type
expectTypeOf(Expr.match(row.e, { open: 1, Open: 2, closed: other })).toEqualTypeOf<
  Expr.Expr<RowEnv & { readonly other: number }, number>
>()
expectTypeOf(Expr.matchOrElse(row.e, { open: row.n }, 0)).toEqualTypeOf<Expr.Expr<RowEnv, number>>()
expectTypeOf(Expr.all()).toEqualTypeOf<Expr.Expr<unknown, boolean>>()
expectTypeOf(Expr.all(true, false)).toEqualTypeOf<Expr.Expr<unknown, boolean>>()
expectTypeOf(Arr.make(Nums, [1, 2])).toEqualTypeOf<Expr.Expr<unknown, ReadonlyArray<number>>>()
