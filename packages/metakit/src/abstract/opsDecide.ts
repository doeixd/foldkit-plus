/** What a table row's equality and search rules decide and assume of a state's facts. */
import { Option } from 'effect'
import * as Interval from './interval.js'
import { literalsLeft } from './matches.js'
import { ZERO } from './zone.js'
import * as Node from '../node.js'
import * as Arr from '../ops/arr.js'
import * as Bool from '../ops/bool.js'
import * as Eq from '../ops/eq.js'
import * as Str from '../ops/str.js'
import * as Verdict from '../verdict.js'
import type { AbstractState } from './state.js'
import { isRead, isTextNode, proved, refuted, undecided } from './support.js'
import type { PredicateOp } from './opsTypes.js'
import { none } from './opsRows.js'

export const not = (node: Node.Node): Node.Node => Node.Call({ op: Bool.notOp, args: [node] })

/**
 * The operand that is not a literal, with the literal it is compared to, its
 * text as equality compares it: the facts a state keeps hold text so.
 */
const termAndLiteral = (
  args: ReadonlyArray<Node.Node>,
): Option.Option<readonly [term: Node.Node, literal: unknown]> => {
  const [a, b] = [args[0]!, args[1]!]
  const of = (lit: Node.Lit): unknown => Node.textIdentity(lit.value ?? null)
  if (Node.$is('Lit')(b) && !Node.$is('Lit')(a)) return Option.some([a, of(b)])
  if (Node.$is('Lit')(a) && !Node.$is('Lit')(b)) return Option.some([b, of(a)])
  return Option.none()
}

/** Whether `literal`, its text as equality compares it, is one of `members`. */
const holds = (members: ReadonlyArray<unknown>, literal: unknown): boolean =>
  members.some(member => Node.textIdentity(member) === literal)

export const decideEqual = (
  args: ReadonlyArray<Node.Node>,
  state: AbstractState,
): Verdict.Verdict<never> => {
  const [a, b] = [args[0]!, args[1]!]
  const settled = (node: Node.Node): boolean => isRead(node) || state.hasValue(node)
  if (Node.key(a) === Node.key(b) && settled(a)) return proved('concrete')
  const compared = termAndLiteral(args)
  if (Option.isSome(compared)) {
    const [term, literal] = compared.value
    const isNull = Node.$is('Path')(term) ? state.nullFacts.get(Node.key(term)) : undefined
    if (literal === null) {
      if (isNull === true) return proved('zone')
      return isNull === false || state.hasValue(term)
        ? refuted()
        : undecided('imprecise', 'nullability unknown', 'eq.is')
    }
    if (isNull === true) return refuted()
    if (Node.$is('Path')(term)) {
      const pk = Node.key(term)
      if (state.eqFacts.has(pk)) {
        const eq = Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal])
        if (eq === true) return proved('zone')
        if (eq === false) return refuted()
        return undecided('refused', 'equality comparison refused', 'eq.is')
      }
      const excluded = state.neqFacts.get(pk)
      if (excluded !== undefined) {
        for (const item of excluded) {
          if (Node.apply(Eq.isOp, [item, literal]) === true) return refuted()
        }
      }
      // A value of a literal set is one of its members; null is no literal either.
      const left = literalsLeft(state, pk)
      if (Option.isSome(left)) {
        if (!holds(left.value, literal)) return refuted()
        if (left.value.length === 1 && isNull === false) return proved('zone')
      }
    }
  }
  // Two numbers with values are equal or apart by their intervals; a null on either side is not.
  if (!state.hasValue(a) || !state.hasValue(b)) {
    return undecided('refused', 'an operand may be null', 'eq.is')
  }
  return Interval.is(state.evalInterval(a), state.evalInterval(b))
}

export const assumeEqual = (args: ReadonlyArray<Node.Node>, state: AbstractState): void => {
  const [a, b] = [args[0]!, args[1]!]
  const compared = termAndLiteral(args)
  if (Option.isNone(compared)) {
    const av = state.varOf(a)
    const bv = state.varOf(b)
    // Only two numbers' equality is kept (in the Zone); of other terms nothing is.
    if (Option.isNone(av) || Option.isNone(bv)) state.drop('unsupported', 'eq.is')
    // Null equals null, so equality says two terms have values only where one is known to.
    if (!state.hasValue(a) && !state.hasValue(b)) {
      if (Option.isSome(av) && Option.isSome(bv)) state.drop('unsupported', 'eq.is')
      return
    }
    state.markValued(a)
    state.markValued(b)
    if (Option.isSome(av) && Option.isSome(bv)) state.zone.constrainEq(av.value, bv.value, 0)
    return
  }
  const [term, literal] = compared.value
  if (literal === null) {
    if (state.hasValue(term)) state.markBottom()
    else if (Node.$is('Path')(term)) {
      const pk = Node.key(term)
      if (state.nullFacts.get(pk) === false) state.markBottom()
      else state.nullFacts.set(pk, true)
    } else {
      state.drop('unsupported', 'eq.is')
    }
    return
  }
  if (typeof literal === 'number' && !Number.isFinite(literal)) {
    if (Number.isNaN(literal)) {
      state.markBottom()
      return
    }
    const isFiniteTerm =
      state.isIntNode(term) ||
      Option.exists(state.fieldOf(term), info =>
        info.kind === 'number' ? info.finite : info.kind !== 'other',
      )
    if (isFiniteTerm) {
      state.markBottom()
      return
    }
    state.markNotNull(term)
    state.drop('unsupported', 'eq.is')
    return
  }
  state.markValued(term)
  const id = state.varOf(term)
  if (typeof literal === 'number' && Option.isSome(id)) {
    if (state.intVars.has(id.value) && !Number.isInteger(literal)) {
      state.markBottom()
      return
    }
    state.zone.constrainEq(id.value, ZERO, literal)
  } else if (Node.$is('Path')(term)) {
    const pk = Node.key(term)
    const kindMismatch = Option.exists(
      state.fieldOf(term),
      info =>
        (info.kind === 'number' && typeof literal !== 'number') ||
        (info.kind === 'boolean' && typeof literal !== 'boolean') ||
        (info.kind === 'text' && typeof literal !== 'string'),
    )
    const outside = Option.exists(literalsLeft(state, pk), left => !holds(left, literal))
    // Compared as evaluation compares: a struct or list literal written twice is one value.
    const other =
      state.eqFacts.has(pk) && Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal]) !== true
    if (kindMismatch || outside || other) state.markBottom()
    else state.eqFacts.set(pk, literal)
  } else {
    state.drop('unsupported', 'eq.is')
  }
}

export const assumeUnequal = (args: ReadonlyArray<Node.Node>, state: AbstractState): void => {
  const compared = termAndLiteral(args)
  if (Option.isNone(compared)) {
    // A term is never unequal to itself, null included (`eq.is` is null-safe).
    if (Node.key(args[0]!) === Node.key(args[1]!)) state.markBottom()
    else state.drop('unsupported', 'eq.is')
    return
  }
  const [term, literal] = compared.value
  if (literal === null) {
    if (!Node.$is('Path')(term) && !Node.$is('Lit')(term)) state.drop('unsupported', 'eq.is')
    state.markNotNull(term)
    return
  }
  // What is kept of "not this literal" is used by decisions but is not in the Zone.
  state.drop('unsupported', 'eq.is')
  if (!Node.$is('Path')(term)) return
  const pk = Node.key(term)
  if (state.eqFacts.has(pk) && Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal]) === true) {
    state.markBottom()
  }
  const excluded = state.neqFacts.get(pk) ?? new Set()
  excluded.add(literal)
  state.neqFacts.set(pk, excluded)
  // A value of a literal set that is none of the members but one is that one.
  Option.map(literalsLeft(state, pk), left => {
    if (state.nullFacts.get(pk) !== false) return
    if (left.length === 0) state.markBottom()
    else if (left.length === 1 && !state.eqFacts.has(pk)) {
      state.eqFacts.set(pk, Node.textIdentity(left[0]))
    }
  })
}

const lengthOf = (text: Node.Node): Node.Node => Node.Call({ op: Str.lenOp, args: [text] })
export const countOf = (items: Node.Node): Node.Node =>
  Node.Call({ op: Arr.countOp, args: [items] })

/** `str.startsWith` or `str.contains`: the text is at least as long as the part it holds. */
export const search = (op: Node.Op): PredicateOp => ({
  _tag: 'Predicate',
  unportable: true,
  neverNull: false,
  measures: args => [lengthOf(args[0]!)],
  operandsFit: (args, state) => args.every(arg => isTextNode(state, arg)),
  decide: (args, state) => {
    const [text, part] = [args[0]!, args[1]!]
    // The operands have values; only text holds the empty string without refusing ill-typed.
    if (Node.$is('Lit')(part) && part.value === '' && isTextNode(state, text)) {
      return proved('concrete')
    }
    if (Node.$is('Lit')(text) && Node.$is('Lit')(part)) {
      const value = Node.apply(op, [text.value, part.value])
      if (value === true) return proved('concrete')
      if (value === false) return refuted()
    }
    return undecided('unsupported', `${op.id} unknown`, op.id)
  },
  // Only the length is read of what the text holds.
  assume: (args, state) => {
    state.drop('unsupported', op.id)
    const part = args[1]!
    const length = state.varOf(lengthOf(args[0]!))
    if (Node.$is('Lit')(part) && typeof part.value === 'string' && Option.isSome(length)) {
      state.zone.constrainLower(length.value, Str.codePointLength(part.value))
    }
  },
  refute: (_, state) => state.drop('unsupported', op.id),
})

/**
 * The verdict of `and` (`decisive` is `isFalse`) or `or` (`isTrue`) as its
 * operands' verdicts combine to `direct`, kept where an operand at the
 * deciding value meets one decided or known not to be refused: a refusal is
 * not absorbed, so `false and x` is refused where `x` is.
 */
export const unabsorbed = (
  direct: Verdict.Verdict<never>,
  decisive: (verdict: Verdict.Verdict<never>) => boolean,
  args: ReadonlyArray<Node.Node>,
  verdicts: readonly [Verdict.Verdict<never>, Verdict.Verdict<never>],
  state: AbstractState,
): Verdict.Verdict<never> => {
  if (!decisive(direct)) return direct
  const settled = verdicts.some(
    (verdict, index) =>
      decisive(verdict) &&
      (!Verdict.isUnknown(verdicts[1 - index]!) || state.notRefused(args[1 - index]!)),
  )
  return settled
    ? direct
    : undecided('refused', 'the other operand may be refused, which is not absorbed')
}
