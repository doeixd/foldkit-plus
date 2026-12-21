/**
 * Why a boolean term has the verdict it has on what is known: the smallest
 * parts of it that decide it, each with the value it has and the places it
 * read. A tool asks for it to say why a control is disabled or why a Message
 * was refused (`qty < stock`, read `qty = 2` and `stock = 2`). Nothing a step
 * runs imports this module, so a step computes none of it and a page that
 * never asks keeps none of it.
 *
 * It reads a term through its connectives as evaluation does: a conjunction
 * is decided by its false parts, a disjunction by its true ones, a refusal by
 * the refused parts, null by the null ones, and a term left open by the open
 * ones; a choice by the arm it takes, or by its condition where that arm is a
 * literal or the condition is not known. An `any` over a keyed list whose
 * test pins the key (as `Machine.each` asks a row's guard) is read in the one
 * row the key finds, the other rows failing on their key. Anything else is a
 * part as a whole.
 */
import { Option } from 'effect'
import { checkReaderOptions, type CheckedReaderOptions } from './copyWalk.js'
import type * as Expr from './expr.js'
import {
  scrubOption,
  withholdDerived,
  withholdRefusal,
  type EnvAstRoots,
} from './guardExplainRedact.js'
import {
  once,
  pathAst,
  pinnedRow,
  placeOf,
  readsIn,
  readsSecret,
  type Reading,
  type Scope,
  type Settle,
} from './guardExplainReadings.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { matchArm } from './ops/eval.js'
import { Settled, judgeNode, settleNode } from './ops/judge.js'
import type { Expr as Expression } from './path.js'
import type { Transition, TransitionEnv } from './transitionShape.js'
import { admits, type Check } from './valueCheck.js'
import * as Verdict from './verdict.js'

export type { Reading } from './guardExplainReadings.js'

/**
 * A part of the term that decides its verdict: the subterm, what it
 * evaluates to on what is known (a value, null or a `Node.Refusal`; none where
 * it is left open), and each place it read. A part read in a row of a keyed
 * list reads that row's element, and its places name the row by its key
 * (`Graph.Dynamic.Key`).
 */
export interface Part<Env> {
  readonly term: Expression<Env, unknown>
  readonly value: Option.Option<unknown>
  readonly reads: ReadonlyArray<Reading>
}

/** A verdict, as `Expr.judge` gives it, with the parts that decide it. */
export interface Explanation<Env> {
  readonly verdict: Verdict.Verdict<Node.Refusal>
  readonly parts: ReadonlyArray<Part<Env>>
}

/** Why an input field failed in a wire-safe `PublicRefusal`. */
export type InputIssueReason = 'invalid' | 'guard' | 'refused'

/**
 * One failing input field in a wire-safe `PublicRefusal`: the path inside
 * `input`, a fixed reason tag, and any author-declared public label
 * (`Transition.label`). Never carries state places, supplied places, raw
 * expression terms, or runtime values.
 */
export interface InputIssue {
  readonly field: ReadonlyArray<string>
  readonly reason: InputIssueReason
  readonly label: Option.Option<string>
}

/** High-level outcome of `Transition.refusal`. */
export type PublicOutcome = 'allowed' | 'refused' | 'unknown'

/**
 * Wire-safe refusal projection for a client (`Transition.refusal`). Safe to
 * send over HTTP: carries only failing input field paths with fixed reason
 * tags and author-declared public labels (`Transition.label`). Never carries
 * any value read from state or supplied, any place in state or supplied, any
 * raw expression term, or any runtime evaluation detail.
 */
export interface PublicRefusal {
  readonly outcome: PublicOutcome
  readonly fields: ReadonlyArray<InputIssue>
  readonly labels: ReadonlyArray<string>
}

interface LabeledPart<Env> {
  readonly part: Part<Env>
  readonly label: Option.Option<string>
  /** True only when the failing part and every enclosing branch/row selection read `input` exclusively. */
  readonly inputOnly: boolean
}

/** True if `node` reads any place outside `input` (state, supplied, or an opaque term with unknown reads). */
const hasNonInputRead = (node: Node.Node, scope: Scope): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: path =>
      Option.match(placeOf(path, scope), {
        onNone: () => false,
        onSome: place => place[0] !== 'input',
      }),
    Call: ({ args }) => args.some(arg => hasNonInputRead(arg, scope)),
    If: ({ cond, then, otherwise }) =>
      [cond, then, otherwise].some(part => hasNonInputRead(part, scope)),
    Match: ({ on, cases, otherwise }) =>
      hasNonInputRead(on, scope) ||
      cases.some(([, arm]) => hasNonInputRead(arm, scope)) ||
      Option.exists(otherwise, arm => hasNonInputRead(arm, scope)),
    // A declared footprint doesn't restrict what the callback can read from its environment.
    Opaque: () => true,
    Rows: rows =>
      Node.RowsOver.$is('Related')(rows.over) ||
      hasNonInputRead(Node.rowsSource(rows.over), scope) ||
      Node.rowsBody(rows).some(part => hasNonInputRead(part, scope)),
  })

const sameOutcome = (left: Option.Option<unknown>, right: Option.Option<unknown>): boolean =>
  Option.isNone(left)
    ? Option.isNone(right)
    : Option.isSome(right) &&
      (left.value === right.value || (Node.isRefusal(left.value) && Node.isRefusal(right.value)))

/**
 * The parts of a connective that decide `result`, the connective's value:
 * the refused ones of a refusal, those equal to `decisive` (false for `and`,
 * true for `or`) where it is the result, the null ones of null, every part
 * where none was decisive, and the open ones where it is left open.
 */
const deciding = (
  result: Option.Option<unknown>,
  values: ReadonlyArray<Option.Option<unknown>>,
  decisive: boolean,
): ReadonlyArray<number> => {
  const indices = values.map((_, index) => index)
  const where = (test: (held: unknown) => boolean) =>
    indices.filter(index => Option.exists(values[index]!, test))
  if (Option.isNone(result)) return indices.filter(index => Option.isNone(values[index]!))
  const held = result.value
  if (Node.isRefusal(held)) return where(Node.isRefusal)
  if (held === decisive || held === null) return where(each => each === held)
  if (held === !decisive) return indices
  return []
}

const explainLabeledNode = <Env>(
  node: Node.Node,
  env: unknown,
  scope: Scope,
  settle: Settle,
  enclosing: Option.Option<string>,
  roots: Option.Option<EnvAstRoots>,
  dependsOnNonInput: boolean,
  failure = false,
): ReadonlyArray<LabeledPart<Env>> => {
  const label = node.label !== undefined ? Option.some(node.label) : enclosing
  const value = settle(node, env)
  const whole = (): ReadonlyArray<LabeledPart<Env>> => {
    const reads = once(readsIn(node, env, scope, settle, roots))
    const nodeAst = Option.flatMap(roots, schemas =>
      Node.$is('Path')(node)
        ? Option.flatMap(placeOf(node, scope), place => pathAst(node, schemas, place))
        : Option.none(),
    )
    const inputOnly =
      !dependsOnNonInput &&
      !hasNonInputRead(node, scope) &&
      reads.length > 0 &&
      reads.every(reading => reading.place[0] === 'input')
    const shown = Option.match(roots, {
      onNone: () => value,
      onSome: schemas =>
        // A bare path's Schema says which of its value is secret; any other term's value
        // may be text derived from a secret, so it is withheld whole.
        Node.$is('Path')(node) && Option.isSome(nodeAst)
          ? scrubOption(value, nodeAst)
          : readsSecret(node, scope, schemas)
            ? Option.map(value, withholdDerived)
            : scrubOption(value, Option.none()),
    })
    return [
      {
        part: {
          term: wrap<Env, unknown>(node),
          value: shown,
          reads,
        },
        label,
        inputOnly,
      },
    ]
  }
  const each = (
    nodes: ReadonlyArray<Node.Node>,
    branchNonInput = dependsOnNonInput,
    branchFailure = failure,
  ): ReadonlyArray<LabeledPart<Env>> =>
    nodes.flatMap(part =>
      explainLabeledNode<Env>(
        part,
        env,
        scope,
        settle,
        label,
        roots,
        branchNonInput,
        branchFailure,
      ),
    )
  /** A literal arm decides nothing: the choice is decided by what chose it. */
  const arm = (taken: Node.Node, chooser: Node.Node): ReadonlyArray<LabeledPart<Env>> =>
    Node.$is('Lit')(taken)
      ? each([chooser], dependsOnNonInput || hasNonInputRead(chooser, scope))
      : each([taken], dependsOnNonInput || hasNonInputRead(chooser, scope))

  return Node.$match(node, {
    Call: ({ op, args }) => {
      if (op.id === 'bool.not' && args.length === 1) return each(args, dependsOnNonInput, !failure)
      if (op.id !== 'bool.and' && op.id !== 'bool.or') return whole()
      const decisive = op.id === 'bool.or'
      const values = args.map(arg => settle(arg, env))
      // A private operand's evaluation refusal must not hide an independent input issue.
      const inspectIndependentFailures =
        Option.isNone(roots) && decisive === failure && Option.exists(value, Node.isRefusal)
      const chosen = inspectIndependentFailures
        ? args.filter((_, index) =>
            Option.exists(values[index]!, held => held === decisive || Node.isRefusal(held)),
          )
        : deciding(value, values, decisive).map(index => args[index]!)
      // A law may decide a connective no single part does (`x and x`): it is a part whole.
      if (chosen.length === 0) return whole()
      // Only a decisive outcome (`false` for `and`, `true` for `or`) lets each chosen
      // branch fail independently of its siblings; otherwise (`or` failing, `and`
      // holding inside `not`, or `null`/refusal), a non-input sibling taints the branch.
      const branchNonInput =
        dependsOnNonInput ||
        (!inspectIndependentFailures &&
          (decisive !== failure || !Option.contains(value, decisive)) &&
          args.some(arg => hasNonInputRead(arg, scope)))
      return each(chosen, branchNonInput)
    },
    If: branch => {
      // A condition that is not a boolean (open, null, refused) decides the choice itself.
      const cond = settle(branch.cond, env)
      if (Option.contains(cond, true)) return arm(branch.then, branch.cond)
      if (Option.contains(cond, false)) return arm(branch.otherwise, branch.cond)
      return each([branch.cond], dependsOnNonInput || hasNonInputRead(branch.cond, scope))
    },
    Match: match =>
      Option.match(settle(match.on, env), {
        onNone: () => each([match.on], dependsOnNonInput || hasNonInputRead(match.on, scope)),
        onSome: on => {
          const taken = matchArm(match, on)
          return 'arm' in taken
            ? arm(taken.arm, match.on)
            : each([match.on], dependsOnNonInput || hasNonInputRead(match.on, scope))
        },
      }),
    Rows: rows =>
      Option.getOrElse(
        // The row's answer must be the fold's, or another row decides it too.
        Option.map(
          pinnedRow(rows, env, scope, settle, roots),
          ({ test, rowEnv, rowScope, pinValue }) =>
            sameOutcome(settle(test, rowEnv), value)
              ? explainLabeledNode<Env>(
                  test,
                  rowEnv,
                  rowScope,
                  settle,
                  label,
                  roots,
                  dependsOnNonInput ||
                    Node.RowsOver.$is('Related')(rows.over) ||
                    hasNonInputRead(Node.rowsSource(rows.over), scope) ||
                    hasNonInputRead(pinValue, scope) ||
                    hasNonInputRead(test, rowScope),
                  failure,
                )
              : whole(),
        ),
        whole,
      ),
    Lit: whole,
    Path: whole,
    Opaque: whole,
  })
}

type Resolved = Extract<CheckedReaderOptions, { readonly ok: true }>

/**
 * `node`'s verdict, its refusal without a detail where `node` reads a secret:
 * the detail may quote the value refused, and which part refused is not known
 * from the verdict alone.
 */
const verdictShown = (
  node: Node.Node,
  partialEnv: unknown,
  opts: Resolved,
  roots: EnvAstRoots,
): Verdict.Verdict<Node.Refusal> => {
  const verdict = judgeNode(node, partialEnv, opts.foreign, opts.rewritePolicy)
  return Verdict.match(verdict, {
    True: () => verdict,
    Unknown: () => verdict,
    False: ({ witness }) =>
      Option.isSome(witness) && readsSecret(node, new Map(), roots)
        ? Verdict.False(Option.some(withholdRefusal(witness.value)))
        : verdict,
  })
}

const settlerOf =
  (opts: Resolved): Settle =>
  (node, env) =>
    Settled.$match(settleNode(node, env, opts.foreign, opts.rewritePolicy), {
      Known: ({ value }) => Option.some(value),
      Open: () => Option.none(),
    })

const explainWith = <Env>(
  node: Node.Node,
  partialEnv: unknown,
  options: Expr.ReaderOptions | undefined,
  roots: EnvAstRoots,
): Explanation<Env> => {
  const opts = checkReaderOptions(options)
  if (!opts.ok) {
    const { message, option } = opts.problem
    return {
      verdict: Verdict.Unknown(message, Option.some({ kind: 'unsupported', detail: option })),
      parts: [],
    }
  }
  return {
    verdict: verdictShown(node, partialEnv, opts, roots),
    parts: explainLabeledNode<Env>(
      node,
      partialEnv,
      new Map(),
      settlerOf(opts),
      Option.none(),
      Option.some(roots),
      false,
    ).map(e => e.part),
  }
}

/**
 * Why `expr` has the verdict `Expr.judge` gives it on `partialEnv`: that
 * verdict, and the smallest parts of `expr` that decide it, each with its
 * value and the places it read. For a false verdict, the false parts; for a
 * refused one, the refused parts; for `Unknown`, the parts left open; for a
 * true one, the parts that make it hold.
 */
export const explain = <Env>(
  expr: Expression<Env, boolean | null>,
  partialEnv: NoInfer<Expr.PartialEnv<Env>>,
  options?: Expr.ReaderOptions,
): Explanation<Env> => explainWith<Env>(expr.node, partialEnv, options, {})

const transitionRoots = <S, I, E, Sup>(t: Transition<S, I, E, Sup>): EnvAstRoots => ({
  state: Option.map(t.stateSchema, s => s.ast),
  input: Option.map(t.inputSchema, s => s.ast),
  supplied: Option.map(t.suppliedSchema, s => s.ast),
})

/**
 * Developer explanation of why `transition`'s guard has the verdict
 * `Transition.can` gives it on `partial`: give it the state and input of a
 * refused step for devtools or local diagnostics, or a partial state to ask
 * why a control is disabled or pending. Values at `Schema.Redacted` paths and
 * Effect `Redacted` values are replaced with `{ _tag: 'Redacted' }`, raw text
 * at such a path included. A part whose term reads a place holding a
 * `Schema.Redacted` and is not a bare path shows only a boolean or null as it
 * is, anything else as `{ _tag: 'Redacted' }`; a refusal from such a term,
 * the verdict's among them, keeps its reason and place and drops its detail.
 *
 * The returned `Explanation` carries raw terms, places, and other values
 * read from `state` and `supplied`. Send `Transition.refusal` to clients.
 */
export const explainGuard = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): Explanation<TransitionEnv<State, Input, Supplied>> =>
  explainWith(transition.when.node, partial, options, transitionRoots(transition))

/** Collect every failing field path of `value` against `check`, without quoting any runtime value. */
const failedInputFields = (
  check: Check,
  value: unknown,
  prefix: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> => {
  if (check._tag !== 'Struct') return [prefix]
  const { fields } = check
  if (fields.length === 0) return admits(check, value) ? [] : [prefix]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [prefix]
  const record = value as Readonly<Record<string, unknown>>
  const failed: Array<ReadonlyArray<string>> = []
  for (const field of fields) {
    const next = [...prefix, field.name]
    if (!Object.hasOwn(value, field.name)) {
      if (!field.optional) failed.push(next)
      continue
    }
    if (!admits(field.check, record[field.name])) {
      failed.push(...failedInputFields(field.check, record[field.name], next))
    }
  }
  return failed.length > 0 ? failed : [prefix]
}

/**
 * Wire-safe public refusal for a client (**for the wire**; use `Transition.explain`
 * only for devtools and local diagnostics).
 *
 * Reports only:
 * - `outcome`: `'refused'`, `'allowed'`, or `'unknown'`
 * - `fields`: failing input field paths (without the leading `'input'` segment),
 *   a fixed reason tag (`'invalid'`, `'guard'`, `'refused'`), and any
 *   author-declared public label (`Transition.label`). A guard clause that
 *   depends on state or supplied values needs a label to report an input field.
 * - `labels`: unique author-declared public labels from failing guard clauses
 *
 * Never carries any value read from `state` or `supplied`, any place in `state`
 * or `supplied`, any raw expression term, or any runtime evaluation detail.
 */
const emptyRefusal = (outcome: PublicOutcome): PublicRefusal => ({
  outcome,
  fields: [],
  labels: [],
})

export const refusalGuard = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): PublicRefusal => {
  const opts = checkReaderOptions(options)
  if (!opts.ok) return emptyRefusal('unknown')
  const isObj = partial !== null && typeof partial === 'object'
  if (isObj && 'input' in partial && partial.input !== undefined) {
    if (!admits(transition.accepts.input, partial.input)) {
      return {
        outcome: 'refused',
        fields: failedInputFields(transition.accepts.input, partial.input, []).map(field => ({
          field,
          reason: 'invalid' as const,
          label: Option.none(),
        })),
        labels: [],
      }
    }
  }
  if (isObj && 'supplied' in partial && partial.supplied !== undefined) {
    if (!admits(transition.accepts.supplied, partial.supplied)) {
      return emptyRefusal('refused')
    }
  }
  const verdict = judgeNode(transition.when.node, partial, opts.foreign, opts.rewritePolicy)
  return Verdict.match(verdict, {
    True: () => emptyRefusal('allowed'),
    Unknown: () => emptyRefusal('unknown'),
    False: (): PublicRefusal => {
      const decided = explainLabeledNode<TransitionEnv<State, Input, Supplied>>(
        transition.when.node,
        partial,
        new Map(),
        settlerOf(opts),
        Option.none(),
        Option.none(),
        false,
      )
      const fields: Array<InputIssue> = []
      const labels: Array<string> = []
      const seenFields = new Set<string>()
      const seenLabels = new Set<string>()
      for (const { part, label, inputOnly } of decided) {
        const reason: InputIssueReason = Option.exists(part.value, Node.isRefusal)
          ? 'refused'
          : 'guard'
        if (Option.isSome(label) && !seenLabels.has(label.value)) {
          seenLabels.add(label.value)
          labels.push(label.value)
        }
        if (!inputOnly && Option.isNone(label)) continue
        for (const reading of part.reads) {
          if (reading.place[0] !== 'input') continue
          const field = reading.place
            .slice(1)
            .filter((segment): segment is string => typeof segment === 'string')
          const key = `${JSON.stringify(field)}|${reason}|${Option.match(label, { onNone: () => '', onSome: text => `:${text}` })}`
          if (seenFields.has(key)) continue
          seenFields.add(key)
          fields.push({ field, reason, label })
        }
      }
      return { outcome: 'refused' as const, fields, labels }
    },
  })
}
