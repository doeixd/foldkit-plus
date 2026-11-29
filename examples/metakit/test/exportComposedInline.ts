/**
 * T18 (#671): an inline `Fn.make(...)` as `definition` does not infer its
 * parameters, with or without a claim; a `const` Fn does (`exportComposedA.ts`).
 * The directives pin today's refusal: when the signature is fixed they turn
 * unused and this file becomes the positive test.
 */
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'

const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const inlineNoClaim = Operation.derived({
  id: 'composed.inlineNoClaim',
  version: 1,
  // @ts-expect-error T18: the inline Fn is checked against Fn<ParamSchemas, R>
  definition: Fn.make({ a: Count, b: Count }, ({ a, b }) => Num.add(a, b)).returns(Count),
  // @ts-expect-error T18: p.a and p.b are then possibly undefined
  args: p => [p.a, p.b],
})
