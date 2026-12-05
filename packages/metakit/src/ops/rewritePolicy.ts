/**
 * Rewrite policies: whether a reader answers from a custom operation's
 * declared `claims`, and the code that does. A policy is a value made here and
 * holding its own reader of claims, so `judge` and `residualize` call what the
 * policy holds and import none of it: a page that passes no policy holds no
 * reader of claims (W12 item 41 part c, rule 27).
 */
import type { Option } from 'effect'
import type * as Node from '../node.js'
export { trusted, verified } from './lawsForeign.js'

/** Assurance level backing a foreign algebraic claim rewrite. */
export type EvidenceAssurance = 'claim' | 'tested' | 'proven' | 'builtin'

/** Foreign algebraic claim kinds a `ForeignRewritePolicy` gates. */
export type ForeignClaimKind =
  | 'identity'
  | 'absorbing'
  | 'idempotent'
  | 'total'
  | 'commutative'
  | 'associative'
  | 'invertible'
  | 'monotone'

/**
 * Trust policy controlling whether a reader answers from a foreign
 * operation's declared `claims`: the rewrites of `residualize` and `judge`,
 * `Transition.can`, `Pairs.commutes` and `Pairs.idempotent`, the
 * checker's bounds from a `monotone` claim, and what reorders or inverts a
 * `reduce` fold.
 *
 * - Absent (`undefined`): applies no claim.
 * - `Expr.RewritePolicy.trusted`: applies declared `op.claims` without
 *   checking them. A claim that is false of the implementation then gives
 *   wrong answers from every reader above; use `verified` to have claims
 *   checked.
 * - `Expr.RewritePolicy.verified(evidence, { minAssurance? })`: applies a claim
 *   only when `evidence` holds a genuine `ForeignRewriteEvidence` instance
 *   matching the exact operation descriptor, bound implementation, current
 *   claim value, recorded dependency bindings, and claim at or above
 *   `minAssurance` (default `'tested'`). Without it the call is kept as it was
 *   (`Unknown` in `judge`).
 *
 * The readers hold no code of their own for claims: they call the policy's
 * members, so the code that reads claims is on a page only where a policy is.
 */
export interface ForeignRewritePolicy {
  /** Whether `op` declares `claim` and this policy lets a reader answer from it, for the implementation `foreign` binds to `op`. */
  readonly applies: (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign?: Node.ForeignImplementations,
  ) => boolean
  /**
   * The size-reducing rewrite of a call to `op` some of whose operands are
   * not known, from the `identity`, `absorbing` and `idempotent` claims this
   * policy applies. An operand dropped or returned must be known to lie
   * within its argument Schema.
   */
  readonly rewrite: <T>(
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Node.ForeignImplementations,
  ) => Option.Option<Node.Rewrite<T>>
  /**
   * Whether an open call to `op` cannot refuse: `foreign` binds it, its
   * `total` claim applies, and every argument cannot refuse and is within
   * its argument Schema (or null, which `applyForeign` handles first).
   */
  readonly callCannotRefuse: <T>(
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Node.ForeignImplementations,
  ) => boolean
}

/**
 * Whether `op` declares `claim` and `policy` lets a reader answer from it,
 * for the implementation `foreign` binds to `op`: the gate every reader of a
 * claim passes. With no policy, never.
 */
export const applies = (
  policy: ForeignRewritePolicy | undefined,
  op: Node.ForeignOp,
  claim: ForeignClaimKind,
  foreign?: Node.ForeignImplementations,
): boolean => policy !== undefined && policy.applies(op, claim, foreign)
