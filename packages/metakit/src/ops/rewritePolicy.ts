/**
 * Rewrite policies: whether a reader answers from a custom operation's
 * declared `claims`, and the code that does. A policy is a value made here and
 * holding its own reader of claims, so `judge` and `residualize` call what the
 * policy holds and import none of it: a page that passes no policy holds no
 * reader of claims.
 */
import { Data, type Option } from 'effect'
import * as Node from '../node.js'
import type { ObservedRewritePolicy } from './factSource.js'
import { askTable, foreignEntry, UNMADE_POLICY } from '../implementationTable.js'
import { type Authentic, isAuthentic } from '../made.js'
import type { MadeHere } from '../foreignImplementation.js'
import {
  ASSURANCE_RANK,
  ForeignRewriteEvidence,
  trusted,
  verified as verifiedBase,
} from './lawsForeign.js'
export { trusted }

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
  readonly [MadeHere]: 'policy'
  /** Whether `op` declares `claim` and this policy lets a reader answer from it, for the implementation `foreign` binds to `op`. */
  readonly applies: (
    this: Authentic<ForeignRewritePolicy>,
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign?: Authentic<Node.ForeignImplementations>,
  ) => boolean
  /**
   * The size-reducing rewrite of a call to `op` some of whose operands are
   * not known, from the `identity`, `absorbing` and `idempotent` claims this
   * policy applies. An operand dropped or returned must be known to lie
   * within its argument Schema.
   */
  readonly rewrite: <T>(
    this: Authentic<ForeignRewritePolicy>,
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Authentic<Node.ForeignImplementations>,
  ) => Option.Option<Node.Rewrite<T>>
  /**
   * Whether an open call to `op` cannot refuse: `foreign` binds it, its
   * `total` claim applies, and every argument cannot refuse and is within
   * its argument Schema (or null, which `applyForeign` handles first).
   */
  readonly callCannotRefuse: <T>(
    this: Authentic<ForeignRewritePolicy>,
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Authentic<Node.ForeignImplementations>,
  ) => boolean
}

/** `policy` with what only this package's readers call. Throws for one this copy did not make. */
const madePolicy = (
  policy: ForeignRewritePolicy,
  caller: string,
): ObservedRewritePolicy & Authentic<ForeignRewritePolicy> => {
  if (!isAuthentic('policy', policy)) throw Node.unmadePart(caller, UNMADE_POLICY)
  return policy
}

/**
 * Whether `op` declares `claim` and `policy` lets a reader answer from it,
 * for the implementation `foreign` binds to `op`: the gate every reader of a
 * claim passes. With no policy, never; throws for a policy or a table this copy did not make.
 */
export const applies = (
  policy: ForeignRewritePolicy | undefined,
  op: Node.ForeignOp,
  claim: ForeignClaimKind,
  foreign?: Node.ForeignImplementations,
): boolean => {
  const table = foreign === undefined ? foreign : askTable(foreign, 'RewritePolicy.applies')
  return (
    policy !== undefined &&
    madePolicy(policy, 'RewritePolicy.applies').applies(op, claim, table) === true
  )
}

/**
 * Permit a claim rewrite only when bound evidence at or above `minAssurance`
 * (default `'tested'`) matches. The policy holds its own `diagnose`, closed
 * over the evidence and minimum it was made with.
 */
export const verified = (
  evidence: ReadonlyArray<ForeignRewriteEvidence>,
  options?: { readonly minAssurance?: EvidenceAssurance },
): ForeignRewritePolicy => {
  const minAssurance = options?.minAssurance ?? 'tested'
  // The caller's list may change after; the policy keeps what it was given.
  const held = evidence.slice()
  return verifiedBase(held, minAssurance, (op, claim, foreign) =>
    diagnoseEvidence(held, minAssurance, op, claim, foreign),
  )
}

/** Why a rewrite policy did not apply a declared claim for a bound implementation. */
export type ClaimRejection = Data.TaggedEnum<{
  readonly NoEvidence: {}
  readonly WrongOperation: { readonly attested: ReadonlyArray<string> }
  readonly WrongDefinition: {}
  readonly WrongImplementation: {}
  readonly MissingClaim: { readonly attested: ReadonlyArray<ForeignClaimKind> }
  readonly InsufficientAssurance: {
    readonly have: EvidenceAssurance
    readonly required: EvidenceAssurance
  }
  readonly StaleEvidence: {}
  readonly PolicyRejected: {}
}>

export const ClaimRejection = /* @__PURE__ */ Data.taggedEnum<ClaimRejection>()

/**
 * Why `policy` did not apply `claim` of `op` for the implementation `foreign`
 * binds to `op`. Called only when `applies(policy, op, claim, foreign)` is
 * false and `foreign` binds `op`.
 */
export const diagnose = (
  policy: ForeignRewritePolicy,
  op: Node.ForeignOp,
  claim: ForeignClaimKind,
  foreign: Node.ForeignImplementations,
): ClaimRejection => {
  const table = askTable(foreign, 'RewritePolicy.diagnose')
  const held = madePolicy(policy, 'RewritePolicy.diagnose')
  return held.diagnose?.(op, claim, table) ?? ClaimRejection.PolicyRejected()
}

/** `diagnose` for a `verified` policy made with `evidence` and `minAssurance`. */
const diagnoseEvidence = (
  evidence: ReadonlyArray<ForeignRewriteEvidence>,
  minAssurance: EvidenceAssurance,
  op: Node.ForeignOp,
  claim: ForeignClaimKind,
  foreign: Authentic<Node.ForeignImplementations>,
): ClaimRejection => {
  const entries = evidence.filter(entry => entry instanceof ForeignRewriteEvidence)
  if (entries.length === 0) return ClaimRejection.NoEvidence()
  const name = Node.foreignName(op)
  const boundImpl = foreignEntry(foreign, name)
  const forOp = entries.filter(entry => entry.descriptor === op)
  if (forOp.length > 0) {
    const forImpl = forOp.filter(entry => entry.implementation === boundImpl)
    if (forImpl.length === 0) return ClaimRejection.WrongImplementation()
    const forClaim = forImpl.filter(entry => entry.claims.has(claim))
    if (forClaim.length === 0) {
      const attested = [...new Set(forImpl.flatMap(entry => [...entry.claims]))]
      return ClaimRejection.MissingClaim({ attested })
    }
    const minRank = ASSURANCE_RANK[minAssurance]
    if (!forClaim.some(entry => ASSURANCE_RANK[entry.assurance] >= minRank)) {
      const best = forClaim.reduce((highest, entry) =>
        ASSURANCE_RANK[entry.assurance] > ASSURANCE_RANK[highest.assurance] ? entry : highest,
      )
      return ClaimRejection.InsufficientAssurance({
        have: best.assurance,
        required: minAssurance,
      })
    }
    return ClaimRejection.StaleEvidence()
  }
  if (entries.some(entry => Node.foreignName(entry.descriptor) === name)) {
    return ClaimRejection.WrongDefinition()
  }
  const attested = [...new Set(entries.map(entry => Node.foreignName(entry.descriptor)))]
  return ClaimRejection.WrongOperation({ attested })
}
