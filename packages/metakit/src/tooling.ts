/**
 * MetaKit semantic developer tooling (`@doeixd/metakit/tooling`).
 *
 * Shared Effect-native `SemanticIndex` service and `semanticDiff` over
 * MetaKit `Expr` and `Transition` definitions — standalone with zero Vite,
 * editor, or UI runtime dependencies.
 *
 * Distinguishes logical `DeclarationId` (stable across non-semantic edits),
 * `DefinitionFingerprint` (content identity from `@doeixd/metakit/artifact`), and
 * `SourceOrigin` (provenance excluded from semantic fingerprints).
 */
import { Effect, Layer, Option } from 'effect'
import type * as Artifact from './artifact.js'
import { analyzeEntry, cmpId, readinessForEntry, uniqueSorted } from './toolingAnalysis.js'
import {
  DuplicateDeclarationError,
  SemanticIndex,
  UnknownDeclarationError,
  type DeclarationId,
  type DefinitionEntry,
  type DefinitionFingerprint,
  type DefinitionInfo,
  type Reference,
  type SemanticIndexService,
  type ToolingDiagnostic,
} from './toolingDefinitions.js'

export * from './toolingDefinitions.js'

/**
 * Build an in-memory `SemanticIndexService` from explicit `DefinitionEntry`s.
 * Rejects duplicate `DeclarationId`s with `DuplicateDeclarationError`, and
 * fails with the codec's error where a definition cannot be encoded for a
 * reason other than holding an `Opaque` node or a non-portable literal (a limit).
 */
export const makeIndex = (
  entries: ReadonlyArray<DefinitionEntry>,
): Effect.Effect<SemanticIndexService, DuplicateDeclarationError | Artifact.EncodeError> =>
  Effect.gen(function* () {
    const rawById = new Map<DeclarationId, DefinitionEntry>()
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
    }

    const infos = new Map<DeclarationId, DefinitionInfo>()
    for (const entry of entries) {
      infos.set(entry.id, yield* analyzeEntry(entry))
    }

    const reverseDeps = new Map<DeclarationId, Set<DeclarationId>>()
    for (const info of infos.values()) {
      for (const dep of info.dependsOn) {
        let rev = reverseDeps.get(dep)
        if (rev === undefined) {
          rev = new Set()
          reverseDeps.set(dep, rev)
        }
        rev.add(info.id)
      }
    }

    const requireInfo = (
      id: DeclarationId,
    ): Effect.Effect<DefinitionInfo, UnknownDeclarationError> => {
      const found = infos.get(id)
      return found === undefined
        ? Effect.fail(new UnknownDeclarationError({ id, detail: `unknown declaration "${id}"` }))
        : Effect.succeed(found)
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

    const walkDownstream = (seeds: ReadonlyArray<DeclarationId>): ReadonlySet<DeclarationId> => {
      const affected = new Set<DeclarationId>()
      const queue = [...seeds]
      while (queue.length > 0) {
        const current = queue.shift()!
        const rev = reverseDeps.get(current)
        if (rev === undefined) continue
        for (const next of rev) {
          if (!affected.has(next)) {
            affected.add(next)
            queue.push(next)
          }
        }
      }
      return affected
    }

    return {
      list: () => Effect.succeed([...infos.values()].sort((a, b) => cmpId(a.id, b.id))),
      definition: requireInfo,
      references: id =>
        requireInfo(id).pipe(
          Effect.map(target => {
            const refs: Array<Reference> = []
            const targetReads = new Set(target.reads.filter(r => r !== '*'))
            for (const other of infos.values()) {
              if (other.id === id) continue
              if (other.dependsOn.includes(id)) {
                refs.push({ from: other.id, kind: 'depends-on' })
              }
              for (const w of other.writes) {
                if (targetReads.has(w)) {
                  refs.push({ from: other.id, kind: 'writes-read-field', field: w })
                }
              }
              for (const r of other.reads) {
                if (r !== '*' && targetReads.has(r)) {
                  refs.push({ from: other.id, kind: 'shared-read', field: r })
                }
              }
            }
            return refs
          }),
        ),
      dependencies: id =>
        requireInfo(id).pipe(
          Effect.map(info => {
            const { transitive, cycles } = walkDeps(id)
            return {
              id,
              direct: info.dependsOn,
              transitive,
              cycles,
              reads: info.reads,
              writes: info.writes,
            }
          }),
        ),
      impact: changedIds =>
        Effect.sync(() => {
          const changedSet = new Set(changedIds)
          const downstream = walkDownstream(changedIds)
          const allAffected = new Set([...changedSet, ...downstream])
          const unaffected: Array<DeclarationId> = []
          for (const id of infos.keys()) {
            if (!allAffected.has(id)) unaffected.push(id)
          }
          return {
            changed: uniqueSorted(changedSet),
            affected: uniqueSorted(downstream),
            unaffected: unaffected.sort(),
          }
        }),
      diagnostics: target =>
        Effect.gen(function* () {
          const diags: Array<ToolingDiagnostic> = []
          for (const info of infos.values()) {
            for (const dep of info.dependsOn) {
              if (!infos.has(dep)) {
                diags.push({
                  code: 'MK001',
                  severity: 'error',
                  id: info.id,
                  message: `declaration "${info.id}" depends on unknown declaration "${dep}"`,
                  origin: info.origin,
                })
              }
            }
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
          }
          return diags
        }),
      explain: (id, target) =>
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
        ),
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

// ---------------------------------------------------------------------------
// Semantic diff
// ---------------------------------------------------------------------------

export interface ChangedDefinition {
  readonly id: DeclarationId
  readonly beforeFingerprint: Option.Option<DefinitionFingerprint>
  readonly afterFingerprint: Option.Option<DefinitionFingerprint>
  readonly readsChanged: boolean
  readonly writesChanged: boolean
}

export interface SemanticDiffReport {
  readonly added: ReadonlyArray<DeclarationId>
  readonly removed: ReadonlyArray<DeclarationId>
  readonly changed: ReadonlyArray<ChangedDefinition>
  readonly unchanged: ReadonlyArray<DeclarationId>
  /** Downstream declarations in `after` transitively impacted by `changed` or `removed`. */
  readonly affectedDownstream: ReadonlyArray<DeclarationId>
  /** Declarations in `after` whose fingerprint and transitive dependencies are unchanged. */
  readonly unaffectedCached: ReadonlyArray<DeclarationId>
}

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i])

/**
 * Compare two `SemanticIndexService` snapshots structurally by `DeclarationId`
 * and `DefinitionFingerprint`, computing added/removed/changed definitions and
 * exact downstream invalidation sets.
 */
export const semanticDiff = (
  before: SemanticIndexService,
  after: SemanticIndexService,
): Effect.Effect<SemanticDiffReport> =>
  Effect.gen(function* () {
    const beforeList = yield* before.list()
    const afterList = yield* after.list()
    const beforeMap = new Map(beforeList.map(d => [d.id, d]))
    const afterMap = new Map(afterList.map(d => [d.id, d]))

    const added: Array<DeclarationId> = []
    const removed: Array<DeclarationId> = []
    const changed: Array<ChangedDefinition> = []
    const unchanged: Array<DeclarationId> = []

    for (const id of beforeMap.keys()) {
      if (!afterMap.has(id)) removed.push(id)
    }

    for (const [id, next] of afterMap.entries()) {
      const prev = beforeMap.get(id)
      if (prev === undefined) {
        added.push(id)
        continue
      }
      const sameFp =
        Option.isSome(prev.fingerprint) &&
        Option.isSome(next.fingerprint) &&
        prev.fingerprint.value === next.fingerprint.value
      const readsChanged = !sameList(prev.reads, next.reads)
      const writesChanged = !sameList(prev.writes, next.writes)
      const depsChanged = !sameList(prev.dependsOn, next.dependsOn)
      if (sameFp && !readsChanged && !writesChanged && !depsChanged && prev.kind === next.kind) {
        unchanged.push(id)
      } else {
        changed.push({
          id,
          beforeFingerprint: prev.fingerprint,
          afterFingerprint: next.fingerprint,
          readsChanged,
          writesChanged,
        })
      }
    }

    const seeds = [...changed.map(c => c.id), ...removed]
    const impactReport = yield* after.impact(seeds)
    const invalidated = new Set([...added, ...changed.map(c => c.id), ...impactReport.affected])
    const unaffectedCached = afterList
      .map(d => d.id)
      .filter(id => !invalidated.has(id))
      .sort()

    return {
      added: added.sort(),
      removed: removed.sort(),
      changed: changed.sort((a, b) => cmpId(a.id, b.id)),
      unchanged: unchanged.sort(),
      affectedDownstream: impactReport.affected,
      unaffectedCached,
    }
  })
