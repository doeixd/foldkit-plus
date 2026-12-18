/**
 * Unified 7-state `ClaimStatus` (`Tested | Proven | Refuted | Unknown |
 * Unsupported | Trusted | Unimplemented`) and static + evidence-merged
 * `obligations` aggregation for `@doeixd/metakit/tooling`.
 */
import { Data, Match, Option } from 'effect'
import type { ReadinessTarget } from './languageReadiness.js'
import * as Node from './node.js'
import { cmpId, readinessForEntry } from './toolingAnalysis.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionInfo,
  DefinitionKind,
  SourceOrigin,
  ToolingDiagnostic,
} from './toolingDefinitions.js'
import type { AnyRef } from './kitRef.js'
import type * as Verdict from './verdict.js'

/** An unverified obligation attached to a `ClaimStatus.Unknown` record. */
export type ClaimObligation =
  | Verdict.Obligation
  | { readonly kind: 'prove'; readonly detail: string }

/** Unified 7-state verification & readiness status across all MetaKit readers. */
export type ClaimStatus = Data.TaggedEnum<{
  /** Verified by executing authored, recorded, or generated histories/samples. */
  readonly Tested: {
    readonly histories: ReadonlyArray<string>
    readonly seeds: ReadonlyArray<number>
    readonly passed: boolean
    readonly detail: Option.Option<string>
  }
  /** Formally proven by Tier 3 (Interval/Zone) or Tier 4 (Z3) prover. */
  readonly Proven: {
    readonly tier: Verdict.ProofTier
    readonly solver: Option.Option<Verdict.SolverEvidence>
    readonly reused: boolean
    readonly assumptions: ReadonlyArray<Verdict.AssumedFact>
  }
  /** Formally refuted with a Schema-scrubbed counterexample witness. */
  readonly Refuted: {
    /** Pre-scrubbed through `redactedJson(schema)` at construction; never holds raw `Redacted` values. */
    readonly witness: Option.Option<Readonly<Record<string, unknown>>>
    /** Rebuilt from scrubbed witness JSON; never forwarded raw from `witnessReport.reproducer`. */
    readonly reproducer: Option.Option<string>
    readonly violated: ReadonlyArray<string>
  }
  /** Static reader could not decide (timeout, unmodelled feature, not-yet-verified, or allowed unknown). */
  readonly Unknown: {
    readonly reason: string
    readonly obligation: Option.Option<ClaimObligation>
    readonly allowedReason: Option.Option<string>
  }
  /** Refused by a specific lowering/execution target (e.g. `sql:postgres`, `z3`, `js`). */
  readonly Unsupported: {
    readonly target: string
    readonly path: string
    readonly detail: string
  }
  /** Accepted without proof by explicit trust boundary (Opaque, Prove.assume, FallbackOp, Policy.allRows, primitive op). */
  readonly Trusted: {
    readonly by: string
    readonly reason: string
  }
  /** Body-less `TransitionContract` with no indexed implementing `Transition` yet. */
  readonly Unimplemented: {
    readonly detail: string
  }
}>
export const ClaimStatus = /* @__PURE__ */ Data.taggedEnum<ClaimStatus>()

/** One named claim and its `ClaimStatus` for an indexed definition. */
export interface ObligationClaim {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly claim: string
  readonly status: ClaimStatus
  readonly origin: Option.Option<SourceOrigin>
}

/** Per-status tallies across an `ObligationsReport`. */
export type ClaimStatusCounts = Readonly<Record<ClaimStatus['_tag'], number>>

/** Unified obligations report over indexed definitions and optional evidence records. */
export interface ObligationsReport {
  readonly claims: ReadonlyArray<ObligationClaim>
  readonly counts: ClaimStatusCounts
}

/** Result of a `verify` run (produced by `@doeixd/metakit/tooling/verify`, formatted by `formatVerify`). */
export interface VerifyReport {
  readonly ok: boolean
  readonly timedOut: boolean
  readonly durationMs: number
  readonly diagnostics: ReadonlyArray<ToolingDiagnostic>
  readonly obligations: ObligationsReport
}

/** Options for `SemanticIndex.obligations` and `Tooling.obligations`. */
export interface ObligationsOptions {
  readonly ref?: AnyRef
  readonly id?: DeclarationId
  readonly target?: ReadinessTarget
  readonly targets?: ReadonlyArray<ReadinessTarget>
  /**
   * Verified or cached claim records combined with the static obligations by
   * `(id, claim)`: a negative answer outranks every positive one, and
   * otherwise the strongest evidence stands, whatever the records' order.
   */
  readonly evidence?: ReadonlyArray<ObligationClaim>
}

/** Human-readable name for a `ReadinessTarget`. */
export const formatReadinessTarget = (target: ReadinessTarget): string =>
  Match.valueTags(target, {
    portable: () => 'portable',
    js: () => 'js',
    sql: ({ dialect }) => `sql:${dialect}`,
    z3: () => 'z3',
    profile: ({ id }) => `profile:${id}`,
  })

/** Count claims across all 7 `ClaimStatus` states. */
export const countClaimStatuses = (claims: ReadonlyArray<ObligationClaim>): ClaimStatusCounts => {
  const counts: Record<ClaimStatus['_tag'], number> = {
    Tested: 0,
    Proven: 0,
    Refuted: 0,
    Unknown: 0,
    Unsupported: 0,
    Trusted: 0,
    Unimplemented: 0,
  }
  for (const { status } of claims) {
    counts[status._tag] += 1
  }
  return counts
}

/**
 * What a status says about its claim, and how strongly: a `negative` answer
 * (a counterexample, a failed run, no body, a target's refusal; graver ranks
 * higher), an `open` one (`Unknown`, which is no evidence; one a run may not
 * leave open ranks higher), or positive `evidence` (stronger ranks higher).
 * Both rules below read this one table.
 */
interface Standing {
  readonly kind: 'negative' | 'open' | 'evidence'
  readonly rank: number
}

const negative = (rank: number): Standing => ({ kind: 'negative', rank })
const open = (rank: number): Standing => ({ kind: 'open', rank })
const evidence = (rank: number): Standing => ({ kind: 'evidence', rank })

const standing = (status: ClaimStatus): Standing =>
  ClaimStatus.$match(status, {
    Refuted: () => negative(3),
    Tested: ({ passed }) => (passed ? evidence(1) : negative(2)),
    Unimplemented: () => negative(1),
    Unsupported: () => negative(0),
    Proven: () => evidence(2),
    Trusted: () => evidence(0),
    Unknown: ({ allowedReason }) => open(Option.isNone(allowedReason) ? 1 : 0),
  })

/**
 * How one rule reads `standing`: which kind wins over which, and whether
 * stronger evidence wins (answers for one claim) or weaker (parts of a whole).
 * A negative answer wins in both, and of two open ones the one a run may not
 * leave open.
 */
interface Reading {
  readonly kinds: Readonly<Record<Standing['kind'], number>>
  readonly evidence: 1 | -1
}

const forOneClaim: Reading = { kinds: { negative: 2, evidence: 1, open: 0 }, evidence: 1 }
const forEveryPart: Reading = { kinds: { negative: 2, open: 1, evidence: 0 }, evidence: -1 }

/** Positive where `a` wins over `b` under `reading`, zero where they stand equal. */
const compare = (reading: Reading, a: ClaimStatus, b: ClaimStatus): number => {
  const sa = standing(a)
  const sb = standing(b)
  if (sa.kind !== sb.kind) return reading.kinds[sa.kind] - reading.kinds[sb.kind]
  return (sa.rank - sb.rank) * (sa.kind === 'evidence' ? reading.evidence : 1)
}

/**
 * The record a claim is reported with, given the one held so far and another
 * answer for the same claim: a negative answer over any other, then the
 * strongest evidence, then an `Unknown`, so a refutation is never superseded
 * by a pass, whichever arrives first (#854). Of two that stand equal, `next`,
 * so a run's answer replaces a static `Unknown`.
 */
const combineEvidence = (held: ObligationClaim, next: ObligationClaim): ObligationClaim =>
  compare(forOneClaim, next.status, held.status) >= 0 ? next : held

/**
 * The status of a claim that holds only where each of two parts holds (a
 * contract with several implementing transitions): a negative answer over any
 * other, then an `Unknown`, then the weakest evidence, so the whole is never
 * reported more established than its least part, whatever the parts' order.
 */
export const conjoinClaimStatus = (a: ClaimStatus, b: ClaimStatus): ClaimStatus =>
  compare(forEveryPart, b, a) > 0 ? b : a

const collectTargets = (options?: ObligationsOptions): ReadonlyArray<ReadinessTarget> => {
  const list: Array<ReadinessTarget> = []
  if (options?.target !== undefined) list.push(options.target)
  if (options?.targets !== undefined) list.push(...options.targets)
  return list
}

const compareClaims = (a: ObligationClaim, b: ObligationClaim): number =>
  cmpId(a.id, b.id) || cmpId(a.claim, b.claim)

/**
 * Pure aggregator for `index.obligations(options)`: derives static 7-state
 * claims for `selected` definitions, suppresses `Unimplemented` when a
 * `TransitionContract` is implemented (emitting `Unknown('not-yet-verified')`
 * until `verify` runs), and combines any provided `evidence` claims with them
 * by `(id, claim)` through `combineEvidence`.
 */
export const buildObligationsReport = (params: {
  readonly selected: ReadonlyArray<DefinitionInfo>
  readonly rawById: ReadonlyMap<DeclarationId, DefinitionEntry>
  readonly implementsContractIds: ReadonlySet<DeclarationId>
  readonly options?: ObligationsOptions | undefined
}): ObligationsReport => {
  const { selected, rawById, implementsContractIds, options } = params
  const targets = collectTargets(options)
  const selectedIds = new Set(selected.map(s => s.id))
  const byKey = new Map<string, ObligationClaim>()

  const put = (claim: ObligationClaim): void => {
    const key = `${claim.id}\0${claim.claim}`
    const held = byKey.get(key)
    byKey.set(key, held === undefined ? claim : combineEvidence(held, claim))
  }

  for (const info of selected) {
    const raw = rawById.get(info.id)!

    if (info.kind === 'transition-spec') {
      if (!implementsContractIds.has(info.id)) {
        put({
          id: info.id,
          kind: info.kind,
          claim: 'contract:implements',
          status: ClaimStatus.Unimplemented({
            detail: 'transition contract has no implementing transition',
          }),
          origin: info.origin,
        })
      } else {
        put({
          id: info.id,
          kind: info.kind,
          claim: 'contract:implements',
          status: ClaimStatus.Unknown({
            reason: 'not-yet-verified',
            obligation: Option.some({ kind: 'prove', detail: 'contract:implements' }),
            allowedReason: Option.none(),
          }),
          origin: info.origin,
        })
      }
    }

    if (!info.portable) {
      const trustedBy = Match.value(raw).pipe(
        Match.tag('Kept', () => 'FallbackOp'),
        Match.orElse(() => 'Opaque'),
      )
      put({
        id: info.id,
        kind: info.kind,
        claim: 'portability',
        status: ClaimStatus.Trusted({
          by: trustedBy,
          reason: `declaration "${info.id}" is outside the portable subset (opaque, fallback, or non-portable literal)`,
        }),
        origin: info.origin,
      })
    }

    if (raw._tag === 'Operation' && raw.operation.definition === undefined) {
      put({
        id: info.id,
        kind: info.kind,
        claim: 'operation:primitive',
        status: ClaimStatus.Trusted({
          by: 'Operation.define',
          reason: `primitive operation "${Node.foreignName(raw.operation)}" has an opaque host body`,
        }),
        origin: info.origin,
      })
    }

    if (raw._tag === 'Policy') {
      for (const d of raw.policy.disclosures) {
        put({
          id: info.id,
          kind: info.kind,
          claim: `policy:disclosure:${d.rule}:${d.relation}`,
          status: ClaimStatus.Trusted({
            by: 'Policy.allRows',
            reason: d.disclosure,
          }),
          origin: info.origin,
        })
      }
    }

    for (const target of targets) {
      const targetName = formatReadinessTarget(target)
      const ready = readinessForEntry(raw, target)
      for (const u of ready.unsupportedNodes) {
        put({
          id: info.id,
          kind: info.kind,
          claim: `target:${targetName}:${u.path}`,
          status: ClaimStatus.Unsupported({
            target: targetName,
            path: u.path,
            detail: u.detail,
          }),
          origin: info.origin,
        })
      }
    }
  }

  if (options?.evidence !== undefined) {
    for (const record of options.evidence) {
      if (selectedIds.has(record.id)) {
        put(record)
      }
    }
  }

  const claims = [...byKey.values()].sort(compareClaims)
  return {
    claims,
    counts: countClaimStatuses(claims),
  }
}
