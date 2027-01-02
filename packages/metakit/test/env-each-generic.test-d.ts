// A builder generic in its environment `E` gets back an `Expr<E, A>` (or an `Emitted<E, _>`)
// from a `Fn` call, an operation call past four arguments, `Kit.StrictExpr`, `Transition.emit`,
// `Graph.pruneStatic` and `Kit.EnvOfValues` (SS-T1, rule
// 39): each takes its inputs' environments through `EnvOfEach`, over the inputs, so `E` stays
// `E`, and a literal input adds nothing rather than erasing the others' environments.
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Expr, Num, Transition } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Graph from '../src/graph.js'
import * as Kit from '../src/kit.js'
import * as Operation from '../src/operation.js'
import type { CombinedEnv } from '../src/policyMake.js'

const other = Expr.in({ other: Schema.Number }, ({ other }) => other)
type Other = { readonly other: number }
const add = Fn.make({ a: Schema.Number, b: Schema.Number }, ({ a, b }) => Num.add(a, b))

export const call = <E>(x: Expr.Expr<E, number>): Expr.Expr<E, number> => add({ a: x, b: x })
export const callLit = <E>(x: Expr.Expr<E, number>): Expr.Expr<E, number> => add({ a: x, b: 1 })
export const bare = <E>(x: Expr.Expr<E, number>): Expr.Expr<E, number> =>
  add.bare({ a: x, b: Expr.lit(1) })

export const values = <E>(x: Expr.Expr<E, number>): Expr.Expr<E, number> => {
  const held: Expr.Expr<Kit.EnvOfValues<Expr.Expr<E, number> | 1>, number> = x
  return held
}

export const prune = <E>(x: Expr.Expr<E, number>, slice: Expr.PartialEnv<E>) =>
  Graph.pruneStatic({ x, one: Expr.lit(1) }, slice)

export const emitted = <E>(
  x: Expr.Expr<E, number>,
): Transition.Emitted<E, { readonly _tag: 'T'; readonly a: number; readonly b: 1 }> =>
  Transition.emit('T', { a: x, b: 1 }, { when: Expr.lit(true) })

export const emittedOver = <E>(
  x: Expr.Expr<E, number>,
): Transition.Emitted<E, { readonly _tag: 'T'; readonly a: number }> =>
  Transition.emit('T', { a: x }, { when: Num.gt(x, 0) })

// An input over another environment is still that environment's: the result needs both.
export const foreign = <E>(x: Expr.Expr<E, number>) => {
  // @ts-expect-error `b` needs `{ other }`, which `E` may not hold
  const called: Expr.Expr<E, number> = add({ a: x, b: other })
  // @ts-expect-error `b` needs `{ other }`
  const sent: Transition.Emitted<E, unknown> = Transition.emit('T', { a: x, b: other })
  // @ts-expect-error `when` needs `{ other }`
  const guarded: Transition.Emitted<E, unknown> = Transition.emit(
    'T',
    { a: x },
    { when: Num.gt(other, 0) },
  )
  return [called, sent, guarded] as const
}

// Over concrete environments a literal beside an expression keeps the expression's environment.
expectTypeOf(add({ a: other, b: 1 })).toEqualTypeOf<Expr.Expr<Other, number>>()
expectTypeOf(add({ a: 1, b: 2 })).toEqualTypeOf<Expr.Expr<unknown, number>>()
expectTypeOf<Kit.EnvOfValues<typeof other | 1>>().toEqualTypeOf<Other>()
expectTypeOf<
  CombinedEnv<{
    readonly a: Expr.Expr<Other, boolean>
    readonly b: Expr.Expr<{ readonly y: number }, boolean>
  }>
>().toEqualTypeOf<Other & { readonly y: number }>()
expectTypeOf<CombinedEnv<{}>>().toEqualTypeOf<unknown>()

const State = Schema.Struct({ n: Schema.Number })
Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, 1)],
  // @ts-expect-error `a` reads `other`, outside the transition's environment, even beside a literal
  emits: () => [Transition.emit('T', { a: other, b: 1 })],
})
Graph.pruneStatic(
  { x: other, one: Expr.lit(1) },
  {
    // @ts-expect-error `typo` is not in the bindings' environment, even beside a literal binding
    typo: 1,
  },
)

// Past four arguments an operation call, like `Kit.StrictExpr`, takes `EnvOfAll` of its arguments.
const sum5 = Operation.define({
  id: 'envEach.sum5',
  args: [Schema.Number, Schema.Number, Schema.Number, Schema.Number, Schema.Number],
  returns: Schema.Number,
})
// Exact, not only assignable: the old left-to-right fold left a nest of deferred conditionals.
export const five = <E1, E2>(x: Expr.Expr<E1, number>, y: Expr.Expr<E2, number>) => {
  expectTypeOf(sum5(x, x, x, 1, x)).toEqualTypeOf<Expr.Expr<E1, number>>()
  expectTypeOf(sum5(x, y, x, 1, y)).toEqualTypeOf<Expr.Expr<E1 & E2, number>>()
  expectTypeOf<
    Kit.StrictExpr<[Expr.Expr<E1, number>, 1, Expr.Expr<E2, number>, Expr.Expr<E1, number>], number>
  >().toEqualTypeOf<Expr.Expr<E1 & E2, number>>()
}
export const fiveForeign = <E>(x: Expr.Expr<E, number>) => {
  // @ts-expect-error the fifth argument needs `{ other }`
  const called: Expr.Expr<E, number> = sum5(x, x, x, 1, other)
  return called
}
expectTypeOf(sum5(other, 1, 2, 3, 4)).toEqualTypeOf<Expr.Expr<Other, number>>()
expectTypeOf(sum5(1, 2, 3, 4, 5)).toEqualTypeOf<Expr.Expr<unknown, number>>()
expectTypeOf<Kit.EnvOfAll<[]>>().toEqualTypeOf<unknown>()
expectTypeOf<Kit.EnvOfAll<[1, 'a']>>().toEqualTypeOf<unknown>()
// No inputs need nothing; an input over `never` may need anything.
expectTypeOf<Kit.EnvOfValues<never>>().toEqualTypeOf<unknown>()
expectTypeOf<Kit.EnvOfValues<Expr.Expr<never, number>>>().toEqualTypeOf<never>()
