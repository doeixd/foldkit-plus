/**
 * Fact sources and specialization receipts.
 *
 * A `FactSource` lets `Expr.residualize`, `Expr.specialize` and `Expr.judge`
 * shrink a term using facts beyond concrete values (Schema bounds, machine
 * invariants, or a future solver) without the kernel importing `/abstract`
 * or `/prove`. Every fact applied and every foreign claim used is written
 * into the `Receipt`, beside what was left alone and why.
 */
import { Data, Option, type Schema } from 'effect'
import type { Authentic } from '../made.js'
import type * as Node from '../node.js'
import type * as Verdict from '../verdict.js'
import type { ForeignRewriteEvidence } from './lawsForeign.js'
import type {
  ClaimRejection,
  EvidenceAssurance,
  ForeignClaimKind,
  ForeignRewritePolicy,
} from './rewritePolicy.js'

/**
 * Under what run-time condition an assumption holds:
 * - `'decoded'`: the environment was decoded against the Schema (for machine
 *   state, decoded at start and preserved by every step).
 * - `'step-input'`: a transition's input or supplied slice, checked by
 *   `Transition.step` on every step.
 * - `'invariant'`: an explicit predicate assumed to hold of every reachable
 *   environment.
 */
export type AssumptionScope = 'decoded' | 'step-input' | 'invariant'

/** Standard validity condition prose for an `AssumptionScope`. */
export const assumptionCondition = (scope: AssumptionScope): string => {
  switch (scope) {
    case 'decoded':
      return 'holds only on environments decoded against this Schema (for machine state, decoded at start and preserved by every step)'
    case 'step-input':
      return 'checked against this Schema by Transition.step on every step'
    case 'invariant':
      return 'holds only where this invariant evaluates to true on every reachable environment'
  }
}

/**
 * An assumption a specialized residual relies on: the residual equals the
 * authored expression only on environments where every assumption holds.
 */
export type Assumption = Data.TaggedEnum<{
  /** A Schema assumed at `at` (empty segments for the root environment, or a slice prefix). */
  readonly Schema: {
    readonly at: ReadonlyArray<string>
    readonly schema: Schema.Top
    readonly label: Option.Option<string>
    readonly scope: AssumptionScope
    readonly condition: string
  }
  /** An explicit predicate assumed to evaluate to `true`. */
  readonly Invariant: {
    readonly expr: Node.Node
    readonly label: Option.Option<string>
    readonly scope: AssumptionScope
    readonly condition: string
  }
  /** An assumption supplied by a custom fact source outside `/abstract`. */
  readonly External: {
    readonly source: string
    readonly detail: string
    readonly condition: string
  }
}>

export const Assumption = /* @__PURE__ */ Data.taggedEnum<Assumption>()

/**
 * What a `FactSource` proves about a `Match` scrutinee `on` against `cases`:
 * - `Case`: `on` never refuses or holds NUL and always matches `label`.
 * - `Null`: `on` never refuses and always evaluates to `null`.
 * - `Fallback`: `on` never refuses or holds NUL and matches none of `cases`.
 */
export type FactMatch = Data.TaggedEnum<{
  readonly Case: {
    readonly label: string
    readonly evidence: Option.Option<Verdict.ProofEvidence>
  }
  readonly Null: {
    readonly evidence: Option.Option<Verdict.ProofEvidence>
  }
  readonly Fallback: {
    readonly evidence: Option.Option<Verdict.ProofEvidence>
  }
}>

export const FactMatch = /* @__PURE__ */ Data.taggedEnum<FactMatch>()

/** A literal value a `FactSource` proves a term always evaluates to (never null or refused). */
export interface FactConstant {
  readonly value: unknown
  readonly evidence: Option.Option<Verdict.ProofEvidence>
}

/**
 * A source of static facts handed to `Expr.residualize`, `Expr.specialize`,
 * and `Expr.judge` (`Abstract.facts` in `@doeixd/metakit/abstract` builds one
 * from a Schema and stated invariants).
 *
 * Soundness contract: `decide` returns `Verdict.True` only when the node
 * evaluates to `true` (never `false`, `null`, or a `Refusal`) in every
 * environment satisfying `assumptions`, and `Verdict.False` only when it
 * evaluates to `false` (never `true`, `null`, or a `Refusal`) in every such
 * environment. Anything that may be `null`, may refuse, or varies must return
 * `Verdict.Unknown`.
 */
export interface FactSource<in Env = never> {
  /** Contravariant witness tying this fact source to the environment it constrains. */
  readonly _env?: (env: Env) => void
  /** Name of the reader providing facts (e.g. `'abstract'`, `'prove'`). */
  readonly source: string
  /** Default proof evidence attached when `decide` returns `False` (or `True` without per-call evidence). */
  readonly evidence?: Verdict.ProofEvidence | undefined
  /** Assumptions that must hold of any environment on which a residual using these facts runs. */
  readonly assumptions: ReadonlyArray<Assumption>
  /** Decide whether a boolean node is always `true`, always `false`, or `Unknown`. */
  readonly decide: (node: Node.Node) => Verdict.Verdict<never>
  /** Optional: decide which `Match` arm `on` always takes among `cases`. */
  readonly matchCase?: (on: Node.Node, cases: ReadonlyArray<string>) => Option.Option<FactMatch>
  /** Optional: prove that `node` always evaluates to a single literal value (e.g. a one-point interval). */
  readonly constant?: (node: Node.Node) => Option.Option<FactConstant>
  /** Optional: narrow this fact source inside an unresolved `If` arm (`true` for `then`, `false` for `otherwise`). */
  readonly narrow?: (node: Node.Node, truth: boolean) => FactSource<Env>
  /** Optional: extend this fact source with an additional Schema slice; returns `undefined` on slice prefix collision. */
  readonly withSlice?: (
    at: readonly [slice: string],
    schema: Schema.Top,
  ) => FactSource<Env> | undefined
}

/** One fact source or a priority-ordered list (tried in order; only the answering source's assumptions are recorded). */
export type FactSources<Env = never> = FactSource<Env> | ReadonlyArray<FactSource<Env>>

/** What specialization applied beyond concrete evaluation of known literals. */
export type Applied = Data.TaggedEnum<{
  /** A `FactSource` decided a condition, `Match` scrutinee, or constant term. */
  readonly Fact: {
    readonly term: Node.Node
    readonly source: string
    readonly outcome: 'true' | 'false' | 'case' | 'null' | 'fallback' | 'constant'
    readonly value: unknown
    readonly evidence: Option.Option<Verdict.ProofEvidence>
  }
  /** A foreign operation's algebraic claim (`identity`, `absorbing`, `idempotent`, `total`) was applied under `rewritePolicy`. */
  readonly Claim: {
    readonly term: Node.Node
    readonly operation: Node.ForeignOp
    readonly claim: ForeignClaimKind
    readonly assurance: EvidenceAssurance
    readonly evidence: Option.Option<ForeignRewriteEvidence>
  }
}>

export const Applied = /* @__PURE__ */ Data.taggedEnum<Applied>()

/** Why a subterm left in the residual stayed open. */
export type LeftAloneReason =
  | 'missing-env'
  | 'fact-unknown'
  | 'missing-implementation'
  | 'unverified-claim'
  | 'no-schema'
  | 'may-refuse'
  | 'opaque'

/** One subterm left in the residual and why it was not simplified further. */
export interface LeftAlone {
  readonly term: Node.Node
  readonly reason: LeftAloneReason
  readonly detail: string
  readonly obligation: Option.Option<Verdict.Obligation>
}

/**
 * Audit record returned beside the residual `Expr` by `Expr.specialize`:
 * - `assumptions`: every Schema, invariant or external assumption relied on by
 *   an applied fact; the residual equals the authored term only where all hold.
 * - `applied`: every fact and foreign claim applied, with its evidence.
 * - `leftAlone`: every obstacle keeping a subterm of the residual open.
 */
export interface Receipt {
  readonly assumptions: ReadonlyArray<Assumption>
  readonly applied: ReadonlyArray<Applied>
  readonly leftAlone: ReadonlyArray<LeftAlone>
}

/** Internal observer passed by `specializeNode` to `ObservedRewritePolicy`. */
export interface ClaimObserver {
  readonly onClaimApplied: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    assurance: EvidenceAssurance,
    evidence: Option.Option<ForeignRewriteEvidence>,
  ) => void
  readonly onClaimLeftAlone: (
    reason: 'unverified-claim' | 'no-schema' | 'may-refuse',
    detail: string,
  ) => void
}

/** Internal extension implemented by `ops/lawsForeign.ts` policies to report applied and skipped claims. */
export interface ObservedRewritePolicy extends ForeignRewritePolicy {
  readonly rewriteObserved?: <T>(
    this: Authentic<ForeignRewritePolicy>,
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Authentic<Node.ForeignImplementations>,
    observer: ClaimObserver,
  ) => Option.Option<Node.Rewrite<T>>
  readonly callCannotRefuseObserved?: <T>(
    this: Authentic<ForeignRewritePolicy>,
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Authentic<Node.ForeignImplementations>,
    observer: ClaimObserver,
  ) => boolean
  /** Why this policy did not apply `claim` of `op` for the implementation `foreign` binds; `RewritePolicy.diagnose` reads it. */
  readonly diagnose?: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign: Authentic<Node.ForeignImplementations>,
  ) => ClaimRejection
}
