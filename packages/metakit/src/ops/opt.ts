/**
 * Operations over a value that may be absent (`null` in a term, covering
 * `Schema.Option`, `OptionFrom…`, `Schema.NullOr`, `Schema.optionalKey` and
 * `Schema.optional`). Built on `null.isNull`, `null.coalesce`, `bool.not` and
 * `Node.If` with no new core operator.
 */
import { Function } from 'effect'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import * as Bool from './bool.js'
import {
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type ValueOfInput,
} from './core.js'
import { coalesce, isNull } from './null.js'

export { coalesceOp, isNullOp } from './null.js'

const nullLit: Node.Node = Node.Lit({ value: null })

/** True when `value` is absent (`null`). Never null itself; a refusal propagates. */
export const isNone = <I extends ExprInput<never, unknown>>(
  value: I,
): Expr<EnvOfInput<I>, boolean> => isNull(value)

/** True when `value` is present (not `null`). Never null itself; a refusal propagates. */
export const isSome = <I extends ExprInput<never, unknown>>(
  value: I,
): Expr<EnvOfInput<I>, boolean> => Bool.not(isNull(value))

/** `value`, or `fallback` when `value` is absent (`null.coalesce`). */
export const getOrElse: {
  <Env, A, B extends ExprInput<never, NoInfer<NonNullable<A>> | null>>(
    fallback: B,
  ): (value: Expr<Env, A>) => Expr<Env & EnvOfInput<B>, NonNullable<A> | ValueOfInput<B>>
  <
    I extends ExprInput<never, unknown>,
    B extends ExprInput<never, NoInfer<NonNullable<ValueOfInput<I>>> | null>,
  >(
    value: I,
    fallback: B,
  ): Expr<EnvOfInput<I> & EnvOfInput<B>, NonNullable<ValueOfInput<I>> | ValueOfInput<B>>
} = Function.dual(
  2,
  <
    I extends ExprInput<never, unknown>,
    B extends ExprInput<never, NoInfer<NonNullable<ValueOfInput<I>>> | null>,
  >(
    value: I,
    fallback: B,
  ): Expr<EnvOfInput<I> & EnvOfInput<B>, NonNullable<ValueOfInput<I>> | ValueOfInput<B>> =>
    coalesce(value, fallback as ExprInput<never, NoInfer<Exclude<ValueOfInput<I>, null>> | null>) as Expr<
      EnvOfInput<I> & EnvOfInput<B>,
      NonNullable<ValueOfInput<I>> | ValueOfInput<B>
    >,
)

/** Apply `f` to `value` when present; otherwise `null`. `f` receives a non-null `Expr`. */
export const map: {
  <Env, A extends {}, R extends ExprInput<never, unknown>>(
    f: (value: Expr<Env, A>) => R,
  ): (value: Expr<Env, A | null>) => Expr<Env & EnvOfInput<R>, ValueOfInput<R> | null>
  <I extends ExprInput<never, unknown>, R extends ExprInput<never, unknown>>(
    value: I,
    f: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => R,
  ): Expr<EnvOfInput<I> & EnvOfInput<R>, ValueOfInput<R> | null>
} = Function.dual(
  2,
  <I extends ExprInput<never, unknown>, R extends ExprInput<never, unknown>>(
    value: I,
    f: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => R,
  ): Expr<EnvOfInput<I> & EnvOfInput<R>, ValueOfInput<R> | null> => {
    const present = wrap<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>(toNode(value))
    return wrap(
      Node.If({
        cond: isSome(present).node,
        then: toNode(f(present)),
        otherwise: nullLit,
      }),
    )
  },
)

/** Branch on presence: `onSome` receives the non-null `Expr`, `onNone` runs when absent. */
export const match: {
  <
    Env,
    A extends {},
    N extends ExprInput<never, unknown>,
    S extends ExprInput<never, unknown>,
  >(branches: {
    readonly onNone: () => N
    readonly onSome: (value: Expr<Env, A>) => S
  }): (
    value: Expr<Env, A | null>,
  ) => Expr<Env & EnvOfInput<N> & EnvOfInput<S>, ValueOfInput<N> | ValueOfInput<S>>
  <
    I extends ExprInput<never, unknown>,
    N extends ExprInput<never, unknown>,
    S extends ExprInput<never, unknown>,
  >(
    value: I,
    branches: {
      readonly onNone: () => N
      readonly onSome: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => S
    },
  ): Expr<EnvOfInput<I> & EnvOfInput<N> & EnvOfInput<S>, ValueOfInput<N> | ValueOfInput<S>>
} = Function.dual(
  2,
  <
    I extends ExprInput<never, unknown>,
    N extends ExprInput<never, unknown>,
    S extends ExprInput<never, unknown>,
  >(
    value: I,
    branches: {
      readonly onNone: () => N
      readonly onSome: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => S
    },
  ): Expr<EnvOfInput<I> & EnvOfInput<N> & EnvOfInput<S>, ValueOfInput<N> | ValueOfInput<S>> => {
    const present = wrap<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>(toNode(value))
    return wrap(
      Node.If({
        cond: isSome(present).node,
        then: toNode(branches.onSome(present)),
        otherwise: toNode(branches.onNone()),
      }),
    )
  },
)

/** Keep `value` when present and `predicate` holds (true); otherwise `null`. */
export const filter: {
  <Env, A extends {}, P extends ExprInput<never, boolean | null>>(
    predicate: (value: Expr<Env, A>) => P,
  ): (value: Expr<Env, A | null>) => Expr<Env & EnvOfInput<P>, A | null>
  <I extends ExprInput<never, unknown>, P extends ExprInput<never, boolean | null>>(
    value: I,
    predicate: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => P,
  ): Expr<EnvOfInput<I> & EnvOfInput<P>, NonNullable<ValueOfInput<I>> | null>
} = Function.dual(
  2,
  <I extends ExprInput<never, unknown>, P extends ExprInput<never, boolean | null>>(
    value: I,
    predicate: (value: Expr<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>) => P,
  ): Expr<EnvOfInput<I> & EnvOfInput<P>, NonNullable<ValueOfInput<I>> | null> => {
    const valueNode = toNode(value)
    const present = wrap<EnvOfInput<I>, NonNullable<ValueOfInput<I>>>(valueNode)
    return wrap(
      Node.If({
        cond: isSome(present).node,
        then: Node.If({
          cond: toNode(predicate(present)),
          then: valueNode,
          otherwise: nullLit,
        }),
        otherwise: nullLit,
      }),
    )
  },
)
