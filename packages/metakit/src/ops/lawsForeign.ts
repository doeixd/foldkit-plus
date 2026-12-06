/**
 * Evidence for a foreign operation's claims, and the two rewrite policies
 * with the reader of claims each holds: what `judge` and `residualize` call
 * through a policy, so only a page that makes one imports this module.
 */
import { Option, type Schema } from 'effect'
import * as Node from '../node.js'
import type { ForeignImplementation, ForeignImplementations } from './eval.js'
import { admitted, admitsNoRefusable } from './kind.js'
import { astWithin } from './lawsSchema.js'
import { nodeView } from './residualize.js'
import type { EvidenceAssurance, ForeignClaimKind, ForeignRewritePolicy } from './rewritePolicy.js'

const ASSURANCE_RANK: Readonly<Record<EvidenceAssurance, number>> = {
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

/** Where an instance keeps its record; only an instance this copy's constructor made has it. */
const EVIDENCE_RECORD: unique symbol = Symbol('metakit/ForeignRewriteEvidence.record')

const inspectEvidence = (value: unknown): EvidenceRecord | undefined =>
  value instanceof ForeignRewriteEvidence && Object.hasOwn(value, EVIDENCE_RECORD)
    ? (Reflect.get(value, EVIDENCE_RECORD) as EvidenceRecord)
    : undefined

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
    Object.defineProperty(this, EVIDENCE_RECORD, { value: record })
    this.descriptor = record.descriptor
    this.implementation = record.implementation
    this.claims = claims
    this.assurance = record.assurance
    Object.freeze(this)
  }
}

/**
 * Seal the claim values an equation was checked against and every binding it
 * ran through. Only `attestClaims` (`ops/lawEquations.ts`) calls it.
 */
export const issueForeignEvidence = (
  descriptor: Node.ForeignOp,
  implementation: ForeignImplementation,
  checked: Readonly<Record<ForeignClaimKind, unknown>>,
  held: ReadonlyArray<ForeignClaimKind>,
  foreign: ForeignImplementations,
  mayCall: ReadonlyArray<string>,
): ForeignRewriteEvidence => {
  const snapshots = new Map<ForeignClaimKind, unknown>()
  for (const claim of held) snapshots.set(claim, freezeClaimSnapshot(checked[claim]))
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
  foreign: ForeignImplementations | undefined,
): boolean => {
  if (dependencies.size === 0) return true
  if (foreign === undefined) return false
  for (const [depKey, expected] of dependencies) {
    const actual = Object.hasOwn(foreign, depKey) ? foreign[depKey] : undefined
    if (actual !== expected) return false
  }
  return true
}

/**
 * What a policy decides: whether a reader may answer from `op`'s `claim` for
 * `boundImpl`, the implementation `foreign` binds to `op`.
 */
type Permits = (
  op: Node.ForeignOp,
  boundImpl: ForeignImplementation | undefined,
  claim: ForeignClaimKind,
  foreign: ForeignImplementations | undefined,
) => boolean

/** `verified`'s decision: evidence issued for this descriptor, implementation, claim value and bindings. */
const permitsByEvidence =
  (evidence: ReadonlyArray<ForeignRewriteEvidence>, minAssurance: EvidenceAssurance): Permits =>
  (op, boundImpl, claim, foreign) => {
    if (boundImpl === undefined) return false
    const minRank = ASSURANCE_RANK[minAssurance]
    const currentClaim = op.claims?.[claim]
    if (currentClaim === undefined) return false
    return evidence.some(raw => {
      const entry = inspectEvidence(raw)
      if (entry === undefined) return false
      return (
        entry.descriptor === op &&
        entry.implementation === boundImpl &&
        entry.claimSnapshots.has(claim) &&
        ASSURANCE_RANK[entry.assurance] >= minRank &&
        sameClaimValue(currentClaim, entry.claimSnapshots.get(claim)) &&
        dependenciesMatch(entry.dependencies, foreign)
      )
    })
  }

const boundTo = (
  op: Node.ForeignOp,
  foreign: ForeignImplementations | undefined,
): ForeignImplementation | undefined => {
  const key = Node.foreignName(op)
  return foreign !== undefined && Object.hasOwn(foreign, key) ? foreign[key] : undefined
}

const valueWithinSchema = <T>(
  view: Node.View<T>,
  target: Schema.Top | undefined,
  check: Node.ForeignSchemaCheck | undefined,
  operand: T,
  allowNull: boolean,
): boolean => {
  if (target === undefined || check === undefined) return false
  const known = view.known(operand)
  if (Option.isSome(known)) {
    if (known.value === null) return allowNull
    return !Node.isRefusal(known.value) && check.is(known.value)
  }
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
  foreign: ForeignImplementations,
): Option.Option<Node.Rewrite<T>> => {
  const boundImpl = boundTo(op, foreign)
  const { claims, args: argSchemas, checkArgs } = op
  if (claims === undefined || argSchemas === undefined || checkArgs === undefined) {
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

  if (
    args.length === 1 &&
    claims.idempotent === true &&
    permits(op, boundImpl, 'idempotent', foreign)
  ) {
    const inner = view.unary(args[0]!)
    if (
      inner !== undefined &&
      inner.id === Node.foreignName(op) &&
      withinSchema(args[0]!, 0, strict)
    ) {
      return Option.some({ operand: args[0]! })
    }
  }

  if (args.length === 2) {
    const left = args[0]!
    const right = args[1]!

    if (claims.absorbing !== undefined && permits(op, boundImpl, 'absorbing', foreign)) {
      const { value, result, side } = claims.absorbing
      const drops = (operand: T, index: number): boolean =>
        view.cannotRefuse(operand) && withinSchema(operand, index, false)
      if ((side === 'left' || side === 'both') && isLit(left, value) && drops(right, 1)) {
        return Option.some({ value: result })
      }
      if ((side === 'right' || side === 'both') && isLit(right, value) && drops(left, 0)) {
        return Option.some({ value: result })
      }
    }

    // Returning an operand bare skips `applyForeign`'s non-finite, NUL, and result-Schema checks;
    // any refusal from evaluating the operand itself is still preserved when it is returned.
    const returnedDirectly = (operand: T): boolean => {
      if (op.result === undefined || op.checkResult === undefined) return false
      const known = view.known(operand)
      if (Option.isSome(known)) {
        if (known.value === null) return strict
        return admitted(known.value) && op.checkResult.is(known.value)
      }
      const ast = view.ast === undefined ? Option.none() : view.ast(operand)
      return Option.exists(
        ast,
        source =>
          admitsNoRefusable(source) &&
          astWithin(source, op.result!.ast, op.checkResult!.is, strict),
      )
    }

    if (claims.identity !== undefined && permits(op, boundImpl, 'identity', foreign)) {
      const { value, side } = claims.identity
      if (
        (side === 'left' || side === 'both') &&
        isLit(left, value) &&
        withinSchema(right, 1, strict) &&
        returnedDirectly(right)
      ) {
        return Option.some({ operand: right })
      }
      if (
        (side === 'right' || side === 'both') &&
        isLit(right, value) &&
        withinSchema(left, 0, strict) &&
        returnedDirectly(left)
      ) {
        return Option.some({ operand: left })
      }
    }

    if (
      claims.idempotent === true &&
      permits(op, boundImpl, 'idempotent', foreign) &&
      view.same(left, right) &&
      withinSchema(left, 0, strict) &&
      withinSchema(right, 1, strict) &&
      returnedDirectly(left)
    ) {
      return Option.some({ operand: left })
    }
  }

  return Option.none()
}

/** A policy deciding by `permits`, holding the readers of claims that decision gates. */
const policyOf = (permits: Permits): ForeignRewritePolicy => {
  const applies = (
    op: Node.ForeignOp,
    claim: ForeignClaimKind,
    foreign?: ForeignImplementations,
  ): boolean =>
    op.claims?.[claim] !== undefined && permits(op, boundTo(op, foreign), claim, foreign)
  return {
    applies,
    rewrite: (view, op, args, foreign) => rewriteForeign(view, op, args, permits, foreign),
    callCannotRefuse: (view, op, args, foreign) =>
      Object.hasOwn(foreign, Node.foreignName(op)) &&
      applies(op, 'total', foreign) &&
      argsWithinSchemas(view, op, args) &&
      args.every(arg => view.cannotRefuse(arg)),
  }
}

/**
 * Trust declared claims on any bound foreign operation without evidence. A
 * claim that is false of the implementation gives wrong answers from every
 * reader; use `verified` to have claims checked.
 */
export const trusted: ForeignRewritePolicy = /* @__PURE__ */ policyOf(() => true)

/** Permit a claim rewrite only when bound evidence at or above `minAssurance` (default `'tested'`) matches. */
export const verified = (
  evidence: ReadonlyArray<ForeignRewriteEvidence>,
  options?: { readonly minAssurance?: EvidenceAssurance },
): ForeignRewritePolicy => policyOf(permitsByEvidence(evidence, options?.minAssurance ?? 'tested'))

/**
 * Whether each of `args` is known, from its value or its Schema, to be within
 * `op`'s argument Schema at its position (or null): where `op`'s `total`
 * claim applies, a call of it then refuses only where an argument does.
 */
export const foreignArgsWithin = (op: Node.ForeignOp, args: ReadonlyArray<Node.Node>): boolean =>
  argsWithinSchemas(nodeView, op, args)
