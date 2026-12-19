/**
 * MetaKit semantic developer tooling (`@doeixd/metakit/tooling`).
 *
 * The Effect-native `SemanticIndex` service over `Kit.Ref`-named MetaKit
 * definitions (all 11 indexed kinds), derived `Exact | May | Unknown` facts and
 * typed `RelationKind` edges, transitive `impact()`, `manifest`, `decodeManifest`,
 * and `semanticDiff` — standalone with zero Vite, Z3, SQL, or Node dependencies.
 */
import { Effect, Layer } from 'effect'
import type * as Artifact from './artifact.js'
import type { ReadinessTarget } from './languageReadiness.js'
import { analyzeEntry, cmpId, readinessForEntry, uniqueSorted } from './toolingAnalysis.js'
import { buildContextReport } from './toolingContext.js'
import {
  AmbiguousDeclarationError,
  DuplicateDeclarationError,
  SemanticIndex,
  UnknownDeclarationError,
  type DeclarationId,
  type DefinitionEntry,
  type DefinitionInfo,
  type ImpactOptions,
  type ReferencesOptions,
  type SemanticIndexService,
  type ToolingDiagnostic,
} from './toolingDefinitions.js'
import {
  buildObligationsReport,
  type ObligationsOptions,
  type ObligationsReport,
} from './toolingObligations.js'
import { deriveRelations } from './toolingRelations.js'

export * from './toolingDefinitions.js'
export {
  ContractSummary,
  context,
  contextById,
  type ContextEdge,
  type ContextFact,
  type ContextReport,
  type DefinitionContext,
  type HistorySummary,
} from './toolingContext.js'
export {
  ClaimStatus,
  countClaimStatuses,
  formatReadinessTarget,
  type ClaimObligation,
  type ClaimStatusCounts,
  type ObligationClaim,
  type ObligationsOptions,
  type ObligationsReport,
  type VerifyReport,
} from './toolingObligations.js'
export { REDACTED_MARKER } from './redactedMarker.js'
export { safeJsonStringify, sanitizeForJson } from './valueJson.js'
export {
  formatContext,
  formatDiff,
  formatObligations,
  formatVerify,
  type FormatOptions,
  type FormattableDiff,
  type FormattableDiffReport,
  type FormattableDirection,
  type FormattableEntryDirection,
} from './toolingFormat.js'
export {
  Certainty,
  DataFlowEdgeKind,
  DependencyEdgeKind,
  EdgeKind,
  FactKind,
  RelationKind,
  joinCertainty,
  type DerivedFact,
  type NormalizedPath,
  type PathSliceRoot,
} from './toolingRelations.js'
export {
  manifest,
  type Manifest,
  type ManifestDefinition,
  type ManifestUnhashable,
} from './toolingManifest.js'
export {
  ManifestDecodeError,
  decodeManifest,
  semanticDiff,
  type ManifestDiff,
} from './toolingDiff.js'

/**
 * Build an in-memory `SemanticIndexService` from explicit `DefinitionEntry`s.
 * Rejects duplicate `DeclarationId`s with `DuplicateDeclarationError`, and
 * fails with the codec's error where a definition cannot be encoded for a
 * reason other than holding an `Opaque` node, `FallbackOp`, or non-portable literal.
 */
export const makeIndex = (
  entries: ReadonlyArray<DefinitionEntry>,
): Effect.Effect<SemanticIndexService, DuplicateDeclarationError | Artifact.EncodeError> =>
  Effect.gen(function* () {
    const rawById = new Map<DeclarationId, DefinitionEntry>()
    const shorthandMap = new Map<string, Array<DeclarationId>>()
    for (const entry of entries) {
      if (rawById.has(entry.id)) {
        return yield* Effect.fail(
          new DuplicateDeclarationError({
            id: entry.id,
            detail: `duplicate declaration id "${entry.id}"`,
          }),
        )
      }
      rawById.set(entry.id, entry)
      const short = `${entry.ref.owner}.${entry.ref.name}`
      const existing = shorthandMap.get(short)
      if (existing === undefined) shorthandMap.set(short, [entry.id])
      else existing.push(entry.id)
    }

    const relations = yield* deriveRelations(entries)

    const infos = new Map<DeclarationId, DefinitionInfo>()
    for (const entry of entries) {
      const directDeps = relations.directDepsById.get(entry.id) ?? []
      const facts = relations.factsById.get(entry.id) ?? []
      infos.set(entry.id, yield* analyzeEntry(entry, directDeps, facts))
    }

    const requireInfo = (
      id: DeclarationId,
    ): Effect.Effect<DefinitionInfo, UnknownDeclarationError> => {
      const found = infos.get(id)
      return found === undefined
        ? Effect.fail(new UnknownDeclarationError({ id, detail: `unknown declaration "${id}"` }))
        : Effect.succeed(found)
    }

    const resolveId = (
      query: string,
    ): Effect.Effect<DeclarationId, UnknownDeclarationError | AmbiguousDeclarationError> => {
      if (infos.has(query)) return Effect.succeed(query)
      const matches = shorthandMap.get(query)
      if (matches === undefined || matches.length === 0) {
        return Effect.fail(
          new UnknownDeclarationError({ id: query, detail: `unknown declaration "${query}"` }),
        )
      }
      if (matches.length > 1) {
        const sorted = [...matches].sort(cmpId)
        return Effect.fail(
          new AmbiguousDeclarationError({
            query,
            matches: sorted,
            detail: `ambiguous declaration "${query}" matches ${sorted.join(', ')}`,
          }),
        )
      }
      return Effect.succeed(matches[0]!)
    }

    const walkDeps = (
      start: DeclarationId,
    ): {
      readonly transitive: ReadonlyArray<DeclarationId>
      readonly cycles: ReadonlyArray<ReadonlyArray<DeclarationId>>
    } => {
      const visited = new Set<DeclarationId>()
      const onStack: Array<DeclarationId> = []
      const onStackSet = new Set<DeclarationId>()
      const cycles: Array<ReadonlyArray<DeclarationId>> = []

      const dfs = (current: DeclarationId): void => {
        const info = infos.get(current)
        if (info === undefined) return
        onStack.push(current)
        onStackSet.add(current)
        for (const dep of info.dependsOn) {
          if (onStackSet.has(dep)) {
            const idx = onStack.indexOf(dep)
            cycles.push([...onStack.slice(idx), dep])
          } else if (!visited.has(dep)) {
            visited.add(dep)
            dfs(dep)
          }
        }
        onStack.pop()
        onStackSet.delete(current)
      }

      dfs(start)
      return { transitive: uniqueSorted(visited), cycles }
    }

    const referencesById = (id: DeclarationId, options?: ReferencesOptions) =>
      requireInfo(id).pipe(Effect.map(() => relations.referencesOf(id, options?.kinds)))

    const dependenciesById = (id: DeclarationId) =>
      requireInfo(id).pipe(
        Effect.map(info => {
          const { transitive, cycles } = walkDeps(id)
          return {
            id,
            direct: info.dependsOn,
            edges: relations.dependencyEdgesById.get(id) ?? [],
            transitive,
            cycles,
            reads: info.reads,
            writes: info.writes,
            facts: info.facts,
          }
        }),
      )

    const impactByIds = (changedIds: ReadonlyArray<DeclarationId>, options?: ImpactOptions) =>
      Effect.sync(() => relations.impact(changedIds, options))

    const explainById = (id: DeclarationId, target: ReadinessTarget) =>
      requireInfo(id).pipe(
        Effect.map(info => {
          const raw = rawById.get(id)!
          const ready = readinessForEntry(raw, target)
          return {
            id: info.id,
            kind: info.kind,
            fingerprint: info.fingerprint,
            portable: ready.portable,
            supported: ready.supported,
            reads: info.reads,
            writes: info.writes,
            requiredCoreOps: ready.requiredCoreOps,
            requiredForeignOps: ready.requiredForeignOps,
            unsupportedNodes: ready.unsupportedNodes,
            origin: info.origin,
          }
        }),
      )

    const diagnosticsFor = (
      info: DefinitionInfo,
      target?: ReadinessTarget,
    ): ReadonlyArray<ToolingDiagnostic> => {
      const diags: Array<ToolingDiagnostic> = []
      const { cycles } = walkDeps(info.id)
      for (const cycle of cycles) {
        if (cycle[0] !== info.id) continue
        diags.push({
          code: 'MK002',
          severity: 'warning',
          id: info.id,
          message: `dependency cycle detected: ${cycle.join(' -> ')}`,
          origin: info.origin,
        })
      }
      if (!info.portable) {
        diags.push({
          code: 'MK003',
          severity: 'warning',
          id: info.id,
          message: `declaration "${info.id}" is outside the portable subset (opaque or non-portable literal)`,
          origin: info.origin,
        })
      }
      if (info.kind === 'transition-spec' && !relations.implementsContractIds.has(info.id)) {
        diags.push({
          code: 'MK005',
          severity: 'warning',
          id: info.id,
          message: `declaration "${info.id}" is an unimplemented transition contract (open obligation)`,
          origin: info.origin,
        })
      }
      if (target !== undefined) {
        const raw = rawById.get(info.id)!
        const ready = readinessForEntry(raw, target)
        for (const u of ready.unsupportedNodes) {
          diags.push({
            code: 'MK004',
            severity: 'error',
            id: info.id,
            message: `${u.path}: ${u.detail}`,
            origin: info.origin,
          })
        }
      }
      return diags
    }

    const contextById = (id: DeclarationId) =>
      requireInfo(id).pipe(
        Effect.map(info =>
          buildContextReport({
            entry: rawById.get(id)!,
            info,
            infos,
            dependencyEdges: relations.dependencyEdgesById.get(id) ?? [],
            references: relations.referencesOf(id),
            diagnostics: diagnosticsFor(info),
          }),
        ),
      )

    const requireEntry = (
      id: DeclarationId,
    ): Effect.Effect<DefinitionEntry, UnknownDeclarationError> => {
      const found = rawById.get(id)
      return found === undefined
        ? Effect.fail(new UnknownDeclarationError({ id, detail: `unknown declaration "${id}"` }))
        : Effect.succeed(found)
    }

    return {
      list: () => Effect.succeed([...infos.values()].sort((a, b) => cmpId(a.id, b.id))),
      entries: () => Effect.succeed([...rawById.values()].sort((a, b) => cmpId(a.id, b.id))),
      entryById: requireEntry,
      resolveId,
      definition: ref => requireInfo(ref.address),
      definitionById: requireInfo,
      context: ref => contextById(ref.address),
      contextById,
      references: (ref, options) => referencesById(ref.address, options),
      referencesById,
      dependencies: ref => dependenciesById(ref.address),
      dependenciesById,
      impact: (changedRefs, options) =>
        impactByIds(
          changedRefs.map(r => r.address),
          options,
        ),
      impactByIds,
      diagnostics: target =>
        Effect.sync(() => {
          const diags: Array<ToolingDiagnostic> = []
          for (const info of infos.values()) {
            diags.push(...diagnosticsFor(info, target))
          }
          return diags
        }),
      obligations: options =>
        Effect.gen(function* () {
          const filterId = options?.ref !== undefined ? options.ref.address : options?.id
          const selected: ReadonlyArray<DefinitionInfo> =
            filterId !== undefined
              ? [yield* requireInfo(filterId)]
              : [...infos.values()].sort((a, b) => cmpId(a.id, b.id))
          return buildObligationsReport({
            selected,
            rawById,
            implementsContractIds: relations.implementsContractIds,
            options,
          })
        }),
      explain: (ref, target) => explainById(ref.address, target),
      explainById,
      toMermaid: () =>
        Effect.sync(() => {
          const lines: Array<string> = ['flowchart TD']
          const sorted = [...infos.values()].sort((a, b) => cmpId(a.id, b.id))
          const idToKey = new Map<string, string>()
          let nextIdx = 0
          const keyOf = (id: string): string => {
            let key = idToKey.get(id)
            if (key === undefined) {
              key = `n${nextIdx++}`
              idToKey.set(id, key)
            }
            return key
          }
          const escapeLabel = (text: string): string =>
            text.replaceAll('"', '&quot;').replaceAll('\n', ' ')
          for (const info of sorted) {
            lines.push(`  ${keyOf(info.id)}["${escapeLabel(info.id)} (${info.kind})"]`)
          }
          for (const info of sorted) {
            for (const dep of info.dependsOn) {
              lines.push(`  ${keyOf(info.id)} --> ${keyOf(dep)}`)
            }
          }
          return lines.join('\n')
        }),
    }
  })

/** Provide a `SemanticIndex` layer built from `entries`. */
export const layer = (
  entries: ReadonlyArray<DefinitionEntry>,
): Layer.Layer<SemanticIndex, DuplicateDeclarationError | Artifact.EncodeError> =>
  Layer.effect(SemanticIndex, makeIndex(entries))

const isSemanticIndex = (
  u: SemanticIndexService | ReadonlyArray<DefinitionEntry>,
): u is SemanticIndexService => !Array.isArray(u)

/** List unified 7-state obligations across a `SemanticIndexService` or raw `entries`, optionally filtered or merged with `evidence`. */
export function obligations(
  index: SemanticIndexService,
  options?: ObligationsOptions,
): Effect.Effect<ObligationsReport, UnknownDeclarationError>
export function obligations(
  entries: ReadonlyArray<DefinitionEntry>,
  options?: ObligationsOptions,
): Effect.Effect<
  ObligationsReport,
  DuplicateDeclarationError | UnknownDeclarationError | Artifact.EncodeError
>
export function obligations(
  indexOrEntries: SemanticIndexService | ReadonlyArray<DefinitionEntry>,
  options?: ObligationsOptions,
): Effect.Effect<
  ObligationsReport,
  DuplicateDeclarationError | UnknownDeclarationError | Artifact.EncodeError
>
export function obligations(
  indexOrEntries: SemanticIndexService | ReadonlyArray<DefinitionEntry>,
  options?: ObligationsOptions,
): Effect.Effect<
  ObligationsReport,
  DuplicateDeclarationError | UnknownDeclarationError | Artifact.EncodeError
> {
  if (isSemanticIndex(indexOrEntries)) {
    return indexOrEntries.obligations(options)
  }
  return makeIndex(indexOrEntries).pipe(Effect.flatMap(index => index.obligations(options)))
}
