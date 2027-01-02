import { Expr } from '@doeixd/metakit'
import { Option } from 'effect'
import { expectTypeOf, it } from 'vitest'

class Point {
  x = 1
}

it('Expr.lit takes plain values and keeps their literal types', () => {
  expectTypeOf(Expr.lit({ a: [1, 'x', null], b: true })).toEqualTypeOf<
    Expr.Expr<unknown, { readonly a: readonly [1, 'x', null]; readonly b: true }>
  >()
  // @ts-expect-error a Date is not a value a reader holds
  Expr.lit(new Date(0))
  // @ts-expect-error a Map is not either
  Expr.lit(new Map())
  // @ts-expect-error nor a Set held inside an object
  Expr.lit({ ids: new Set([1]) })
  // @ts-expect-error nor an Option
  Expr.lit(Option.some(1))
  // @ts-expect-error nor a class instance
  Expr.lit(new Point())
  // @ts-expect-error nor a bigint
  Expr.lit(1n)
})
