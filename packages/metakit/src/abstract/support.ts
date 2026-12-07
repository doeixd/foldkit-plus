import { Option } from 'effect'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import * as Verdict from '../verdict.js'
import type { AbstractState } from './state.js'

export const MAX_SPLITS = 8

/** Thrown by `checkTime` once the deadline `withinTime` set has passed. */
class OutOfTime extends Error {}

let deadline = Infinity // state: when the innermost `withinTime` on the stack of one synchronous call ends; restored as each returns

/**
 * `run`, unless it is still running `ms` milliseconds from now: then none. The checker is
 * synchronous, so a caller's bound (`ProveOptions.timeoutMs`) reaches it only through the
 * `checkTime` its propagation and case splits call.
 */
export const withinTime = <A>(ms: number, run: () => A): Option.Option<A> => {
  const outer = deadline
  deadline = Math.min(outer, Date.now() + ms)
  try {
    return Option.some(run())
  } catch (error) {
    if (error instanceof OutOfTime) {
      if (Date.now() > outer) throw error
      return Option.none()
    }
    throw error
  } finally {
    deadline = outer
  }
}

/** Stop the check under way where its `withinTime` deadline has passed. */
export const checkTime = (): void => {
  if (Date.now() > deadline) throw new OutOfTime()
}

export const proved = (tier: Verdict.ProofTier): Verdict.Verdict<never> =>
  Verdict.True(Option.some(Verdict.Proved(tier)))

export const refuted = (): Verdict.Verdict<never> => Verdict.False<never>()

/** `Unknown` for `reason`, naming why the checker left the goal (the conformance sweeps count declines by `kind`, each against a ceiling). */
export const undecided = (
  kind: Verdict.Obligation['kind'],
  reason: string,
  detail: string = reason,
): Verdict.Verdict<never> => Verdict.Unknown(reason, Option.some({ kind, detail }))

/** The verdict on a negation: a refuted operand is a proof here, and says which tier gave it. */
export const negated = (verdict: Verdict.Verdict<never>): Verdict.Verdict<never> =>
  Verdict.match(verdict, {
    True: refuted,
    False: () => proved('zone'),
    Unknown: unknown => unknown,
  })

/*
 * Kleene $K_3$ connectives over verdicts. They are sound only where `False`
 * means the value false, which the checker keeps and no other reader does:
 * the judge's `False` may be null, where `not` would make it `True`, and two
 * prover counterexamples for `or`'s sides need not be one.
 */

/** `not(Unknown) = Unknown`. */
export const kleeneNot = (verdict: Verdict.Verdict<never>): Verdict.Verdict<never> =>
  Verdict.match(verdict, {
    True: refuted,
    False: () => Verdict.True<never>(),
    Unknown: unknown => unknown,
  })

/** `False && Unknown = False`. */
export const kleeneAnd = (
  left: Verdict.Verdict<never>,
  right: Verdict.Verdict<never>,
): Verdict.Verdict<never> =>
  Verdict.match<never, Verdict.Verdict<never>>(left, {
    False: no => no,
    True: () => right,
    Unknown: unknown =>
      Verdict.match<never, Verdict.Verdict<never>>(right, {
        False: no => no,
        True: () => unknown,
        Unknown: () => unknown,
      }),
  })

/** `True || Unknown = True`. */
export const kleeneOr = (
  left: Verdict.Verdict<never>,
  right: Verdict.Verdict<never>,
): Verdict.Verdict<never> =>
  Verdict.match<never, Verdict.Verdict<never>>(left, {
    True: yes => yes,
    False: () => right,
    Unknown: unknown =>
      Verdict.match<never, Verdict.Verdict<never>>(right, {
        True: yes => yes,
        False: () => unknown,
        Unknown: () => unknown,
      }),
  })

/** One answer for every case: `True` or `False` only where each case gives it. */
export const agree = (verdicts: ReadonlyArray<Verdict.Verdict<never>>): Verdict.Verdict<never> => {
  const [first, ...rest] = verdicts
  if (first === undefined) return proved('zone')
  if (Verdict.isUnknown(first)) return first
  return rest.every(verdict => verdict._tag === first._tag)
    ? first
    : (rest.find(Verdict.isUnknown) ?? undecided('imprecise', 'the cases disagree'))
}

export const numberOf = (node: Node.Node): Option.Option<number> =>
  Node.$is('Lit')(node) && typeof node.value === 'number' ? Option.some(node.value) : Option.none()

export const show = (node: Node.Node): string => Expr.show(wrap(node))

/** A literal list of no candidate, among which `eq.among` is false whatever its value, read or not. */
export const noCandidate = (candidates: Node.Node | undefined): boolean =>
  candidates !== undefined &&
  Node.$is('Lit')(candidates) &&
  Array.isArray(candidates.value) &&
  candidates.value.length === 0

/** A literal that is not a refusal, or a path: a term evaluation reads and cannot refuse. */
export const isRead = (node: Node.Node): boolean =>
  Node.$is('Path')(node) || (Node.$is('Lit')(node) && !Node.isRefusal(node.value))

/** Whether `node` evaluates only to a boolean (or null/refusal). */
export const isBooleanNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'boolean',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'boolean' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'boolean'))),
      ),
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && op.returns === 'boolean') ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isBooleanNode(state, arg))),
    If: ({ then, otherwise }) => isBooleanNode(state, then) && isBooleanNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isBooleanNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isBooleanNode(state, arm) }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'any' || id === 'every',
  })

/** Whether `node` evaluates only to text (or null/refusal). */
export const isTextNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value === 'string',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'text' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'string'))),
      ),
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && op.returns === 'text') ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isTextNode(state, arg))),
    If: ({ then, otherwise }) => isTextNode(state, then) && isTextNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isTextNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isTextNode(state, arm) }),
    Opaque: () => false,
    Rows: () => false,
  })
