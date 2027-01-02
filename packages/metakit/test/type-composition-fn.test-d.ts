/**
 * The type composition table for `Fn` (W12 item 69 phase 1, design §3): each
 * maker's output read back through `ParamsOf`, `ReturnOf` and `parts`, every
 * function assigned to the top for every instantiation, and each consumer
 * called with a function inline, with a negative neighbour whose error lands
 * on the argument that is wrong.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num, Transition } from '@doeixd/metakit'
import type * as Artifact from '@doeixd/metakit/artifact'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import { made, row } from './support/typeRows.js'

declare const flag: boolean

const Fee = { base: Schema.Int, fee: Schema.Int }
type Fee = typeof Fee

// Every function is the top, for every instantiation at once, and the artifact's view is the top itself.
export const fnIsTop = <P extends Fn.ParamSchemas, R>(f: Fn.Fn<P, R>): Fn.Top => f
expectTypeOf<Artifact.FnDefinition>().toEqualTypeOf<Fn.Top>()

// A neighbour is not a function: an operation and a transition are none, and an object no maker made is none either.
export const operationIsNoFn = <
  Id extends string,
  V extends number,
  A extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation.Operation<Id, V, A, R, N, C>,
  // @ts-expect-error an operation is not a function
): Fn.Top => op
// @ts-expect-error a transition is not a function
export const transitionIsNoFn = (t: Transition.Transition<{ readonly a: number }, {}>): Fn.Top => t
declare const lookalike: Omit<Fn.Top, typeof Fn.FnTypeId>
// @ts-expect-error an object no maker made carries no record, so it is no function
export const lookalikeIsNoFn: Fn.Top = lookalike

made(Fn.params, () => {
  const addFee = Fn.params(Fee)
    .returns(Schema.Int)
    .body(p => Num.add(p.base, p.fee))
  expectTypeOf<Fn.ParamsOf<typeof addFee>>().toEqualTypeOf<Fee>()
  expectTypeOf<Fn.ReturnOf<typeof addFee>>().toEqualTypeOf<number>()
  expectTypeOf(Fn.parts(addFee)).toEqualTypeOf<Fn.Fn<Fee, number>>()
  expectTypeOf(addFee).toExtend<Fn.Parts<typeof addFee>>()
})

made(Fn.make, () => {
  const double = Fn.make({ n: Schema.Int }, p => Num.mul(p.n, 2))
  expectTypeOf<Fn.ParamsOf<typeof double>>().toEqualTypeOf<{ n: typeof Schema.Int }>()
  expectTypeOf<Fn.ReturnOf<typeof double>>().toEqualTypeOf<number>()
  expectTypeOf<Fn.Parts<typeof double>>().toEqualTypeOf<typeof double>()
})

// Running a function takes its parameter values; a value of another type is an error on the arguments.
row(Fn.run, () => {
  Fn.run(
    Fn.params(Fee).body(p => Num.add(p.base, p.fee)),
    { base: 1, fee: 2 },
  )
  Fn.run(
    Fn.params(Fee).body(p => Num.add(p.base, p.fee)),
    // @ts-expect-error a fee is an integer, not text
    { base: 1, fee: 'two' },
  )
})

// The union row: what a function that may be either of two gives is either result.
row(Fn.run, () => {
  const either = flag
    ? Fn.make({ n: Schema.Int }, p => Num.mul(p.n, 2))
    : Fn.make({ n: Schema.Int }, () => 'none' as const)
  expectTypeOf<Fn.ReturnOf<typeof either>>().toEqualTypeOf<number | 'none'>()
  expectTypeOf<Fn.ParamsOf<typeof either>>().toEqualTypeOf<{ n: typeof Schema.Int }>()
})

// A function of the reader's own over any function: it takes the top, reads the parts by accessor, and reaches a typed reader through `parts`.
row(Fn.parts, () => {
  const runAll = <F extends Fn.Top>(
    f: F,
    args: ReadonlyArray<Fn.ParamValues<Fn.ParamsOf<F>>>,
  ): ReadonlyArray<Fn.ReturnOf<F>> => args.map(a => Fn.run(Fn.parts(f), a))
  const addFee = Fn.params(Fee).body(p => Num.add(p.base, p.fee))
  expectTypeOf(runAll(addFee, [{ base: 1, fee: 2 }])).toEqualTypeOf<ReadonlyArray<number>>()
  // @ts-expect-error a fee is an integer, not text
  runAll(addFee, [{ base: 1, fee: 'two' }])
})
