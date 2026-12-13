/**
 * What a declared operation's call takes and gives (`@doeixd/metakit/operation`): its arguments
 * typed by what a path over each Schema reads, each argument's environment and value inferred
 * apart. `Operation.define` is `operationDefine.ts`; `syntaxDual.ts` shares these types.
 */
import type { Schema } from 'effect'
import type { ExprInput, NullIn, NullOf } from './ops/core.js'
import type { Expr, Read } from './path.js'

/** Intersects the environments of each argument left to right; literals add none. */
export type EnvOfAll<Args extends ReadonlyArray<unknown>, Acc = unknown> = Args extends readonly [
  infer Head,
  ...infer Tail,
]
  ? EnvOfAll<Tail, Head extends Expr<infer E, unknown> ? (unknown extends Acc ? E : Acc & E) : Acc>
  : Acc

/** `null` when any argument in `Args` may be `null`, else `never`. */
export type NullOfAll<Args extends ReadonlyArray<unknown>> = Args extends readonly [
  infer Head,
  ...infer Tail,
]
  ? NullOf<Head> | NullOfAll<Tail>
  : never

/** The value an argument of Schema `S` takes: what a path over `S` reads, or null. */
export type ArgValue<S extends Schema.Top> = Read<Schema.Schema.Type<S>> | null

/**
 * What a call gives over environment `E`: what a path over the result Schema reads, with
 * `Nulls` (each argument's `V & null`) where the null rule is strict, and null where it is the operation's own.
 */
export type CallResult<E, R extends Schema.Top, N extends 'strict' | 'own', Nulls> = Expr<
  E,
  N extends 'strict' ? Read<Schema.Schema.Type<R>> | Nulls : Read<Schema.Schema.Type<R>> | null
>

/** Past four arguments: per argument, an expression or value its Schema reads as, or null. */
type Inputs<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? ExprInput<never, ArgValue<Args[K]>>
    : never
}

/**
 * The call of an operation over `Args`. Up to four arguments each argument's environment and
 * value are inferred apart (`ExprInput<E, V>`), so a path of a factory's type parameter is read at
 * its constraint and a wrong argument is reported as that argument; one signature per arity, since
 * TypeScript infers two type parameters per position from no single rest form.
 */
export type Call<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
> = Args extends readonly [infer A0 extends Schema.Top]
  ? <E0, V0 extends ArgValue<A0>>(a0: ExprInput<E0, V0>) => CallResult<E0, R, N, NullIn<V0>>
  : Args extends readonly [infer A0 extends Schema.Top, infer A1 extends Schema.Top]
    ? <E0, E1, V0 extends ArgValue<A0>, V1 extends ArgValue<A1>>(
        a0: ExprInput<E0, V0>,
        a1: ExprInput<E1, V1>,
      ) => CallResult<E0 & E1, R, N, NullIn<V0> | NullIn<V1>>
    : Args extends readonly [
          infer A0 extends Schema.Top,
          infer A1 extends Schema.Top,
          infer A2 extends Schema.Top,
        ]
      ? <E0, E1, E2, V0 extends ArgValue<A0>, V1 extends ArgValue<A1>, V2 extends ArgValue<A2>>(
          a0: ExprInput<E0, V0>,
          a1: ExprInput<E1, V1>,
          a2: ExprInput<E2, V2>,
        ) => CallResult<E0 & E1 & E2, R, N, NullIn<V0> | NullIn<V1> | NullIn<V2>>
      : Args extends readonly [
            infer A0 extends Schema.Top,
            infer A1 extends Schema.Top,
            infer A2 extends Schema.Top,
            infer A3 extends Schema.Top,
          ]
        ? <
            E0,
            E1,
            E2,
            E3,
            V0 extends ArgValue<A0>,
            V1 extends ArgValue<A1>,
            V2 extends ArgValue<A2>,
            V3 extends ArgValue<A3>,
          >(
            a0: ExprInput<E0, V0>,
            a1: ExprInput<E1, V1>,
            a2: ExprInput<E2, V2>,
            a3: ExprInput<E3, V3>,
          ) => CallResult<
            E0 & E1 & E2 & E3,
            R,
            N,
            NullIn<V0> | NullIn<V1> | NullIn<V2> | NullIn<V3>
          >
        : <const A extends Inputs<Args>>(...args: A) => CallResult<EnvOfAll<A>, R, N, NullOfAll<A>>
