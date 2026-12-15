/**
 * Pure human-readable text and clean `--json` formatters for `@doeixd/metakit/tooling`,
 * with defense-in-depth recursive sanitization replacing any runtime `Redacted`
 * value with `{ _id: 'metakit/Redacted' }`, encoding `Option` as `T | null`,
 * `RelationKind` as `kind.name`, `BigInt` as string, and breaking circular references.
 */
import { Match, Option, Redacted } from 'effect'
import { isRef } from './kitRef.js'
import {
  ContractSummary,
  type ContextEdge,
  type ContextFact,
  type ContextReport,
} from './toolingContext.js'
import type { DeclarationId, DefinitionKind, ToolingDiagnostic } from './toolingDefinitions.js'
import type { ManifestDiff } from './toolingDiff.js'
import {
  ClaimStatus,
  type ObligationClaim,
  type ObligationsReport,
  type VerifyReport,
} from './toolingObligations.js'
import { Certainty } from './toolingRelations.js'

/** Marker written in place of any runtime `Effect.Redacted` value. */
export const REDACTED_MARKER = { _id: 'metakit/Redacted' } as const

/** Formatting options shared across all pure formatters. */
export interface FormatOptions {
  /** Emit clean machine-readable JSON instead of human-readable text. */
  readonly json?: boolean
}

/** Structural shape of a semantic change direction (matches `Prove.ChangeDirection` without importing `prove/`). */
export interface FormattableDirection {
  readonly _tag: 'Equal' | 'Weaker' | 'Stronger' | 'Incomparable' | 'Unknown'
  readonly reason?: string
}

/** Structural shape of one entry's semantic direction (matches `Prove.EntryDirection`). */
export interface FormattableEntryDirection {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly direction: FormattableDirection
  readonly details: Readonly<Record<string, FormattableDirection>>
}

/** Structural shape of `Prove.DiffDirectionReport` accepted by `formatDiff`. */
export interface FormattableDiffReport {
  readonly diff: ManifestDiff
  readonly directions: ReadonlyArray<FormattableEntryDirection>
}

/** Input accepted by `formatDiff`: either a pure `ManifestDiff` or a `DiffDirectionReport`. */
export type FormattableDiff = ManifestDiff | FormattableDiffReport

const sanitizeInner = (value: unknown, active: WeakSet<object>): unknown => {
  if (value === null || value === undefined) return value
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'bigint':
      return value.toString()
    case 'symbol':
    case 'function':
      return String(value)
    default:
      break
  }

  if (Redacted.isRedacted(value)) return REDACTED_MARKER
  if (Option.isOption(value)) {
    return Option.isSome(value) ? sanitizeInner(value.value, active) : null
  }
  if (isRef(value)) return value.name
  if (value instanceof Date) return value.toISOString()

  const obj = value as object
  if (active.has(obj)) return '[Circular]'
  active.add(obj)
  try {
    if (Array.isArray(obj)) {
      return obj.map(item => {
        const sanitized = sanitizeInner(item, active)
        return sanitized === undefined ? null : sanitized
      })
    }
    if (obj instanceof Set) {
      const out: Array<unknown> = []
      for (const item of obj) {
        const sanitized = sanitizeInner(item, active)
        out.push(sanitized === undefined ? null : sanitized)
      }
      return out
    }
    if (obj instanceof Map) {
      const out: Array<readonly [unknown, unknown]> = []
      for (const [k, v] of obj.entries()) {
        out.push([sanitizeInner(k, active), sanitizeInner(v, active)])
      }
      return out
    }
    const record: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      const sanitized = sanitizeInner(v, active)
      if (sanitized !== undefined) record[k] = sanitized
    }
    return record
  } finally {
    active.delete(obj)
  }
}

/**
 * Recursively sanitize an arbitrary value for safe JSON/text output:
 * scrubs runtime `Redacted` values to `{ _id: 'metakit/Redacted' }`, encodes
 * `Option` as `T | null`, `Kit.Ref` as `ref.name`, `BigInt` as decimal string,
 * and replaces circular references with `'[Circular]'`.
 */
export const sanitizeForJson = (value: unknown): unknown => sanitizeInner(value, new WeakSet())

/** Serialize `value` to JSON exclusively through `sanitizeForJson`. */
export const safeJsonStringify = (value: unknown, indent = 2): string =>
  JSON.stringify(sanitizeForJson(value), null, indent)

const formatCertaintyText = (c: Certainty): string =>
  Certainty.$match(c, {
    Exact: () => 'Exact',
    May: () => 'May',
    Unknown: ({ reason }) => `Unknown(${reason})`,
  })

const formatCertaintyJson = (c: Certainty): Record<string, unknown> =>
  Certainty.$match(c, {
    Exact: () => ({ _tag: 'Exact' }),
    May: () => ({ _tag: 'May' }),
    Unknown: ({ reason }) => ({ _tag: 'Unknown', reason }),
  })

const formatEdgeJson = (edge: ContextEdge): Record<string, unknown> => ({
  id: edge.id,
  kind: Option.getOrNull(edge.kind),
  relation: edge.relation.name,
  certainty: formatCertaintyJson(edge.certainty),
  resolved: edge.resolved,
  detail: Option.getOrNull(edge.detail),
})

const formatFactJson = (fact: ContextFact): Record<string, unknown> => ({
  relation: fact.relation.name,
  target: fact.target,
  certainty: formatCertaintyJson(fact.certainty),
  detail: Option.getOrNull(fact.detail),
})

const formatDiagnosticJson = (d: ToolingDiagnostic): Record<string, unknown> => ({
  code: d.code,
  severity: d.severity,
  id: d.id,
  message: d.message,
  origin: Option.getOrNull(d.origin),
})

const formatContractSummaryText = (summary: ContractSummary): ReadonlyArray<string> =>
  ContractSummary.$match(summary, {
    Expr: s => [
      `  portable: ${String(s.portable)}`,
      `  coreOps: ${s.requiredCoreOps.join(', ') || '(none)'}`,
      `  foreignOps: ${s.requiredForeignOps.join(', ') || '(none)'}`,
    ],
    Transition: s => [
      `  guard: ${s.hasGuard ? 'yes' : 'no'}, ensures: ${s.hasEnsures ? 'yes' : 'no'}`,
      `  writes: ${s.writes.join(', ') || '(none)'}`,
      `  emits: ${s.emits.join(', ') || '(none)'}`,
      ...(Option.isSome(s.implements) ? [`  implements: ${s.implements.value}`] : []),
    ],
    TransitionContract: s => [
      `  requires: ${s.requiresCount}, ensures: ${s.ensuresCount}`,
      `  emits: ${Option.match(s.emits, { onNone: () => '(unconstrained)', onSome: tags => tags.join(', ') || '(none)' })}`,
      `  implementedBy: ${s.implementedBy.join(', ') || '(none)'}`,
    ],
    Fn: s => [
      `  where: ${s.whereCount}, obligations: ${s.obligationsCount}, ensures: ${s.ensuresCount}`,
    ],
    Operation: s => [
      `  op: ${s.opName} (${s.derived ? 'derived' : 'primitive'}, nulls: ${s.nulls})`,
      `  claims: ${s.claims.join(', ') || '(none)'}`,
    ],
    Machine: s => [
      `  arms: ${s.arms.join(', ') || '(none)'}`,
      `  states: ${s.hasStates ? 'yes' : 'no'}`,
    ],
    Migration: s => [`  guard: ${s.hasGuard ? 'yes' : 'no'}`],
    Relation: s => [
      `  name: ${s.name} (${s.typed ? 'typed' : 'legacy'})`,
      ...(Option.isSome(s.by) && Option.isSome(s.key)
        ? [`  by: ${s.by.value} -> key: ${s.key.value}`]
        : []),
    ],
    Policy: s => [
      `  always: ${s.always.join(', ') || '(none)'}`,
      `  rules: ${s.rules.join(', ') || '(none)'}`,
      `  disclosures: ${s.disclosures.length}`,
    ],
    Kept: s => [
      `  variant: ${s.variant}, operators: ${s.operatorCount}, fallback: ${s.hasFallback ? 'yes' : 'no'}`,
      ...(Option.isSome(s.fold) ? [`  fold: ${s.fold.value}`] : []),
    ],
    Language: s => [
      `  families: ${s.families.join(', ') || '(none)'} (${s.operationCount} operations)`,
    ],
  })

const formatClaimStatusJson = (status: ClaimStatus): Record<string, unknown> =>
  ClaimStatus.$match(status, {
    Tested: s => ({
      _tag: 'Tested',
      histories: s.histories,
      seeds: s.seeds,
      passed: s.passed,
      detail: Option.getOrNull(s.detail),
    }),
    Proven: s => ({
      _tag: 'Proven',
      tier: s.tier,
      solver: Option.getOrNull(s.solver),
      reused: s.reused,
      assumptions: s.assumptions,
    }),
    Refuted: s => ({
      _tag: 'Refuted',
      witness: Option.match(s.witness, {
        onNone: () => null,
        onSome: w => sanitizeForJson(w),
      }),
      reproducer: Option.getOrNull(s.reproducer),
      violated: s.violated,
    }),
    Unknown: s => ({
      _tag: 'Unknown',
      reason: s.reason,
      obligation: Option.getOrNull(s.obligation),
      allowedReason: Option.getOrNull(s.allowedReason),
    }),
    Unsupported: s => ({
      _tag: 'Unsupported',
      target: s.target,
      path: s.path,
      detail: s.detail,
    }),
    Trusted: s => ({
      _tag: 'Trusted',
      by: s.by,
      reason: s.reason,
    }),
    Unimplemented: s => ({
      _tag: 'Unimplemented',
      detail: s.detail,
    }),
  })

const formatClaimJson = (c: ObligationClaim): Record<string, unknown> => ({
  id: c.id,
  kind: c.kind,
  claim: c.claim,
  status: formatClaimStatusJson(c.status),
  origin: Option.getOrNull(c.origin),
})

const formatClaimLine = (c: ObligationClaim): string => {
  const detail = ClaimStatus.$match(c.status, {
    Tested: s =>
      `${s.passed ? 'passed' : 'failed'} (histories: ${s.histories.join(', ') || 'none'}${s.seeds.length > 0 ? `, seeds: ${s.seeds.join(', ')}` : ''}${Option.isSome(s.detail) ? `, ${s.detail.value}` : ''})`,
    Proven: s =>
      `tier=${s.tier}${Option.isSome(s.solver) ? ` solver=${s.solver.value.backend}` : ''}${s.reused ? ' (reused)' : ''}`,
    Refuted: s => {
      const parts: Array<string> = []
      if (s.violated.length > 0) parts.push(`violated=[${s.violated.join(', ')}]`)
      if (Option.isSome(s.witness)) parts.push(`witness=${safeJsonStringify(s.witness.value, 0)}`)
      if (Option.isSome(s.reproducer)) parts.push(`reproducer=${s.reproducer.value}`)
      return parts.join(' ') || 'counterexample found'
    },
    Unknown: s =>
      `${s.reason}${Option.isSome(s.allowedReason) ? ` (allowed: ${s.allowedReason.value})` : ''}`,
    Unsupported: s => `${s.target} at ${s.path}: ${s.detail}`,
    Trusted: s => `by ${s.by}: ${s.reason}`,
    Unimplemented: s => s.detail,
  })
  return `[${c.status._tag}] ${c.id} :: ${c.claim} — ${detail}`
}

/** Format a `ContextReport` as human-readable text or clean JSON (`{ json: true }`). */
export const formatContext = (report: ContextReport, options?: FormatOptions): string => {
  if (options?.json === true) {
    return safeJsonStringify({
      id: report.id,
      kind: report.kind,
      fingerprint: Option.getOrNull(report.fingerprint),
      contractHash: Option.getOrNull(report.contractHash),
      portable: report.portable,
      origin: Option.getOrNull(report.origin),
      description: Option.getOrNull(report.description),
      contract: report.contract,
      histories: report.histories.map(h => ({
        label: h.label,
        mode: h.mode,
        steps: h.steps,
        hash: Option.getOrNull(h.hash),
      })),
      facts: report.facts.map(formatFactJson),
      dependsOn: report.dependsOn.map(formatEdgeJson),
      dependedOnBy: report.dependedOnBy.map(formatEdgeJson),
      diagnostics: report.diagnostics.map(formatDiagnosticJson),
      unknownReasons: report.unknownReasons,
    })
  }

  const lines: Array<string> = [
    `${report.id} (${report.kind})`,
    `  portable: ${String(report.portable)}`,
    `  fingerprint: ${Option.getOrElse(report.fingerprint, () => '(none)')}`,
    `  contractHash: ${Option.getOrElse(report.contractHash, () => '(none)')}`,
  ]
  if (Option.isSome(report.description)) lines.push(`  description: ${report.description.value}`)
  if (Option.isSome(report.origin)) {
    const o = report.origin.value
    lines.push(`  origin: ${o.uri}:${o.line}:${o.column}`)
  }
  lines.push('Contract:', ...formatContractSummaryText(report.contract))

  if (report.histories.length > 0) {
    lines.push('Histories:')
    for (const h of report.histories) {
      lines.push(`  - ${h.label} (${h.mode}, ${h.steps} steps)`)
    }
  }
  if (report.facts.length > 0) {
    lines.push('Facts:')
    for (const f of report.facts) {
      const det = Option.isSome(f.detail) ? ` (${f.detail.value})` : ''
      lines.push(`  - [${formatCertaintyText(f.certainty)}] ${f.relation.name} ${f.target}${det}`)
    }
  }
  if (report.dependsOn.length > 0) {
    lines.push('Depends on:')
    for (const e of report.dependsOn) {
      const res = e.resolved ? '' : ' [unresolved]'
      lines.push(`  - [${formatCertaintyText(e.certainty)}] ${e.relation.name} -> ${e.id}${res}`)
    }
  }
  if (report.dependedOnBy.length > 0) {
    lines.push('Depended on by:')
    for (const e of report.dependedOnBy) {
      lines.push(`  - [${formatCertaintyText(e.certainty)}] ${e.id} (${e.relation.name})`)
    }
  }
  if (report.diagnostics.length > 0) {
    lines.push('Diagnostics:')
    for (const d of report.diagnostics) {
      lines.push(`  - [${d.severity}] ${d.code}: ${d.message}`)
    }
  }
  if (report.unknownReasons.length > 0) {
    lines.push(`Unknown reasons: ${report.unknownReasons.join(', ')}`)
  }
  return lines.join('\n')
}

/** Format an `ObligationsReport` as human-readable text or clean JSON (`{ json: true }`). */
export const formatObligations = (report: ObligationsReport, options?: FormatOptions): string => {
  if (options?.json === true) {
    return safeJsonStringify({
      counts: report.counts,
      claims: report.claims.map(formatClaimJson),
    })
  }
  const c = report.counts
  const summary = `Obligations: ${report.claims.length} total (Tested: ${c.Tested}, Proven: ${c.Proven}, Refuted: ${c.Refuted}, Unknown: ${c.Unknown}, Unsupported: ${c.Unsupported}, Trusted: ${c.Trusted}, Unimplemented: ${c.Unimplemented})`
  if (report.claims.length === 0) return summary
  return [summary, ...report.claims.map(formatClaimLine)].join('\n')
}

/** Format a `VerifyReport` as human-readable text or clean JSON (`{ json: true }`). */
export const formatVerify = (report: VerifyReport, options?: FormatOptions): string => {
  if (options?.json === true) {
    return safeJsonStringify({
      ok: report.ok,
      timedOut: report.timedOut,
      durationMs: report.durationMs,
      diagnostics: report.diagnostics.map(formatDiagnosticJson),
      obligations: {
        counts: report.obligations.counts,
        claims: report.obligations.claims.map(formatClaimJson),
      },
    })
  }
  const verdict = report.ok ? 'PASS' : 'FAIL'
  const timeoutNote = report.timedOut ? ' [TIMED OUT]' : ''
  const lines: Array<string> = [`Verify: ${verdict}${timeoutNote} (${report.durationMs}ms)`]
  if (report.diagnostics.length > 0) {
    lines.push('Diagnostics:')
    for (const d of report.diagnostics) {
      lines.push(`  - [${d.severity}] ${d.code} ${d.id}: ${d.message}`)
    }
  }
  lines.push(formatObligations(report.obligations))
  return lines.join('\n')
}

const isDiffReport = (input: FormattableDiff): input is FormattableDiffReport => 'diff' in input

const formatDirectionTag = (d: FormattableDirection): string =>
  Match.value(d).pipe(
    Match.tag('Unknown', ({ reason }) => (reason !== undefined ? `Unknown(${reason})` : 'Unknown')),
    Match.orElse(({ _tag }) => _tag),
  )

const formatDirectionJson = (d: FormattableDirection): Record<string, unknown> =>
  Match.value(d).pipe(
    Match.tag('Unknown', ({ reason }) =>
      reason !== undefined ? { _tag: 'Unknown', reason } : { _tag: 'Unknown' },
    ),
    Match.orElse(({ _tag }) => ({ _tag })),
  )

/** Format a `ManifestDiff` or `DiffDirectionReport` as human-readable text or clean JSON (`{ json: true }`). */
export const formatDiff = (input: FormattableDiff, options?: FormatOptions): string => {
  if (options?.json === true) {
    if (isDiffReport(input)) {
      return safeJsonStringify({
        diff: input.diff,
        directions: input.directions.map(entry => ({
          id: entry.id,
          kind: entry.kind,
          direction: formatDirectionJson(entry.direction),
          details: Object.fromEntries(
            Object.entries(entry.details).map(([k, v]) => [k, formatDirectionJson(v)]),
          ),
        })),
      })
    }
    return safeJsonStringify(input)
  }

  const diff = isDiffReport(input) ? input.diff : input
  const lines: Array<string> = [
    `Diff: ${diff.changed.length} changed, ${diff.affected.length} affected, ${diff.renamed.length} renamed, ${diff.added.length} added, ${diff.removed.length} removed, ${diff.unchanged.length} unchanged, ${diff.unhashable.length} unhashable`,
  ]
  const pushList = (label: string, items: ReadonlyArray<string>): void => {
    if (items.length > 0) {
      lines.push(`${label}:`, ...items.map(item => `  - ${item}`))
    }
  }
  if (diff.renamed.length > 0) {
    lines.push('Renamed:', ...diff.renamed.map(r => `  - ${r.from} -> ${r.to}`))
  }
  pushList('Changed', diff.changed)
  pushList('Affected', diff.affected)
  pushList('Added', diff.added)
  pushList('Removed', diff.removed)
  pushList('Unhashable', diff.unhashable)

  if (isDiffReport(input) && input.directions.length > 0) {
    lines.push('Semantic directions:')
    for (const entry of input.directions) {
      lines.push(`  - ${entry.id} (${entry.kind}): ${formatDirectionTag(entry.direction)}`)
      for (const [k, v] of Object.entries(entry.details)) {
        lines.push(`      ${k}: ${formatDirectionTag(v)}`)
      }
    }
  }
  return lines.join('\n')
}
