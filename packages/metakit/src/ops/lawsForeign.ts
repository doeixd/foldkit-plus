/**
 * Evidence for a foreign operation's claims, and the two rewrite policies
 * with the reader of claims each holds: what `judge` and `residualize` call
 * through a policy, so only a page that makes one imports this module.
 */
import { parameterOf, validate } from '../operationParameter.js'
import { Option, Result, type Schema } from 'effect'
import type { Counted } from '../comparedCases.js'
import { type Authentic, made } from '../made.js'
import * as Node from '../node.js'
import { freeze } from '../platform.js'
import type { ForeignImplementation, ForeignImplementations } from './eval.js'
import { foreignEntry } from '../implementationTable.js'
import { ownNode } from '../nodeTree.js'
import type { ClaimObserver, ObservedRewritePolicy } from './factSource.js'
import { admitted, admitsNoRefusable } from './admitted.js'
import { astWithin } from './lawsSchema.js'
import { nodeView } from './residualize.js'
import type { EvidenceAssurance, ForeignClaimKind, ForeignRewritePolicy } from './rewritePolicy.js'

/** How strongly each assurance backs a claim; the one rank every reader of evidence compares by. */
export const ASSURANCE_RANK: Readonly<Record<EvidenceAssurance, number>> = {
  claim: 0,
  tested: 1,
  proven: 2,
  builtin: 3,
}

const freezeClaimSnapshot = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map(freezeClaimSnapshot))
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    copy[key] = freezeClaimSnapshot((value as Record<string, unknown>)[key])
  }
  return Object.freeze(copy)
}

const sameClaimValue = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, idx) => sameClaimValue(item, right[idx]))
    )
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  const leftRec = left as Record<string, unknown>
  const rightRec = right as Record<string, unknown>
  return leftKeys.every(
    key => Object.hasOwn(rightRec, key) && sameClaimValue(leftRec[key], rightRec[key]),
  )
}

interface EvidenceRecord {
  readonly descriptor: Node.ForeignOp
  readonly implementation: ForeignImplementation
  readonly assurance: EvidenceAssurance
  readonly claimSnapshots: ReadonlyMap<ForeignClaimKind, unknown>
  readonly dependencies: ReadonlyMap<string, ForeignImplementation | undefined>
}

const EVIDENCE_TOKEN: unique symbol = Symbol('metakit/ForeignRewriteEvidence')

const evidenceRecords = new WeakMap<ForeignRewriteEvidence, EvidenceRecord>() // state: unforgeable record table keyed by genuine ForeignRewriteEvidence instances; dies with each instance.

const inspectEvidence = (value: unknown): EvidenceRecord | undefined =>
  value instanceof ForeignRewriteEvidence ? evidenceRecords.get(value) : undefined

/**
 * Opaque evidence authorizing algebraic rewrites for a specific foreign
 * operation descriptor bound to a specific JS implementation function.
 * Only `attestClaims` creates it, for a claim whose equation held; rebinding
 * the operation or any binding it was checked through, or changing the
 * claim, invalidates it.
 */
export class ForeignRewriteEvidence {
  /** Makes the type nominal: a structural object with these fields is not evidence. */
  declare private readonly nominal: never
  readonly descriptor: Node.ForeignOp
  readonly implementation: ForeignImplementation
  readonly claims: ReadonlySet<ForeignClaimKind>
  readonly assurance: EvidenceAssurance

  constructor(
    token: typeof EVIDENCE_TOKEN,
    record: EvidenceRecord,
    claims: ReadonlySet<ForeignClaimKind>,
  ) {
    if (token !== EVIDENCE_TOKEN) {
      throw new Error(
        '[metakit] ForeignRewriteEvidence cannot be constructed directly; obtain evidence from attestClaims or Conformance.checkOperation.',
      )
    }
    this.descriptor = record.descriptor
    this.implementation = record.implementation
    this.claims = claims
    this.assurance = record.assurance
    Object.freeze(this)
    evidenceRecords.set(this, record)
  }
}

/** A claim that held, with the count that shows each part of it was compared. */
export interface HeldClaim {
  readonly claim: ForeignClaimKind
  readonly counted: Counted<string>
}

/**
 * Seal the claim values an equation was checked against and every binding it
 * ran through. Only `attestClaims` (`ops/lawEquations.ts`) calls it.
 */
export const issueForeignEvidence = (
  descriptor: Node.ForeignOp,
  implementation: ForeignImplementation,
  checked: Readonly<Record<ForeignClaimKind, unknown>>,
  held: ReadonlyArray<HeldClaim>,
  foreign: ForeignImplementations,
  mayCall: ReadonlyArray<string>,
): ForeignRewriteEvidence => {
  const snapshots = new Map<ForeignClaimKind, unknown>()
  for (const { claim } of held) snapshots.set(claim, freezeClaimSnapshot(checked[claim]))
  const dependencies = new Map<string, ForeignImplementation | undefined>()
  for (const key of mayCall) dependencies.set(key, undefined)
  for (const [key, impl] of Object.entries(foreign)) dependencies.set(key, impl)
  return new ForeignRewriteEvidence(
    EVIDENCE_TOKEN,
    {
      descriptor,
      implementation,
      assurance: 'tested',
      claimSnapshots: snapshots,
      dependencies,
    },
    new Set(snapshots.keys()),
  )
}

const dependenciesMatch = (
  dependencies: ReadonlyMap<string, ForeignImplementation | undefined>,
  foreign: Authentic<ForeignImplementations> | undefined,
): boolean => {
  if (dependencies.size === 0) return true
  if (foreign === undefined) return false
  for (const [depKey, expected] of dependencies) {
    const actual = foreignEntry(foreign, depKey)
    if (actual !== expected) return false
  }
  return true
}

interface PermittedClaim {
  readonly assurance: EvidenceAssurance
  readonly evidence: Option.Option<ForeignRewriteEvidence>
}

/**
 * What a policy decides: whether a reader may answer from `op`'s `claim` for
 * `boundImpl`, the implementation `foreign` binds to `op`, with its assurance
 * and matching evidence (none for `trusted`).
 */
type Permits = (
  op: Node.ForeignOp,
  boundImpl: object | undefined,
  claim: ForeignClaimKind,
  foreign: Authentic<ForeignImplementations> | undefined,
) => Option.Option<PermittedClaim>

/** `verified`'s decision: evidence issued for this descriptor, implementation, claim value and bindings. */
const permitsByEvidence =
  (evidence: ReadonlyArray<ForeignRewriteEvidence>, minAssurance: EvidenceAssurance): Permits =>
  (op, boundImpl, claim, foreign) => {
    if (boundImpl === undefined) return Option.none()
    const minRank = ASSURANCE_RANK[minAssurance]
    const currentClaim = op.claims?.[claim]
    if (currentClaim === undefined) return Option.none()
    for (const raw of evidence) {
      const entry = inspectEvidence(raw)
      if (entry === undefined) continue
      if (
        entry.descriptor === op &&
        entry.implementation === boundImpl &&
        entry.claimSnapshots.has(claim) &&
        ASSURANCE_RANK[entry.assurance] >= minRank &&
        sameClaimValue(currentClaim, entry.claimSnapshots.get(claim)) &&
        dependenciesMatch(entry.dependencies, foreign)
      ) {
        return Option.some({ assurance: entry.assurance, evidence: Option.some(raw) })
      }
    }
    return Option.none()
  }

const boundTo = (
  op: Node.ForeignOp,
  foreign: Authentic<ForeignImplementations> | undefined,
): object | undefined => foreignEntry(foreign, Node.foreignName(op))

const valueWithinSchema = <T>(
  view: Node.View<T>,
  target: Schema.Top | undefined,
  guard: Node.ForeignSchemaCheck | undefined,
  operand: T,
  allowNull: boolean,
): boolean => {
  if (target === undefined || guard === undefined) return false
  const check = parameterOf(guard)
  const known = view.known(operand)
  if (Option.isSome(known)) {
    if (known.value === null) return allowNull
    return !Node.isRefusal(known.value) && check.is(known.value)
  }
  if (Result.isFailure(check.prepare)) return false
  const ast = view.ast === undefined ? Option.none() : view.ast(operand)
  return Option.exists(ast, source => astWithin(source, target.ast, check.is, allowNull))
}

const operandWithinSchema = <T>(
  view: Node.View<T>,
  op: Node.ForeignOp,
  operand: T,
  index: number,
  allowNull: boolean,
): boolean => valueWithinSchema(view, op.args?.[index], op.checkArgs?.[index], operand, allowNull)

/**
 * Whether every one of `args` is known, from its value or its Schema, to be
 * within `op`'s argument Schema at its position (or null for a strict
 * operation, which `applyForeign` handles before `checkArgs`): where `op`'s
 * `total` claim applies, the call then refuses only where an argument does.
 */
const argsWithinSchemas = <T>(
  view: Node.View<T>,
  op: Node.ForeignOp,
  args: ReadonlyArray<T>,
): boolean =>
  op.args !== undefined &&
  op.checkArgs !== undefined &&
  args.length === op.args.length &&
  args.every((arg, i) => operandWithinSchema(view, op, arg, i, op.nulls === 'strict'))

/**
 * Size-reducing rewrites for a declared custom operation (`ForeignOp`) from
 * its `claims`: `identity`, `absorbing` and `idempotent`. An operand dropped
 * or returned must be statically known to lie within the argument Schema (or
 * null for a strict operation's `identity`/`idempotent`), and for `absorbing`
 * must also be known not to be refused.
 *
 * Each claim is read only where `permits` allows it for the implementation
 * `foreign` binds to `op`.
 */
const rewriteForeign = <T>(
  view: Node.View<T>,
  op: Node.ForeignOp,
  args: ReadonlyArray<T>,
  permits: Permits,
  foreign: Authentic<ForeignImplementations>,
  observer?: ClaimObserver,
): Option.Option<Node.Rewrite<T>> => {
  const boundImpl = boundTo(op, foreign)
  const { claims, args: argSchemas, checkArgs } = op
  if (claims === undefined) return Option.none()
  const opName = Node.foreignName(op)
  if (argSchemas === undefined || checkArgs === undefined) {
    if (
      observer !== undefined &&
      (claims.identity !== undefined ||
        claims.absorbing !== undefined ||
        claims.idempotent === true)
    ) {
      observer.onClaimLeftAlone(
        'no-schema',
        `${opName}: declared claims require argument Schemas on the operation`,
      )
    }
    return Option.none()
  }

  const isLit = (operand: T, expected: unknown): boolean =>
    Option.exists(
      view.known(operand),
      value => Object.is(value, expected) || (value === 0 && expected === 0),
    )

  const withinSchema = (operand: T, index: number, allowNull: boolean): boolean =>
    operandWithinSchema(view, op, operand, index, allowNull)

  const strict = op.nulls === 'strict'

  if (args.length === 1 && claims.idempotent === true) {
    const inner = view.unary(args[0]!)
    if (inner !== undefined && inner.id === opName) {
      const permitted = permits(op, boundImpl, 'idempotent', foreign)
      if (Option.isNone(permitted)) {
        observer?.onClaimLeftAlone(
          'unverified-claim',
          `${opName}: claim "idempotent" is not permitted by rewritePolicy`,
        )
      } else if (!withinSchema(args[0]!, 0, strict)) {
        observer?.onClaimLeftAlone(
          'no-schema',
          `${opName}: claim "idempotent" needs a Schema on operand 0 within its argument Schema`,
        )
      } else {
        observer?.onClaimApplied(
          op,
          'idempotent',
          permitted.value.assurance,
          permitted.value.evidence,
        )
        return Option.some({ operand: args[0]! })
      }
    }
  }

  if (args.length === 2) {
    const left = args[0]!
    const right = args[1]!

    if (claims.absorbing !== undefined) {
      const { value, result, side } = claims.absorbing
      const tryAbsorb = (operand: T, index: number): Option.Option<Node.Rewrite<T>> => {
        const permitted = permits(op, boundImpl, 'absorbing', foreign)
        if (Option.isNone(permitted)) {
          observer?.onClaimLeftAlone(
            'unverified-claim',
            `${opName}: claim "absorbing" is not permitted by rewritePolicy`,
          )
          return Option.none()
        }
        if (!withinSchema(operand, index, false)) {
          observer?.onClaimLeftAlone(
            'no-schema',
            `${opName}: claim "absorbing" needs a Schema on operand ${index} within its argument Schema`,
          )
          return Option.none()
        }
        if (!view.cannotRefuse(operand)) {
          observer?.onClaimLeftAlone(
            'may-refuse',
            `${opName}: claim "absorbing" cannot drop operand ${index} because it may refuse`,
          )
          return Option.none()
        }
        observer?.onClaimApplied(
          op,
          'absorbing',
          permitted.value.assurance,
          permitted.value.evidence,
        )
        return Option.some({ value: result })
      }
      if ((side === 'left' || side === 'both') && isLit(left, value)) {
        const hit = tryAbsorb(right, 1)
        if (Option.isSome(hit)) return hit
      }
      if ((side === 'right' || side === 'both') && isLit(right, value)) {
        const hit = tryAbsorb(left, 0)
        if (Option.isSome(hit)) return hit
      }
    }

    // Returning an operand bare skips `applyForeign`'s non-finite, NUL, and result-Schema checks;
    // any refusal from evaluating the operand itself is still preserved when it is returned.
    const returnedDirectly = (operand: T): boolean => {
      if (op.result === undefined || op.checkResult === undefined) return false
      const known = view.known(operand)
      if (Option.isSome(known)) {
        if (known.value === null) return strict
        return admitted(known.value) && Result.isSuccess(validate(op.checkResult, known.value))
      }
      const ast = view.ast === undefined ? Option.none() : view.ast(operand)
      return Option.exists(
        ast,
        source =>
          admitsNoRefusable(source) &&
          astWithin(
            source,
            op.result!.ast,
            value => Result.isSuccess(validate(op.checkResult!, value)),
            strict,
          ),
      )
    }

    if (claims.identity !== undefined) {
      const { value, side } = claims.identity
      const tryIdentity = (operand: T, index: number): Option.Option<Node.Rewrite<T>> => {
        const permitted = permits(op, boundImpl, 'identity', foreign)
        if (Option.isNone(permitted)) {
          observer?.onClaimLeftAlone(
            'unverified-claim',
            `${opName}: claim "identity" is not permitted by rewritePolicy`,
          )
          return Option.none()
        }
        if (!withinSchema(operand, index, strict) || !returnedDirectly(operand)) {
          observer?.onClaimLeftAlone(
            'no-schema',
            `${opName}: claim "identity" needs a Schema on operand ${index} within its argument and result Schemas`,
          )
          return Option.none()
        }
        observer?.onClaimApplied(
          op,
          'identity',
          permitted.value.assurance,
          permitted.value.evidence,
        )
        return Option.some({ operand })
      }
      if ((side === 'left' || side === 'both') && isLit(left, value)) {
        const hit = tryIdentity(right, 1)
        if (Option.isSome(hit)) return hit
      }
      if ((side === 'right' || side === 'both') && isLit(right, value)) {
        const hit = tryIdentity(left, 0)
        if (Option.isSome(hit)) return hit
      }
    }

    if (claims.idempotent === true && view.same(left, right)) {
      const permitted = permits(op, boundImpl, 'idempotent', foreign)
      if (Option.isNone(permitted)) {
        observer?.onClaimLeftAlone(
          'unverified-claim',
          `${opName}: claim "idempotent" is not permitted by rewritePolicy`,
        )
      } else if (
        !withinSchema(left, 0, strict) ||
        !withinSchema(right, 1, strict) ||
        !returnedDirectly(left)
      ) {
        observer?.onClaimLeftAlone(
          'no-schema',
          `${opName}: claim "idempotent" needs a Schema on both operands within its argument and result Schemas`,
        )
      } else {
        observer?.onClaimApplied(
          op,
          'idempotent',
          permitted.value.assurance,
          permitted.value.evidence,
        )
        return Option.some({ operand: left })
      }
    }
  }

  return Option.none()
}

/** A policy deciding by `permits`, holding the readers of claims that decision gates. */
const policyOf = (
  permits: Permits,
  diagnose?: ObservedRewritePolicy['diagnose'],
): ObservedRewritePolicy => {
  const applies = (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign?: Authentic<ForeignImplementations>,
  ): boolean =>
    op.claims?.[claim] !== undefined &&
    Option.isSome(permits(op, boundTo(op, foreign), claim, foreign))
  const totalCheck = <T>(
    view: Node.View<T>,
    op: Node.ForeignOp,
    args: ReadonlyArray<T>,
    foreign: Authentic<ForeignImplementations>,
    observer?: ClaimObserver,
  ): boolean => {
    const boundImpl = boundTo(op, foreign)
    if (boundImpl === undefined || op.claims?.total !== true) return false
    const permitted = permits(op, boundImpl, 'total', foreign)
    if (Option.isNone(permitted)) return false
    if (!argsWithinSchemas(view, op, args) || !args.every(arg => view.cannotRefuse(arg))) {
      return false
    }
    observer?.onClaimApplied(op, 'total', permitted.value.assurance, permitted.value.evidence)
    return true
  }
  const policy: Omit<ObservedRewritePolicy, typeof Node.MadeHere> = {
    applies,
    rewrite: (view, op, args, foreign) => rewriteForeign(view, op, args, permits, foreign),
    rewriteObserved: (view, op, args, foreign, observer) =>
      rewriteForeign(view, op, args, permits, foreign, observer),
    callCannotRefuse: (view, op, args, foreign) => totalCheck(view, op, args, foreign),
    callCannotRefuseObserved: (view, op, args, foreign, observer) =>
      totalCheck(view, op, args, foreign, observer),
    ...(diagnose === undefined ? {} : { diagnose }),
  }
  // cast: this is the one place a policy is made, and the record says so.
  return made('policy', policy as ObservedRewritePolicy)
}

/**
 * Trust declared claims on any bound foreign operation without evidence. A
 * claim that is false of the implementation gives wrong answers from every
 * reader; use `verified` to have claims checked.
 */
export const trusted: ForeignRewritePolicy = /* @__PURE__ */ policyOf((op, _impl, claim) =>
  op.claims?.[claim] !== undefined
    ? Option.some({ assurance: 'claim', evidence: Option.none() })
    : Option.none(),
)

/** Permit a claim rewrite only when bound evidence at or above `minAssurance` matches; `diagnose` says why one was not. */
export const verified = (
  evidence: ReadonlyArray<ForeignRewriteEvidence>,
  minAssurance: EvidenceAssurance,
  diagnose: ObservedRewritePolicy['diagnose'],
): ForeignRewritePolicy => policyOf(permitsByEvidence(evidence, minAssurance), diagnose)

/**
 * Whether each of `args` is known, from its value or its Schema, to be within
 * `op`'s argument Schema at its position (or null): where `op`'s `total`
 * claim applies, a call of it then refuses only where an argument does.
 */
export const foreignArgsWithin = (op: Node.ForeignOp, args: ReadonlyArray<Node.Node>): boolean =>
  argsWithinSchemas(nodeView, op, args)
