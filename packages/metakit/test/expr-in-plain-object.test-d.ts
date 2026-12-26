/**
 * `Expr.in` refuses, at the returned value, a literal that holds an expression
 * (`{ a: row.n }`): a literal is a value, so it would throw when built. A record
 * of expressions is `Rec.make(Schema, { ... })`; a literal holding no expression
 * and an expression returned whole stay accepted.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Expr, Num, Rec } from '@doeixd/metakit'

const Row = Schema.Struct({ n: Schema.Number, s: Schema.String })
const Pair = Schema.Struct({ a: Schema.Number, b: Schema.String })
const Env = { row: Row }
type EnvType = { readonly row: typeof Row.Type }

// An expression, a path, a literal and a literal record or list without an expression are accepted.
expectTypeOf(Expr.in(Env, ({ row }) => Num.add(row.n, 1))).toEqualTypeOf<
  Expr.Expr<EnvType, number>
>()
expectTypeOf(Expr.in(Env, ({ row }) => row.s)).toEqualTypeOf<Expr.Expr<EnvType, string>>()
expectTypeOf(Expr.in(Env, () => 1)).toEqualTypeOf<Expr.Expr<EnvType, number>>()
expectTypeOf(Expr.in(Env, () => null)).toEqualTypeOf<Expr.Expr<EnvType, null>>()
expectTypeOf(Expr.in(Env, () => ({ a: 1, b: 'x' }))).toEqualTypeOf<
  Expr.Expr<EnvType, { a: number; b: string }>
>()
expectTypeOf(Expr.in(Env, () => [1, 2])).toEqualTypeOf<Expr.Expr<EnvType, Array<number>>>()

// A record of expressions is built with `Rec.make`.
expectTypeOf(Expr.in(Env, ({ row }) => Rec.make(Pair, { a: row.n, b: row.s }))).toEqualTypeOf<
  Expr.Expr<EnvType, typeof Pair.Type>
>()

// A literal holding an expression, at any depth, is refused where it is returned.
Expr.in(Env, ({ row }) =>
  // @ts-expect-error a literal cannot hold an expression: use Rec.make
  ({ a: row.n, b: row.s }),
)
Expr.in(Env, ({ row }) =>
  // @ts-expect-error a literal cannot hold an expression, however deep
  ({ outer: { inner: Num.add(row.n, 1) } }),
)
Expr.in(Env, ({ row }) =>
  // @ts-expect-error a list of expressions is not a literal either
  [row.n, row.n],
)
