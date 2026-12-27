import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../build.js'
import * as Expr from '../expr.js'
import * as Node from '../node.js'
import { wrap } from '../ops/core.js'
import * as Path from '../path.js'
import { hasNul } from '../portable.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { isFiniteNumber, isText } from '../schemaAdmits.js'
import * as Verdict from '../verdict.js'
import type { AbstractState } from './state.js'

export const MAX_SPLITS = 8

/**
 * Thrown by `checkTime` once the deadline `withinTime` set has passed.
 * A plain `Error`, not a `Schema.TaggedError`: the synchronous checker throws it
 * for `withinTime` to catch on the same stack, so it never travels the Effect channel.
 */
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

/** `True` because no admitted step commits (`ProofEvidence.vacuous`). */
export const provedVacuously = (tier: Verdict.ProofTier): Verdict.Verdict<never> =>
  Verdict.True(Option.some({ ...Verdict.Proved(tier), vacuous: true }))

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

/**
 * A read of the value held at `segments`, as a checker's or a prover's own goal
 * asks of it. Its forms are what evaluation reads by: no path is taken for one
 * by who made it, only by the value it gives (`formsAsDeclared`). `declared` is
 * the Schema of the place, needed wherever it may hold a record, a set or a list
 * of them: with none, a read gives those as they are stored.
 */
export const heldRead = (
  segments: ReadonlyArray<string>,
  declared: Option.Option<SchemaAST.AST> = Option.none(),
): Node.PathNode =>
  Node.Path({
    segments,
    ast: declared,
    forms: {
      positions: Array.from({ length: segments.length + 1 }, () => 'storage' as const),
      terminal: 'declared',
    },
  })

/**
 * `path` read from `root` in place of its first segment (a goal's `next`
 * read as the state's), a value of the same Schema, each position read as
 * `path` reads it, as a prefixed or lifted read keeps its own: a reroot that
 * dropped `forms` would read every position as storage, and one that dropped
 * `ast` would read what a Schema leaves out or does not declare.
 */
export const rerooted = (path: Node.PathNode, root: string): Node.PathNode =>
  Node.Path({
    segments: [root, ...path.segments.slice(1)],
    ast: path.ast,
    forms: path.forms,
  })

/** A path with an incompatible read can refuse even under a presence test. */
export const isRead = (state: AbstractState, node: Node.Node): boolean =>
  (Node.$is('Path')(node) && state.reads.of(node).declared) ||
  (Node.$is('Lit')(node) && !Node.isRefusal(node.value))

/** Whether `node` evaluates only to a boolean (or null/refusal). */
export const isBooleanNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined || typeof value === 'boolean',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'boolean' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'boolean'))),
      ),
    Call: ({ op, args }) =>
      op.returns === 'boolean' ||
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
    Lit: ({ value }) => value === null || value === undefined || typeof value === 'string',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'text' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'string'))),
      ),
    Call: ({ op, args }) =>
      op.returns === 'text' ||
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

/** Whether `node` evaluates only to a number (or null/refusal). */
export const isNumberNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined || typeof value === 'number',
    Path: path =>
      Option.exists(
        state.fieldOf(path),
        info =>
          info.kind === 'number' ||
          (info.kind === 'literal' &&
            Option.exists(info.literals, lits => lits.every(item => typeof item === 'number'))),
      ),
    Call: ({ op, args }) =>
      op.returns === 'number' ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isNumberNode(state, arg))),
    If: ({ then, otherwise }) => isNumberNode(state, then) && isNumberNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isNumberNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isNumberNode(state, arm) }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'count' || id === 'sum' || id === 'min' || id === 'max',
  })

const LIST_RETURNING_OPS: ReadonlySet<string> = new Set([
  'arr.append',
  'arr.include',
  'arr.exclude',
  'arr.move',
  'arr.with',
  'set.union',
  'set.intersect',
  'set.difference',
]) // state: fixed set of list-returning core op ids

const pathListMembers = (ast: SchemaAST.AST): Option.Option<ReadonlyArray<SchemaAST.AST>> => {
  const absence = absenceOf(ast)
  if (absence.isNestedOption) return Option.none()
  const members = membersDroppingChecks(absence.inner)
  if (members.length === 0) return Option.none()
  return members.every(
    member =>
      SchemaAST.isArrays(member) ||
      Option.isSome(Path.setListOf(member)) ||
      Option.isSome(Path.keyedListOf(member)),
  )
    ? Option.some(members)
    : Option.none()
}

/** Whether `node` evaluates only to a list (array, keyed list, or declared set; or null/refusal). */
export const isListNode = (state: AbstractState, node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => value === null || value === undefined || Array.isArray(value),
    Path: path =>
      Option.exists(state.fieldOf(path), info => Option.isSome(pathListMembers(info.ast))),
    Call: ({ op, args }) =>
      (!Node.isForeign(op) && LIST_RETURNING_OPS.has(op.id)) ||
      (!Node.isForeign(op) &&
        op.id === 'null.coalesce' &&
        args.every(arg => isListNode(state, arg))),
    If: ({ then, otherwise }) => isListNode(state, then) && isListNode(state, otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isListNode(state, arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => isListNode(state, arm) }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'keep' || id === 'patch',
  })

type ScalarSetKind = 'number' | 'string' | 'empty'

const joinScalarSetKind = (
  a: Option.Option<ScalarSetKind>,
  b: Option.Option<ScalarSetKind>,
): Option.Option<ScalarSetKind> => {
  if (Option.isNone(a) || Option.isNone(b)) return Option.none()
  if (a.value === 'empty') return b
  if (b.value === 'empty' || a.value === b.value) return a
  return Option.none()
}

const elementAstScalarKind = (ast: SchemaAST.AST): Option.Option<'number' | 'string'> => {
  const absence = absenceOf(ast)
  if (absence.declaresAbsence || absence.isOption) return Option.none()
  const members = membersDroppingChecks(ast)
  if (members.length === 0) return Option.none()
  const allNumbers = members.every(
    member =>
      isFiniteNumber(member) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'number' &&
        Number.isFinite(member.literal)),
  )
  if (allNumbers) return Option.some('number')
  const allText = members.every(
    member =>
      isText(member) ||
      (SchemaAST.isLiteral(member) &&
        typeof member.literal === 'string' &&
        !hasNul(member.literal)),
  )
  return allText ? Option.some('string') : Option.none()
}

const memberListScalarKind = (member: SchemaAST.AST): Option.Option<ScalarSetKind> => {
  const set = Path.setListOf(member)
  if (Option.isSome(set)) return elementAstScalarKind(set.value.element)
  if (!SchemaAST.isArrays(member)) return Option.none()
  const elems = [...member.elements, ...member.rest]
  if (elems.length === 0) return Option.some('empty')
  return elems.reduce<Option.Option<ScalarSetKind>>(
    (acc, elem) => joinScalarSetKind(acc, elementAstScalarKind(elem)),
    Option.some('empty'),
  )
}

/** Proven homogeneous scalar-set element kind of a list node (`number`, `string`, or `empty`). */
const scalarListKind = (state: AbstractState, node: Node.Node): Option.Option<ScalarSetKind> =>
  Node.$match(node, {
    Lit: ({ value }) => {
      if (!Array.isArray(value)) return Option.none()
      let kind: ScalarSetKind = 'empty'
      for (const item of value) {
        if (typeof item === 'number' && Number.isFinite(item)) {
          if (kind === 'string') return Option.none()
          kind = 'number'
        } else if (typeof item === 'string' && !hasNul(item)) {
          if (kind === 'number') return Option.none()
          kind = 'string'
        } else {
          return Option.none()
        }
      }
      return Option.some(kind)
    },
    Path: path =>
      Option.flatMap(state.fieldOf(path), info =>
        Option.flatMap(pathListMembers(info.ast), members =>
          members.reduce<Option.Option<ScalarSetKind>>(
            (acc, member) => joinScalarSetKind(acc, memberListScalarKind(member)),
            Option.some('empty'),
          ),
        ),
      ),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (
        op.id === 'null.coalesce' ||
        op.id === 'set.union' ||
        op.id === 'set.intersect' ||
        op.id === 'set.difference'
      ) {
        return joinScalarSetKind(scalarListKind(state, args[0]!), scalarListKind(state, args[1]!))
      }
      if (op.id === 'arr.include' || op.id === 'arr.exclude') {
        return joinScalarSetKind(scalarListKind(state, args[0]!), scalarValueKind(state, args[1]!))
      }
      return Option.none()
    },
    If: ({ then, otherwise }) =>
      joinScalarSetKind(scalarListKind(state, then), scalarListKind(state, otherwise)),
    Match: ({ cases, otherwise }) => {
      const arms = [...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]
      if (arms.length === 0) return Option.none()
      return arms.reduce<Option.Option<ScalarSetKind>>(
        (acc, arm) => joinScalarSetKind(acc, scalarListKind(state, arm)),
        Option.some('empty'),
      )
    },
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })

/** Proven scalar set-element kind of a single value (`number` or `string`, finite / NUL-free). */
const scalarValueKind = (
  state: AbstractState,
  node: Node.Node,
): Option.Option<'number' | 'string'> =>
  Node.$match(node, {
    Lit: ({ value }) => {
      if (typeof value === 'number' && Number.isFinite(value)) return Option.some('number' as const)
      if (typeof value === 'string' && !hasNul(value)) return Option.some('string' as const)
      return Option.none()
    },
    Path: path =>
      Option.flatMap(state.fieldOf(path), info => {
        if (info.kind === 'number' && info.finite) return Option.some('number' as const)
        if (info.kind === 'text' && info.nulFree) return Option.some('string' as const)
        if (
          info.kind === 'literal' &&
          Option.isSome(info.literals) &&
          info.literals.value.length > 0
        ) {
          if (info.literals.value.every(v => typeof v === 'number' && Number.isFinite(v))) {
            return Option.some('number' as const)
          }
          if (info.literals.value.every(v => typeof v === 'string' && !hasNul(v))) {
            return Option.some('string' as const)
          }
        }
        return Option.none()
      }),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return Option.none()
      if (op.returns === 'number') return Option.some('number' as const)
      if (op.returns === 'text') return Option.some('string' as const)
      if (op.id === 'null.coalesce') {
        const a = scalarValueKind(state, args[0]!)
        const b = scalarValueKind(state, args[1]!)
        return Option.isSome(a) && Option.isSome(b) && a.value === b.value ? a : Option.none()
      }
      return Option.none()
    },
    If: ({ then, otherwise }) => {
      const a = scalarValueKind(state, then)
      const b = scalarValueKind(state, otherwise)
      return Option.isSome(a) && Option.isSome(b) && a.value === b.value ? a : Option.none()
    },
    Match: ({ cases, otherwise }) => {
      const arms = [...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)]
      if (arms.length === 0) return Option.none()
      const first = scalarValueKind(state, arms[0]!)
      if (Option.isNone(first)) return Option.none()
      return arms.every(arm => Option.exists(scalarValueKind(state, arm), k => k === first.value))
        ? first
        : Option.none()
    },
    Opaque: () => Option.none(),
    Rows: ({ fold: { id } }) =>
      id === 'count' || id === 'sum' || id === 'min' || id === 'max'
        ? Option.some('number' as const)
        : Option.none(),
  })

/** Whether two list nodes are proven to hold compatible scalar set elements. */
export const compatibleScalarLists = (state: AbstractState, a: Node.Node, b: Node.Node): boolean =>
  Option.isSome(joinScalarSetKind(scalarListKind(state, a), scalarListKind(state, b)))

/** Whether a list node and a scalar value node are proven to share one scalar set kind. */
export const compatibleListAndScalar = (
  state: AbstractState,
  list: Node.Node,
  item: Node.Node,
): boolean =>
  Option.isSome(joinScalarSetKind(scalarListKind(state, list), scalarValueKind(state, item)))
