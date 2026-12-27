/**
 * Equality and set-membership primitive operators: `eq.is` and `eq.in`, and
 * SQL's `=` and `in` (`eq.equals`, `eq.among`); `isNot` is `not(is(…))`.
 *
 * `eq.is` and `eq.in` are null-safe: null equals null and nothing
 * else, so these never give null; `eq.equals` and `eq.among` give null as SQL
 * does. Every equality refuses text holding a NUL (`unportable`) and NaN
 * (`non-finite`) in any operand or candidate before null decides, as the orders
 * do, and a value of no kind equality compares (`unsupported`). Compares
 * through the one kernel, `nodeText.same`. SQL lowering emits
 * `IS NOT DISTINCT FROM` / `IS` on nullable columns so JS and SQL never diverge.
 */
import { coreOp, screensBoth } from './coreOp.js'
import { Option, SchemaAST } from 'effect'
import { candidateMatch, isList, isPart, PARTIAL_LIST } from '../loweredTable.js'
import { refuseCollapsedWithin } from '../collapsedWithin.js'
import * as Node from '../node.js'
import { same as sameValue } from '../nodeText.js'
import type { Expr } from '../path.js'
import { notOp } from './bool.js'
import { besidePlace, placeOf } from './beside.js'
import { compared } from './compared.js'
import { call, toNode, wrapOver, type ExprInput, type NoInferEach, type NullIn } from './core.js'

/** What `eq.in` is over the candidates known: `eq.is` of the only one, false of none. */
const isAmong: NonNullable<Node.Op['partial']> = (view, args) =>
  Option.flatMap(knownCandidates(view, args), list => {
    const needle = args[0]!
    // A refused needle (NUL text or NaN) is refused, not false: only a portable read is known not to be.
    if (list.length === 0 && view.isPortableRead(needle)) return Option.some({ value: false })
    if (list.length === 1) return Option.some({ call: isOp, operand: needle, literal: list[0] })
    return Option.none()
  })

/** The candidates of a membership call where they are known: its second operand, a list. */
const knownCandidates = <T>(
  view: Node.View<T>,
  args: ReadonlyArray<T>,
): Option.Option<ReadonlyArray<unknown>> =>
  args.length === 2 ? Option.filter(view.known(args[1]!), Array.isArray) : Option.none()

export const isOp: Node.Op<'eq.is'> = /* @__PURE__ */ coreOp({
  id: 'eq.is',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'never',
  screens: screensBoth,
  evaluate: args =>
    args.find(Node.isRefusal) ??
    Node.refusedForEquality('eq.is', args) ??
    sameValue(args[0], args[1]),
  properties: { reflexive: { value: true } },
  total: {},
})

export const inOp: Node.Op<'eq.in'> = /* @__PURE__ */ coreOp({
  id: 'eq.in',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'never',
  screens: screensBoth,
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [needle, haystack] = args
    const badNeedle = Node.refusedForEquality('eq.in', needle)
    if (badNeedle !== undefined) return badNeedle
    if (!isList(haystack)) return Node.illTyped('eq.in', 'an array of candidates', haystack)
    const badHaystack = Node.refusedForEquality('eq.in', haystack)
    if (badHaystack !== undefined) return badHaystack
    return candidateMatch(haystack, item => sameValue(needle, item))
  },
  properties: {},
  partial: isAmong,
})

/**
 * SQL's `=`: refused for text holding a NUL or for NaN, on either side and
 * before null; then null where either side is null.
 */
export const equalsOp: Node.Op<'eq.equals'> = /* @__PURE__ */ coreOp({
  id: 'eq.equals',
  returns: 'boolean',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensBoth,
  refuses: value => Node.refusedForEquality('eq.equals', value),
  evaluate: args => sameValue(args[0], args[1]),
  properties: {},
  total: {},
})

/** What `eq.among` is over the candidates known: `eq.equals` of the only one, false of none. */
const equalsAmong: NonNullable<Node.Op['partial']> = (view, args) =>
  Option.flatMap(knownCandidates(view, args), list => {
    const value = args[0]!
    // A value that is not refused is among no candidate.
    if (list.length === 0 && (view.isRead(value) || view.cannotRefuse(value))) {
      return Option.some({ value: false })
    }
    const [only] = list
    if (list.length === 1 && only !== null && only !== undefined) {
      return Option.some({ call: equalsOp, operand: value, literal: only })
    }
    return Option.none()
  })

/**
 * SQL's `in`. In order: a refused operand refuses; a null list gives null; no candidate gives false,
 * whatever the value, null included (SQLite's `x in ()`, and what Drizzle
 * writes for an empty `inArray`); text holding a NUL or NaN, in the value or a
 * candidate, refuses; a null value gives null; then true for a match, null
 * where none matches beside a null candidate, and false.
 */
export const amongOp: Node.Op<'eq.among'> = /* @__PURE__ */ coreOp({
  id: 'eq.among',
  returns: 'boolean',
  nulls: 'own',
  givesNull: { ifOperands: [0, 1], orElementOf: 1 },
  screens: screensBoth,
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [needle, candidates] = args
    // A list not given (an optional filter's input) is null, as a strict operand is.
    if (candidates === null) return null
    if (isPart(candidates))
      return new Node.Refusal({ reason: 'unsupported', at: 'eq.among', detail: PARTIAL_LIST })
    if (!isList(candidates)) {
      return Node.illTyped('eq.among', 'an array of candidates', candidates)
    }
    if (candidates.length === 0) return false
    const screened = Node.refusedForEquality('eq.among', [needle, candidates])
    if (screened !== undefined) return screened
    if (needle === null) return null
    return candidateMatch(candidates, item => (item === null ? null : sameValue(needle, item)))
  },
  properties: {},
  partial: equalsAmong,
})

/** `candidates`, each written whole as the Schema of `value` declares it. */
const candidatesBeside = (
  value: ExprInput<never, unknown>,
  candidates: ExprInput<never, ReadonlyArray<unknown>>,
  at: string,
): Node.Node => {
  const place = placeOf(value)
  if (Option.isSome(place)) refuseCollapsedWithin(place.value, at)
  return besidePlace(
    Option.map(place, ast => new SchemaAST.Arrays(false, [], [ast])),
    candidates,
    at,
  )
}

/**
 * Equality between two values of the same type; null equals only null.
 * The right operand is constrained by the left operand's type so literal unions
 * get autocomplete and typos (e.g. `Eq.is(row.status, 'typo')`) fail to compile.
 */
export const is = <E1, E2, A>(
  left: ExprInput<E1, A>,
  right: ExprInput<E2, NoInferEach<A> | null>,
): Expr<E1 & E2, boolean> =>
  wrapOver(Node.Call({ op: isOp, args: compared(left, right, 'Eq.is') }), [left, right])

/** Inequality between two values of the same type: `Bool.not(Eq.is(left, right))`, so null-safe too. */
export const isNot = <E1, E2, A>(
  left: ExprInput<E1, A>,
  right: ExprInput<E2, NoInferEach<A> | null>,
): Expr<E1 & E2, boolean> =>
  call(notOp, [
    wrapOver<E1 & E2, boolean>(Node.Call({ op: isOp, args: compared(left, right, 'Eq.isNot') }), [
      left,
      right,
    ]),
  ])

/**
 * Equality as SQL's `=` answers it: null where either side is null, so a rule
 * over a missing value does not hold; NaN and text holding a NUL are refused.
 * `Eq.is` is the equality where null equals null.
 */
export const equals = <E1, E2, A, B extends NoInferEach<A> | null>(
  left: ExprInput<E1, A>,
  right: ExprInput<E2, B>,
): Expr<E1 & E2, boolean | NullIn<A> | NullIn<B>> =>
  wrapOver(Node.Call({ op: equalsOp, args: compared(left, right, 'Eq.equals') }), [left, right])

/**
 * Membership as SQL's `in` answers it: false among no candidate, null for a
 * null `value` among some, and null where nothing matches and a candidate is
 * null. Text holding a NUL and NaN are refused. `Eq.oneOf` never gives null.
 */
export const among = <E, A, const C extends ReadonlyArray<NoInferEach<Exclude<A, null>> | null>>(
  value: ExprInput<E, A>,
  candidates: C,
): Expr<E, boolean | NullIn<A> | (null extends C[number] ? null : never)> =>
  wrapOver(
    Node.Call({
      op: amongOp,
      args: [toNode(value), candidatesBeside(value, candidates, 'Eq.among')],
    }),
    [value],
  )

/** True when `value` equals one of the literal `candidates`. */
export const inSet = <E, A>(
  value: ExprInput<E, A>,
  candidates: ReadonlyArray<NoInferEach<A>>,
): Expr<E, boolean> =>
  wrapOver(
    Node.Call({ op: inOp, args: [toNode(value), candidatesBeside(value, candidates, 'Eq.in')] }),
    [value],
  )

export { inSet as in, inSet as oneOf }
export { equivalence } from './traits.js'
