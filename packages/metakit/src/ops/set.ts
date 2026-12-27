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
import { coreOp, screensBoth } from './coreOp.js'
import { Schema, SchemaAST } from 'effect'
import { listRows } from '../loweredTable.js'
import * as Node from '../node.js'
import { scalarSet } from '../nodeOrder.js'
import { canonicalSetFrom, refusedForSet, registerSetReader } from '../nodeText.js'
import type { Expr } from '../path.js'
import { ownValue } from '../pathSchemaLists.js'
import { declaredSet } from '../setHeld.js'
import * as Arr from './arr.js'
import { setScalar } from './arrOps.js'
import * as Bool from './bool.js'
import { call, termOf, type ExprInput, type NullIn } from './core.js'

/** The kinds that have no order, by the id Effect declares each under, with why. */
const UNORDERED_KINDS: Readonly<Record<string, string>> = {
  'effect/schema/Redacted':
    'a Redacted, since it would tell of the secret. Hold it in a keyed list (Arr.keyed), or hold in the set what is no secret',
  'effect/schema/RegExp': 'a RegExp. Hold its source text',
}

/** The first kind with no order declared in `ast`. A suspended Schema may not be ready while one is declared, so it is not opened. */
const unorderedIn = (ast: SchemaAST.AST): string | undefined => {
  const within = (parts: ReadonlyArray<SchemaAST.AST>): string | undefined => {
    for (const part of parts) {
      const kind = unorderedIn(part)
      if (kind !== undefined) return kind
    }
    return undefined
  }
  if (SchemaAST.isDeclaration(ast)) {
    const id = ownValue(ownValue(ast.annotations, 'representation'), 'id')
    return typeof id === 'string' && Object.hasOwn(UNORDERED_KINDS, id)
      ? UNORDERED_KINDS[id]
      : within(ast.typeParameters)
  }
  if (SchemaAST.isUnion(ast)) return within(ast.types)
  if (SchemaAST.isArrays(ast)) return within([...ast.elements, ...ast.rest])
  if (SchemaAST.isObjects(ast)) {
    return within([
      ...ast.propertySignatures.map(each => each.type),
      ...ast.indexSignatures.map(each => each.type),
    ])
  }
  return undefined
}

/**
 * Declare a set Schema over `element`, backed by Effect's `Schema.ReadonlySet`.
 * Readers read a declared set as a canonical ascending list of its elements, and
 * writes rebuild the `Set` with duplicates collapsed. Throws where an element
 * holds a kind with no order: a `Redacted` or a `RegExp`.
 */
export const of = <E extends Schema.Top>(element: E): Schema.$ReadonlySet<E> => {
  registerSetReader(canonicalSetFrom)
  const unordered = unorderedIn(element.ast)
  if (unordered !== undefined) {
    throw new Error(
      `[metakit] Sets.of: a set is read in the order of its elements, and there is none for ${unordered}`,
    )
  }
  return declaredSet(element)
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

/** Validate both lists and normalize their scalars to one kind. */
const readPair = (
  id: Node.CoreOpId,
  rawA: unknown,
  rawB: unknown,
): readonly [ReadonlyArray<number | string>, ReadonlyArray<number | string>] | Node.Refusal => {
  const left = listRows(rawA)
  if (left === undefined) return Node.illTyped(id, 'an array', rawA)
  const right = listRows(rawB)
  if (right === undefined) return Node.illTyped(id, 'an array', rawB)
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
  const a = parse(left)
  if (Node.isRefusal(a)) return a
  const b = parse(right)
  if (Node.isRefusal(b)) return b
  return [a, b]
}

const setRefusal =
  (id: Node.CoreOpId) =>
  (value: unknown): Node.Refusal | undefined =>
    refusedForSet(id, value)

export const unionOp: Node.Op<'set.union'> = /* @__PURE__ */ coreOp({
  id: 'set.union',
  returns: 'operand',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensBoth,
  refuses: /* @__PURE__ */ setRefusal('set.union'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.union', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    return scalarSet([...a, ...b])
  },
  properties: {},
})

export const intersectOp: Node.Op<'set.intersect'> = /* @__PURE__ */ coreOp({
  id: 'set.intersect',
  returns: 'operand',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensBoth,
  refuses: /* @__PURE__ */ setRefusal('set.intersect'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.intersect', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    const inB = new Set(b)
    return scalarSet(a.filter(x => inB.has(x)))
  },
  properties: {},
})

export const differenceOp: Node.Op<'set.difference'> = /* @__PURE__ */ coreOp({
  id: 'set.difference',
  returns: 'operand',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensBoth,
  refuses: /* @__PURE__ */ setRefusal('set.difference'),
  evaluate: ([rawA, rawB]) => {
    const pair = readPair('set.difference', rawA, rawB)
    if (Node.isRefusal(pair)) return pair
    const [a, b] = pair
    const inB = new Set(b)
    return scalarSet(a.filter(x => !inB.has(x)))
  },
  properties: {},
})

/** A set's value: a list of scalars, or null. */
type Held = ReadonlyArray<SetElement> | null

/** The element of a set's value `S`. */
type Elem<S extends Held> = NonNullable<S>[number]

/** What may meet a set of value `S`: any scalar beside the empty `[]`, else its own element kind. */
type Member<S extends Held> = [Elem<S>] extends [never] ? SetElement : Elem<S>

// Two sets of one scalar kind: the left's value `A`, the right held to its element.
type Pair<Result> = <E1, E2, A extends Held, B extends ReadonlyArray<Member<A>> | null>(
  a: ExprInput<E1, A>,
  b: ExprInput<E2, B>,
) => Expr<E1 & E2, Result | NullIn<A> | NullIn<B>>

type Merged = <E1, E2, A extends Held, B extends ReadonlyArray<Member<A>> | null>(
  a: ExprInput<E1, A>,
  b: ExprInput<E2, B>,
) => Expr<E1 & E2, ReadonlyArray<Elem<A> | Elem<B>> | NullIn<A> | NullIn<B>>

/** Set union `A ∪ B` in canonical ascending unique order. */
export const union: Merged = (a, b) => call(unionOp, [a, b])

/** Set intersection `A ∩ B` in canonical ascending unique order. */
export const intersect: Merged = (a, b) => call(intersectOp, [a, b])

/** Set difference `A \ B` in canonical ascending unique order. */
export const difference: Merged = (a, b) => call(differenceOp, [a, b])

const contained = <Env, A>(a: NullableSet, b: NullableSet): Expr<Env, A> =>
  call(Arr.isEmptyOp, [call(differenceOp, [a, b])])

/** True when every element of `a` is in `b` (`A ⊆ B`): `Arr.isEmpty(Sets.difference(a, b))`. */
export const subset: Pair<boolean> = (a, b) => contained(a, b)

/** True when `a` and `b` share no elements (`A ∩ B = ∅`): `Arr.isEmpty(Sets.intersect(a, b))`. */
export const disjoint: Pair<boolean> = (a, b) => call(Arr.isEmptyOp, [call(intersectOp, [a, b])])

/** Insert `value` into set `s` (`S ∪ {x}`), canonical ascending unique order. */
export const include = <E1, E2, S extends Held, V extends Member<S> | null>(
  s: ExprInput<E1, S>,
  value: ExprInput<E2, V>,
): Expr<E1 & E2, ReadonlyArray<Elem<S> | Exclude<V, null>> | NullIn<S>> =>
  call(Arr.includeOp, [s, value])

/** Remove `value` from set `s` (`S \ {x}`), canonical ascending unique order. */
export const exclude = <E1, E2, S extends Held, V extends Member<S> | null>(
  s: ExprInput<E1, S>,
  value: ExprInput<E2, V>,
): Expr<E1 & E2, ReadonlyArray<Elem<S>> | NullIn<S>> => call(Arr.excludeOp, [s, value])

/** True when `value` is a member of `s` (`x ∈ S`). */
export const has: {
  <EV, V extends SetElement | null>(
    value: ExprInput<EV, V>,
  ): <ES, S extends Held>(
    s: ExprInput<ES, S> & ([V] extends [Member<S> | null] ? unknown : never),
  ) => Expr<ES & EV, boolean | NullIn<S> | NullIn<V>>
  <ES, EV, S extends Held, V extends Member<S> | null>(
    s: ExprInput<ES, S>,
    value: ExprInput<EV, V>,
  ): Expr<ES & EV, boolean | NullIn<S> | NullIn<V>>
} = Arr.has

/** Cardinality of `s` (`|S|`). */
export const count = Arr.count

/** True when `s` is empty (`S = ∅`). */
export const isEmpty = Arr.isEmpty

/** True when `s` is non-empty (`S ≠ ∅`). */
export const nonEmpty = Arr.nonEmpty

/** Derived helper: `A ⊇ B` (`subset(b, a)`). */
export const superset: Pair<boolean> = (a, b) => contained(b, a)

/** Derived helper: extensional set equality `A = B` (`A ⊆ B ∧ B ⊆ A`). */
export const equal: Pair<boolean> = (a, b) => {
  const [x, y] = [termOf(a), termOf(b)]
  return call(Bool.andOp, [contained(x, y), contained(y, x)])
}

/** Derived helper: strict subset `A ⊂ B` (`A ⊆ B ∧ ¬(B ⊆ A)`). */
export const properSubset: Pair<boolean> = (a, b) => {
  const [x, y] = [termOf(a), termOf(b)]
  return call(Bool.andOp, [contained(x, y), call(Bool.notOp, [contained(y, x)])])
}

/** Derived helper: `A` and `b` share at least one element (`A ∩ B ≠ ∅`). */
export const overlaps: Pair<boolean> = (a, b) => call(Bool.notOp, [disjoint(a, b)])

/** Derived helper: symmetric difference `A △ B = (A \ B) ∪ (B \ A)`. */
export const symDiff: Merged = (a, b) => {
  const [x, y] = [termOf(a), termOf(b)]
  return call(unionOp, [call(differenceOp, [x, y]), call(differenceOp, [y, x])])
}
