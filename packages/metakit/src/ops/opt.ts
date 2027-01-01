/**
 * Operations over a value that may be absent (`null` in a term, covering
 * `Schema.Option`, `OptionFrom…`, `Schema.NullOr`, `Schema.optionalKey` and
 * `Schema.optional`). Built on `null.isNull`, `null.coalesce` (`ops/optOps.ts`), `bool.not`
 * and `Node.If` with no new core operator.
 */
import { Function } from 'effect'
import * as Node from '../node.js'
import type {
  Expr,
  Operand,
  PlaceHolds,
  StoredAt,
  StoredEither,
  StoredOrNone,
  StoredPresent,
  Passed,
  Through,
} from '../path.js'
import { armsBeside } from './writtenBeside.js'
import * as Bool from './bool.js'
import {
  nodeOf,
  call,
  toNode,
  wrapOver,
  type AnyInput,
  type ExprInput,
  type NoInferEach,
} from './core.js'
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
  ): <SA = unknown>(
    value: Expr<Env, A> & StoredAt<SA>,
  ) => Expr<Env & E2, NonNullable<A> | B> &
    (null extends B
      ? StoredOrNone<SA>
      : StoredEither<StoredPresent<SA>, NonNullable<A>, unknown, B>)
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null, SA = unknown, SB = unknown>(
    value: Expr<E1, A> & StoredAt<SA>,
    fallback: Expr<E2, B> & StoredAt<SB>,
  ): Expr<E1 & E2, NonNullable<A> | B> & StoredEither<StoredPresent<SA>, NonNullable<A>, SB, B>
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null, SA = unknown>(
    value: Expr<E1, A> & StoredAt<SA>,
    fallback: ExprInput<E2, B>,
  ): Expr<E1 & E2, NonNullable<A> | B> &
    (null extends B
      ? StoredOrNone<SA>
      : StoredEither<StoredPresent<SA>, NonNullable<A>, unknown, B>)
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null>(
    value: ExprInput<E1, A>,
    fallback: ExprInput<E2, B>,
  ): Expr<E1 & E2, NonNullable<A> | B>
} = /* @__PURE__ */ Function.dual(
  2,
  <E1, E2, A, B extends NoInferEach<NonNullable<A>> | null>(
    value: ExprInput<E1, A>,
    fallback: ExprInput<E2, B>,
  ): Expr<E1 & E2, NonNullable<A> | B> =>
    wrapOver(Node.Call({ op: coalesceOp, args: armsBeside([value, fallback], 'Opt.getOrElse') }), [
      value,
      fallback,
    ]),
)

/** Apply `f` to `value` when present; otherwise `null`. `f` receives a non-null `Expr`. */
export const map: {
  <Env, A extends {}, ER, B, SB = unknown>(
    f: (value: Expr<Env, A> & StoredAt<Passed>) => Operand<ER, B, SB>,
  ): <SA = unknown>(
    value: Expr<Env, A | null> & StoredAt<SA>,
  ) => Expr<Env & ER, B | null> & StoredOrNone<Through<NoInfer<SB>, SA>>
  <E, A, ER, B, SA = unknown, SB = unknown>(
    value: Operand<E, A, SA>,
    f: (value: Expr<E, NonNullable<A>> & PlaceHolds<SA>) => Operand<ER, B, SB>,
  ): Expr<E & ER, B | null> & StoredOrNone<SB>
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
        cond: nodeOf(isSome(present)),
        then: toNode(body),
        otherwise: nullLit,
      }),
      [present, body],
    )
  },
)

/** Branch on presence: `onSome` receives the non-null `Expr`, `onNone` runs when absent. */
export const match: {
  <Env, A extends {}, EN, N, ES, S, SN = unknown, SS = unknown>(branches: {
    readonly onNone: () => Operand<EN, N, SN>
    readonly onSome: (value: Expr<Env, A> & StoredAt<Passed>) => Operand<ES, S, SS>
  }): <SA = unknown>(
    value: Expr<Env, A | null> & StoredAt<SA>,
  ) => Expr<Env & EN & ES, N | S> &
    ([N] extends [null]
      ? StoredOrNone<Through<NoInfer<SS>, SA>>
      : StoredEither<NoInfer<SN>, N, Through<NoInfer<SS>, SA>, S>)
  <E, A, EN, N, ES, S, SN = unknown, SS = unknown, SA = unknown>(
    value: Operand<E, A, SA>,
    branches: {
      readonly onNone: () => Operand<EN, N, SN>
      readonly onSome: (value: Expr<E, NonNullable<A>> & PlaceHolds<SA>) => Operand<ES, S, SS>
    },
  ): Expr<E & EN & ES, N | S> & ([N] extends [null] ? StoredOrNone<SS> : StoredEither<SN, N, SS, S>)
} = /* @__PURE__ */ Function.dual(
  2,
  <E, A, EN, N, ES, S, SN = unknown, SS = unknown>(
    value: ExprInput<E, A>,
    branches: {
      readonly onNone: () => Operand<EN, N, SN>
      readonly onSome: (value: Expr<E, NonNullable<A>>) => Operand<ES, S, SS>
    },
  ): Expr<E & EN & ES, N | S> & StoredEither<SN, N, SS, S> => {
    const present = wrapOver<E, NonNullable<A>>(toNode(value), [value])
    const onSome = branches.onSome(present)
    const onNone = branches.onNone()
    const [then, otherwise] = armsBeside([onSome, onNone], 'Opt.match')
    return wrapOver(
      Node.If({ cond: nodeOf(isSome(present)), then: then!, otherwise: otherwise! }),
      [present, onSome, onNone],
    )
  },
)

/** Keep `value` when present and `predicate` holds (true); otherwise `null`. */
export const filter: {
  <Env, A extends {}, EP>(
    predicate: (value: Expr<Env, A>) => ExprInput<EP, boolean | null>,
  ): <SA = unknown>(
    value: Expr<Env, A | null> & StoredAt<SA>,
  ) => Expr<Env & EP, A | null> & StoredOrNone<SA>
  <E, A, EP, SA = unknown>(
    value: Operand<E, A, SA>,
    predicate: (value: Expr<E, NonNullable<A>>) => ExprInput<EP, boolean | null>,
  ): Expr<E & EP, NonNullable<A> | null> & StoredOrNone<SA>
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
        cond: nodeOf(isSome(present)),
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
