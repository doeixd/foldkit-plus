import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Expr, Path } from '../src/index.js'

const Env = Schema.Struct({
  flag: Schema.Boolean,
  maybe: Schema.NullOr(Schema.Boolean),
  count: Schema.Int,
  text: Schema.String,
})
const $ = Path.from(Env)

// A boolean operand, with or without null, is accepted on either side.
const certain = Expr.andThen($.flag, $.maybe, Expr.NullAs.Null())
expectTypeOf(certain).toEqualTypeOf<Expr.Expr<typeof Env.Type, boolean | null>>()

// The policy decides whether the left operand's null reaches the result.
expectTypeOf(Expr.andThen($.maybe, $.flag, Expr.NullAs.Null())).toEqualTypeOf<
  Expr.Expr<typeof Env.Type, boolean | null>
>()
expectTypeOf(Expr.andThen($.maybe, $.flag, Expr.NullAs.False())).toEqualTypeOf<
  Expr.Expr<typeof Env.Type, boolean>
>()
expectTypeOf(Expr.orElse($.maybe, $.flag, Expr.NullAs.True())).toEqualTypeOf<
  Expr.Expr<typeof Env.Type, boolean>
>()
expectTypeOf(Expr.orElse($.maybe, $.flag, Expr.NullAs.Null())).toEqualTypeOf<
  Expr.Expr<typeof Env.Type, boolean | null>
>()

// @ts-expect-error a number is not a boolean operand on the left
Expr.andThen($.count, $.flag, Expr.NullAs.Null())
// @ts-expect-error a number is not a boolean operand on the right
Expr.andThen($.flag, $.count, Expr.NullAs.Null())
// @ts-expect-error text is not a boolean operand on the left
Expr.orElse($.text, $.flag, Expr.NullAs.Null())
// @ts-expect-error text is not a boolean operand on the right
Expr.orElse($.flag, $.text, Expr.NullAs.Null())

// @ts-expect-error the null policy is a value of `NullAs`, not a string
Expr.andThen($.flag, $.flag, 'False')
// @ts-expect-error the null policy is required
Expr.orElse($.flag, $.flag)
