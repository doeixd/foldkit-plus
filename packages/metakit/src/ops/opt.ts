/**
 * Operations over a value that may be absent (`null` in a term, covering
 * `Schema.Option`, `OptionFrom…`, `Schema.NullOr`, `Schema.optionalKey` and
 * `Schema.optional`). Built on `null.isNull`, `null.coalesce` (`ops/optOps.ts`), `bool.not`
 * and `Node.If` with no new core operator.
 */
import { Function } from 'effect'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import * as Bool from './bool.js'
import { call, toNode, wrapOver, type AnyInput, type ExprInput, type NoInferEach } from './core.js'
import { coalesceOp, isNullOp } from './optOps.js'

export { coalesceOp, isNullOp } from './optOps.js'

const nullLit: Node.Node = Node.Lit({ value: null })

/** True when `value` is absent (`null`, which an absent key also reads as). Never null itself; a refusal propagates. */
export const isNone = <E>(value: AnyInput<E>): Expr<E, boolean> => call(isNullOp, [value])

/** True when `value` is present (not `null`). Never null itself; a refusal propagates. */
export const isSome = <E>(value: AnyInput<E>): Expr<E, boolean> => Bool.not(isNone(value))

/** `value`, or `fallback` when `value` is absent (`null.coalesce`). */
export const getOrElse: {
  <Env, A, E2, B extends NoInferEach<NonNullable<A>> | null>(
    fallback: ExprInput<E2, B>,
  ): (value: Expr<Env, A>) => Expr<Env & E2, NonNullable<A> | B>
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null>(
    value: ExprInput<E1, A>,
    fallback: ExprInput<E2, B>,
  ): Expr<E1 & E2, NonNullable<A> | B>
} = /* @__PURE__ */ Function.dual(
  2,
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null>(
    value: ExprInput<E1, A>,
    fallback: ExprInput<E2, B>,
  ): Expr<E1 & E2, NonNullable<A> | B> => call(coalesceOp, [value, fallback]),
)

/** Apply `f` to `value` when present; otherwise `null`. `f` receives a non-null `Expr`. */
export const map: {
  <Env, A extends {}, ER, B>(
    f: (value: Expr<Env, A>) => ExprInput<ER, B>,
  ): (value: Expr<Env, A | null>) => Expr<Env & ER, B | null>
  <E, A, ER, B>(
    value: ExprInput<E, A>,
    f: (value: Expr<E, NonNullable<A>>) => ExprInput<ER, B>,
  ): Expr<E & ER, B | null>
} = /* @__PURE__ */ Function.dual(
  2,
  <E, A, ER, B>(
    value: ExprInput<E, A>,
    f: (value: Expr<E, NonNullable<A>>) => ExprInput<ER, B>,
  ): Expr<E & ER, B | null> => {
    const present = wrapOver<E, NonNullable<A>>(toNode(value), [value])
    const body = f(present)
    return wrapOver(
      Node.If({
        cond: isSome(present).node,
        then: toNode(body),
        otherwise: nullLit,
      }),
      [present, body],
    )
  },
)

/** Branch on presence: `onSome` receives the non-null `Expr`, `onNone` runs when absent. */
export const match: {
  <Env, A extends {}, EN, N, ES, S>(branches: {
    readonly onNone: () => ExprInput<EN, N>
    readonly onSome: (value: Expr<Env, A>) => ExprInput<ES, S>
  }): (value: Expr<Env, A | null>) => Expr<Env & EN & ES, N | S>
  <E, A, EN, N, ES, S>(
    value: ExprInput<E, A>,
    branches: {
      readonly onNone: () => ExprInput<EN, N>
      readonly onSome: (value: Expr<E, NonNullable<A>>) => ExprInput<ES, S>
    },
  ): Expr<E & EN & ES, N | S>
} = /* @__PURE__ */ Function.dual(
  2,
  <E, A, EN, N, ES, S>(
    value: ExprInput<E, A>,
    branches: {
      readonly onNone: () => ExprInput<EN, N>
      readonly onSome: (value: Expr<E, NonNullable<A>>) => ExprInput<ES, S>
    },
  ): Expr<E & EN & ES, N | S> => {
    const present = wrapOver<E, NonNullable<A>>(toNode(value), [value])
    const onSome = branches.onSome(present)
    const onNone = branches.onNone()
    return wrapOver(
      Node.If({
        cond: isSome(present).node,
        then: toNode(onSome),
        otherwise: toNode(onNone),
      }),
      [present, onSome, onNone],
    )
  },
)

/** Keep `value` when present and `predicate` holds (true); otherwise `null`. */
export const filter: {
  <Env, A extends {}, EP>(
    predicate: (value: Expr<Env, A>) => ExprInput<EP, boolean | null>,
  ): (value: Expr<Env, A | null>) => Expr<Env & EP, A | null>
  <E, A, EP>(
    value: ExprInput<E, A>,
    predicate: (value: Expr<E, NonNullable<A>>) => ExprInput<EP, boolean | null>,
  ): Expr<E & EP, NonNullable<A> | null>
} = /* @__PURE__ */ Function.dual(
  2,
  <E, A, EP>(
    value: ExprInput<E, A>,
    predicate: (value: Expr<E, NonNullable<A>>) => ExprInput<EP, boolean | null>,
  ): Expr<E & EP, NonNullable<A> | null> => {
    const valueNode = toNode(value)
    const present = wrapOver<E, NonNullable<A>>(valueNode, [value])
    const test = predicate(present)
    return wrapOver(
      Node.If({
        cond: isSome(present).node,
        then: Node.If({
          cond: toNode(test),
          then: valueNode,
          otherwise: nullLit,
        }),
        otherwise: nullLit,
      }),
      [present, test],
    )
  },
)
