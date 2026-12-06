/**
 * Set operations over scalar sets (held as arrays of finite numbers or
 * NUL-free strings): `union`, `intersect`, `difference` (core primitives) plus
 * derived helpers (`subset`, `disjoint`, `has`, `include`, `exclude`, `count`,
 * `isEmpty`, `nonEmpty`, `superset`, `equal`, `properSubset`, `overlaps`,
 * `symDiff`).
 *
 * Set-producing operations (`union`, `intersect`, `difference`, `symDiff`)
 * canonicalize to ascending unique order (matching `arr.include`/`arr.exclude`),
 * normalize `-0` to `0` and lone surrogates to `U+FFFD`, refuse NUL bytes
 * (`unportable`), non-finite numbers (`non-finite`), and mixed scalar kinds
 * (`ill-typed`), and are null-strict.
 */
import { Schema } from 'effect'
import * as Node from '../node.js'
import { canonicalSetFrom, canonicalizeSet, refusedForSet, registerSetReader } from '../nodeText.js'
import type { Expr } from '../path.js'
import { SET_ANNOTATION_KEY } from '../pathSchema.js'
import { setDeclaration } from '../setHeld.js'
import * as Arr from './arr.js'
import { setScalar } from './arrOps.js'
import * as Bool from './bool.js'
import { call, type EnvOfInput, type ExprInput, type NullOf } from './core.js'

/**
 * Declare a set Schema over `element`, backed by Effect's `Schema.ReadonlySet`.
 * Readers read a declared set as a canonical ascending list of its elements, and
 * writes rebuild the `Set` with duplicates collapsed.
 */
export const of = <E extends Schema.Top>(element: E): Schema.$ReadonlySet<E> => {
  registerSetReader(canonicalSetFrom)
  const list = Schema.Array(element)
  return Schema.ReadonlySet(element).annotate({
    [SET_ANNOTATION_KEY]: setDeclaration(element.ast, list.ast),
  })
}

/** A scalar element a set may hold. */
export type SetElement = number | string

/** A set expression: an array of numbers or strings, possibly null. */
export type NullableSet<E extends SetElement = SetElement> = ExprInput<
  never,
  ReadonlyArray<E> | null
>

/** Element type of a set expression. */
export type SetElementOf<S> =
  S extends ExprInput<never, ReadonlyArray<infer E> | null>
    ? Extract<E, SetElement>
    : S extends ReadonlyArray<infer E>
      ? Extract<E, SetElement>
      : SetElement

/** Validate and normalize both array operands to sorted unique scalar lists of one kind. */
const readPair = (
  id: Node.CoreOpId,
  rawA: unknown,
  rawB: unknown,
): readonly [ReadonlyArray<number | string>, ReadonlyArray<number | string>] | Node.Refusal => {
  if (!Array.isArray(rawA)) return Node.illTyped(id, 'an array', rawA)
  if (!Array.isArray(rawB)) return Node.illTyped(id, 'an array', rawB)
  let kind: 'number' | 'string' | undefined
  const parse = (items: ReadonlyArray<unknown>): Array<number | string> | Node.Refusal => {
    const out: Array<number | string> = []
    for (const item of items) {
      const scalar = setScalar(id, item)
      if (Node.isRefusal(scalar)) return scalar
      const k = typeof scalar === 'number' ? 'number' : 'string'
      if (kind === undefined) kind = k
      else if (kind !== k) return Node.illTyped(id, `a ${kind} in a set of ${kind}s`, scalar)
      out.push(scalar)
    }
    return out
  }
  const a = parse(rawA)
  if (Node.isRefusal(a)) return a
  const b = parse(rawB)
  if (Node.isRefusal(b)) return b
  return [a, b]
}

const setRefusal =
  (id: Node.CoreOpId) =>
  (value: unknown): Node.Refusal | undefined =>
    refusedForSet(id, value)

export const unionOp: Node.Op<'set.union'> = {
  id: 'set.union',
  returns: 'operand',
  nulls: 'strict',
  refuses: setRefusal('set.union'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.union', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    return canonicalizeSet([...a, ...b])
  },
  properties: {},
}

export const intersectOp: Node.Op<'set.intersect'> = {
  id: 'set.intersect',
  returns: 'operand',
  nulls: 'strict',
  refuses: setRefusal('set.intersect'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.intersect', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    const inB = new Set(b)
    return canonicalizeSet(a.filter(x => inB.has(x)))
  },
  properties: {},
}

export const differenceOp: Node.Op<'set.difference'> = {
  id: 'set.difference',
  returns: 'operand',
  nulls: 'strict',
  refuses: setRefusal('set.difference'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.difference', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    const inB = new Set(b)
    return canonicalizeSet(a.filter(x => !inB.has(x)))
  },
  properties: {},
}

/** Companion set operand: allows empty `[]` alongside any scalar set while catching mixed scalar kinds. */
type MatchingSet<A extends NullableSet> = [SetElementOf<A>] extends [never]
  ? NullableSet
  : NullableSet<SetElementOf<A>>

type MergedElement<A extends NullableSet, B extends NullableSet> = SetElementOf<A> | SetElementOf<B>

/** Set union `A ∪ B` in canonical ascending unique order. */
export const union = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<
  EnvOfInput<A> & EnvOfInput<B>,
  ReadonlyArray<MergedElement<A, B>> | NullOf<A> | NullOf<B>
> => call(unionOp, [a, b])

/** Set intersection `A ∩ B` in canonical ascending unique order. */
export const intersect = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<
  EnvOfInput<A> & EnvOfInput<B>,
  ReadonlyArray<MergedElement<A, B>> | NullOf<A> | NullOf<B>
> => call(intersectOp, [a, b])

/** Set difference `A \ B` in canonical ascending unique order. */
export const difference = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<
  EnvOfInput<A> & EnvOfInput<B>,
  ReadonlyArray<MergedElement<A, B>> | NullOf<A> | NullOf<B>
> => call(differenceOp, [a, b])

const contained = <Env, A>(a: NullableSet, b: NullableSet): Expr<Env, A> =>
  call(Arr.isEmptyOp, [call(differenceOp, [a, b])])

/** True when every element of `a` is in `b` (`A ⊆ B`): `Arr.isEmpty(Sets.difference(a, b))`. */
export const subset = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> => contained(a, b)

/** True when `a` and `b` share no elements (`A ∩ B = ∅`): `Arr.isEmpty(Sets.intersect(a, b))`. */
export const disjoint = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> =>
  call(Arr.isEmptyOp, [call(intersectOp, [a, b])])

/** Insert `value` into set `s` (`S ∪ {x}`), canonical ascending unique order. */
export const include = <
  S extends NullableSet,
  V extends ExprInput<
    never,
    ([SetElementOf<S>] extends [never] ? SetElement : SetElementOf<S>) | null
  >,
>(
  s: S,
  value: V,
): Expr<
  EnvOfInput<S> & EnvOfInput<V>,
  | ReadonlyArray<SetElementOf<S> | Exclude<V extends ExprInput<never, infer X> ? X : never, null>>
  | NullOf<S>
> => call(Arr.includeOp, [s, value])

/** Remove `value` from set `s` (`S \ {x}`), canonical ascending unique order. */
export const exclude = <
  S extends NullableSet,
  V extends ExprInput<
    never,
    ([SetElementOf<S>] extends [never] ? SetElement : SetElementOf<S>) | null
  >,
>(
  s: S,
  value: V,
): Expr<EnvOfInput<S> & EnvOfInput<V>, ReadonlyArray<SetElementOf<S>> | NullOf<S>> =>
  call(Arr.excludeOp, [s, value])

/** True when `value` is a member of `s` (`x ∈ S`). */
export const has: {
  <V extends ExprInput<never, SetElement | null>>(
    value: V,
  ): <S extends NullableSet>(
    s: S &
      (V extends ExprInput<
        never,
        ([SetElementOf<S>] extends [never] ? SetElement : SetElementOf<S>) | null
      >
        ? unknown
        : never),
  ) => Expr<EnvOfInput<S> & EnvOfInput<V>, boolean | NullOf<S> | NullOf<V>>
  <
    S extends NullableSet,
    V extends ExprInput<
      never,
      ([SetElementOf<S>] extends [never] ? SetElement : SetElementOf<S>) | null
    >,
  >(
    s: S,
    value: V,
  ): Expr<EnvOfInput<S> & EnvOfInput<V>, boolean | NullOf<S> | NullOf<V>>
} = Arr.has

/** Cardinality of `s` (`|S|`). */
export const count = Arr.count

/** True when `s` is empty (`S = ∅`). */
export const isEmpty = Arr.isEmpty

/** True when `s` is non-empty (`S ≠ ∅`). */
export const nonEmpty = Arr.nonEmpty

/** Derived helper: `A ⊇ B` (`subset(b, a)`). */
export const superset = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> => contained(b, a)

/** Derived helper: extensional set equality `A = B` (`A ⊆ B ∧ B ⊆ A`). */
export const equal = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> =>
  call(Bool.andOp, [contained(a, b), contained(b, a)])

/** Derived helper: strict subset `A ⊂ B` (`A ⊆ B ∧ ¬(B ⊆ A)`). */
export const properSubset = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> =>
  call(Bool.andOp, [contained(a, b), call(Bool.notOp, [contained(b, a)])])

/** Derived helper: `A` and `b` share at least one element (`A ∩ B ≠ ∅`). */
export const overlaps = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<EnvOfInput<A> & EnvOfInput<B>, boolean | NullOf<A> | NullOf<B>> =>
  call(Bool.notOp, [disjoint(a, b)])

/** Derived helper: symmetric difference `A △ B = (A \ B) ∪ (B \ A)`. */
export const symDiff = <A extends NullableSet, B extends MatchingSet<A>>(
  a: A,
  b: B,
): Expr<
  EnvOfInput<A> & EnvOfInput<B>,
  ReadonlyArray<MergedElement<A, B>> | NullOf<A> | NullOf<B>
> => call(unionOp, [call(differenceOp, [a, b]), call(differenceOp, [b, a])])
