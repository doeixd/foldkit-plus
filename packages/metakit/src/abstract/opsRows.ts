/** Builders of the rows `abstractOps` holds for arithmetic, comparison and text operators. */
import * as Node from '../node.js'
import * as Verdict from '../verdict.js'
import * as Interval from './interval.js'
import {
  compatibleListAndScalar,
  compatibleScalarLists,
  isListNode,
  isNumberNode,
  isTextNode,
  proved,
  refuted,
  undecided,
} from './support.js'
import type { PredicateOp, TermOp, ValueOp } from './opsTypes.js'

/** Text a text operation gives: refused, rather than holding a NUL or non-text operand. */
export const text: ValueOp = {
  _tag: 'Value',
  unportable: true,
  operandsFit: (args, state) => args.every(arg => isTextNode(state, arg)),
}

/** A binary set operation over two homogeneous scalar lists of matching kind. */
export const setBinary: ValueOp = {
  _tag: 'Value',
  unportable: true,
  operandsFit: ([a, b], state) => compatibleScalarLists(state, a!, b!),
}

/** A set membership update (`arr.include`, `arr.exclude`) over a scalar list and matching element. */
export const setModify: ValueOp = {
  _tag: 'Value',
  unportable: true,
  operandsFit: ([list, item], state) => compatibleListAndScalar(state, list!, item!),
}

/** A comparison of text by code point, decided where both sides are literals. */
export const textOrder = (op: Node.Op, reflexive: boolean): PredicateOp => ({
  _tag: 'Predicate',
  unportable: true,
  neverNull: false,
  measures: none,
  operandsFit: (args, state) => args.every(arg => isTextNode(state, arg)),
  decide: ([a, b], state) => {
    if (Node.$is('Lit')(a!) && Node.$is('Lit')(b!)) {
      const value = Node.apply(op, [a.value, b.value])
      if (value === true) return proved('concrete')
      if (value === false) return refuted()
    }
    // The operands have values here: text sorts at itself; non-text refuses ill-typed.
    if (Node.key(a!) === Node.key(b!) && isTextNode(state, a!)) {
      return reflexive ? proved('concrete') : refuted()
    }
    return undecided('unsupported', `${op.id} undecided in Tier 3`, op.id)
  },
  assume: (_, state) => state.drop('unsupported', op.id),
  refute: (_, state) => state.drop('unsupported', op.id),
})

export const arithmetic = (relation: TermOp['relation'], forward: TermOp['forward']): TermOp => ({
  _tag: 'Term',
  range: Interval.top,
  forward,
  integral: args => args.every(Boolean),
  refuses: true,
  relation,
  unportable: false,
  operandsFit: (args, state) => args.every(arg => isNumberNode(state, arg)),
})

/**
 * The interval of an operation its descriptor declares monotone, from its
 * ends; an operation declared nothing of is bounded by nothing.
 */
export const monotone = (
  op: Node.Op,
  at: (ends: ReadonlyArray<number>, toward: -1 | 1) => number,
): TermOp['forward'] => {
  const directions = op.properties.monotone
  return directions === undefined ? () => Interval.top : Interval.monotone(directions, at)
}

/**
 * A count: an integer that is never negative and never refused, and within
 * the safe range (a list holds at most 2^32 − 1 elements, text at most
 * 2^53 − 1 units), so arithmetic over it refuses for its result alone.
 */
export const measure: TermOp = {
  _tag: 'Term',
  range: Interval.between(0, Number.MAX_SAFE_INTEGER),
  forward: () => Interval.between(0, Number.MAX_SAFE_INTEGER),
  integral: () => true,
  refuses: false,
  relation: 'none',
  unportable: false,
  operandsFit: ([arg], state) => isListNode(state, arg!),
}

/** A length of text: a count, refused for text holding a NUL or non-text operand. */
export const length: TermOp = {
  ...measure,
  unportable: true,
  operandsFit: ([arg], state) => isTextNode(state, arg!),
}

export const none = (): ReadonlyArray<Node.Node> => []

export const comparison = (
  /** The operands as `lesser`, `greater` of the `<=` or `<` the row is. */
  order: (args: ReadonlyArray<Node.Node>) => readonly [Node.Node, Node.Node],
  strict: boolean,
): PredicateOp => ({
  _tag: 'Predicate',
  unportable: false,
  neverNull: false,
  measures: none,
  operandsFit: (args, state) => args.every(arg => isNumberNode(state, arg)),
  decide: (args, state) => state.entailsLeq(...order(args), strict),
  assume: (args, state) => state.assumeLeq(...order(args), strict),
  // Over operands with values, not `a < b` is `b <= a`.
  refute: (args, state) => {
    const [lesser, greater] = order(args)
    state.assumeLeq(greater, lesser, !strict)
  },
})

export const ascending = (args: ReadonlyArray<Node.Node>) => [args[0]!, args[1]!] as const
export const descending = (args: ReadonlyArray<Node.Node>) => [args[1]!, args[0]!] as const
