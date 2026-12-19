import { Expr } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'

// `returns` is NoInfer, so generic code that builds a Fn from an open `P` must still carry `P` through.
const constant = <P extends Fn.ParamSchemas>(params: P): Fn.Fn<P, number> =>
  Fn.make(params, () => Expr.lit(1)).returns(Schema.Int)

const inferred = constant({ a: Schema.Int, b: Schema.String })
expectTypeOf(inferred).toEqualTypeOf<
  Fn.Fn<{ a: typeof Schema.Int; b: typeof Schema.String }, number>
>()
expectTypeOf(Fn.run(inferred, { a: 1, b: 'x' })).toEqualTypeOf<number>()
expectTypeOf(Fn.run<{ a: typeof Schema.Int; b: typeof Schema.String }, number>)
  .parameter(1)
  .toEqualTypeOf<{ readonly a: number; readonly b: string }>()
// @ts-expect-error the open P is the caller's: a missing parameter is refused
Fn.run(inferred, { a: 1 })
