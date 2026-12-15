/**
 * Derived semantic facts, typed relationship kinds (`RelationKind`), `Certainty`
 * (`Exact | May | Unknown`), cross-definition data-flow matching, and transitive
 * `impact()` analysis for `@doeixd/metakit/tooling`.
 */
import { Effect, Match, Option } from 'effect'
import * as Node from './node.js'
import { meets } from './pathSegments.js'
import { isTypedRelation, relationFingerprint } from './relationHash.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DependencyEdge,
  ImpactOptions,
  ImpactReport,
  Reference,
} from './toolingDefinitions.js'
import {
  Certainty,
  cmpStr,
  DataFlowEdgeKind,
  DependencyEdgeKind,
  EdgeKind,
  FactKind,
  joinCertainty,
  RelationKind,
  STATE_DATAFLOW_ROOTS,
  type DerivedFact,
  type NormalizedPath,
  type PathSliceRoot,
  type ResolutionTables,
} from './toolingRelationKinds.js'
import { analyzeEntryRelations } from './toolingRelationsWalk.js'

export {
  Certainty,
  DataFlowEdgeKind,
  DependencyEdgeKind,
  EdgeKind,
  FactKind,
  joinCertainty,
  RelationKind,
  type DerivedFact,
  type NormalizedPath,
  type PathSliceRoot,
}

export interface DerivedRelationGraph {
  readonly factsById: ReadonlyMap<DeclarationId, ReadonlyArray<DerivedFact>>
  readonly dependencyEdgesById: ReadonlyMap<DeclarationId, ReadonlyArray<DependencyEdge>>
  readonly directDepsById: ReadonlyMap<DeclarationId, ReadonlyArray<DeclarationId>>
  readonly referencesOf: (
    id: DeclarationId,
    kinds?: ReadonlyArray<EdgeKind>,
  ) => ReadonlyArray<Reference>
  readonly impact: (
    changedIds: ReadonlyArray<DeclarationId>,
    options?: ImpactOptions,
  ) => ImpactReport
  readonly implementsContractIds: ReadonlySet<DeclarationId>
}

const uniqueSorted = (values: Iterable<string>): ReadonlyArray<string> =>
  [...new Set(values)].sort(cmpStr)

/** Sound certainty for `WritesReadField` / `SharedRead` between two normalized path facts. */
export const dataFlowCertainty = (
  writer: { readonly path: NormalizedPath; readonly certainty: Certainty },
  reader: { readonly path: NormalizedPath; readonly certainty: Certainty },
): Certainty => {
  if (!Certainty.$is('Exact')(writer.certainty) || !Certainty.$is('Exact')(reader.certainty)) {
    return Certainty.May()
  }
  if (Option.isNone(writer.path.schemaAst) || Option.isNone(reader.path.schemaAst)) {
    return Certainty.May()
  }
  if (writer.path.schemaAst.value !== reader.path.schemaAst.value) {
    return Certainty.May()
  }
  return !writer.path.hasWildcard && !reader.path.hasWildcard ? Certainty.Exact() : Certainty.May()
}

const pushMulti = (
  map: Map<string, Array<DeclarationId>>,
  key: string,
  id: DeclarationId,
): void => {
  const list = map.get(key)
  if (list === undefined) map.set(key, [id])
  else list.push(id)
}

const buildTables = (entries: ReadonlyArray<DefinitionEntry>): Effect.Effect<ResolutionTables> =>
  Effect.gen(function* () {
    const byObject = new Map<object, DeclarationId>()
    const byRelationSlot = new Map<symbol, DeclarationId>()
    const byRelationDigest = new Map<string, DeclarationId>()
    const byOpName = new Map<string, Array<DeclarationId>>()
    const byRelationName = new Map<string, Array<DeclarationId>>()

    for (const entry of entries) {
      Match.valueTags(entry, {
        Expr: ({ expr }) => {
          byObject.set(expr, entry.id)
        },
        Transition: ({ transition }) => {
          byObject.set(transition, entry.id)
          byObject.set(transition.writes, entry.id)
        },
        TransitionContract: ({ contract }) => {
          byObject.set(contract, entry.id)
        },
        Fn: ({ fn }) => {
          byObject.set(fn, entry.id)
        },
        Operation: ({ operation }) => {
          byObject.set(operation, entry.id)
          pushMulti(byOpName, Node.foreignName(operation), entry.id)
        },
        Machine: ({ machine }) => {
          byObject.set(machine, entry.id)
        },
        Migration: ({ migration }) => {
          byObject.set(migration, entry.id)
        },
        Relation: ({ relation }) => {
          byObject.set(relation, entry.id)
          byRelationSlot.set(relation.slot, entry.id)
          pushMulti(byRelationName, relation.name, entry.id)
        },
        Policy: ({ policy }) => {
          byObject.set(policy, entry.id)
        },
        Kept: ({ kept }) => {
          byObject.set(kept, entry.id)
        },
        Language: ({ language }) => {
          byObject.set(language, entry.id)
        },
      })
      if (entry._tag === 'Relation' && isTypedRelation(entry.relation as unknown)) {
        const digest = yield* relationFingerprint(entry.relation).pipe(
          Effect.map(Option.some),
          Effect.catch(() => Effect.succeed(Option.none())),
        )
        if (Option.isSome(digest)) byRelationDigest.set(digest.value, entry.id)
      }
    }
    return { byObject, byRelationSlot, byRelationDigest, byOpName, byRelationName }
  })

interface PathEntry {
  readonly path: NormalizedPath
  readonly certainty: Certainty
}

const statePathFacts = (
  facts: ReadonlyArray<DerivedFact>,
  kind: FactKind,
): ReadonlyArray<PathEntry> => {
  const out: Array<PathEntry> = []
  for (const f of facts) {
    if (
      f.relation === kind &&
      Option.isSome(f.path) &&
      STATE_DATAFLOW_ROOTS.has(f.path.value.root)
    ) {
      out.push({ path: f.path.value, certainty: f.certainty })
    }
  }
  return out
}

const hasUnknownReads = (facts: ReadonlyArray<DerivedFact>): boolean =>
  facts.some(f => f.relation === FactKind.ReadsPath && Certainty.$is('Unknown')(f.certainty))

const hasWrites = (facts: ReadonlyArray<DerivedFact>): boolean =>
  facts.some(f => f.relation === FactKind.WritesPath)

const hasUnknownDep = (edges: ReadonlyArray<DependencyEdge>): boolean =>
  edges.some(e => Certainty.$is('Unknown')(e.certainty))

/** Derive all facts, structural/call edges, data-flow references, and impact queries for `entries`. */
export const deriveRelations = (
  entries: ReadonlyArray<DefinitionEntry>,
): Effect.Effect<DerivedRelationGraph> =>
  Effect.gen(function* () {
    const tables = yield* buildTables(entries)
    const factsById = new Map<DeclarationId, ReadonlyArray<DerivedFact>>()
    const dependencyEdgesById = new Map<DeclarationId, ReadonlyArray<DependencyEdge>>()
    const directDepsById = new Map<DeclarationId, ReadonlyArray<DeclarationId>>()
    const reverseDeps = new Map<DeclarationId, Set<DeclarationId>>()
    const implementsContractIds = new Set<DeclarationId>()

    for (const entry of entries) {
      const { facts, edges } = analyzeEntryRelations(entry, tables, implementsContractIds)
      factsById.set(entry.id, facts)
      dependencyEdgesById.set(entry.id, edges)
      const direct = uniqueSorted(edges.filter(e => e.resolved).map(e => e.to))
      directDepsById.set(entry.id, direct)
      for (const dep of direct) {
        let rev = reverseDeps.get(dep)
        if (rev === undefined) {
          rev = new Set()
          reverseDeps.set(dep, rev)
        }
        rev.add(entry.id)
      }
    }

    const stateReadsById = new Map<DeclarationId, ReadonlyArray<PathEntry>>()
    const stateWritesById = new Map<DeclarationId, ReadonlyArray<PathEntry>>()
    for (const [id, facts] of factsById) {
      stateReadsById.set(id, statePathFacts(facts, FactKind.ReadsPath))
      stateWritesById.set(id, statePathFacts(facts, FactKind.WritesPath))
    }

    const referencesOf = (
      targetId: DeclarationId,
      kinds?: ReadonlyArray<EdgeKind>,
    ): ReadonlyArray<Reference> => {
      const allowed = kinds === undefined ? undefined : new Set<EdgeKind>(kinds)
      const want = (k: EdgeKind): boolean => allowed === undefined || allowed.has(k)
      const targetFacts = factsById.get(targetId) ?? []
      const targetReads = stateReadsById.get(targetId) ?? []
      const targetUnknown = hasUnknownReads(targetFacts)
      const refsOut: Array<Reference> = []

      for (const [otherId, otherEdges] of dependencyEdgesById) {
        if (otherId === targetId) continue
        for (const edge of otherEdges) {
          if (edge.resolved && edge.to === targetId && want(edge.kind)) {
            refsOut.push({
              from: otherId,
              kind: edge.kind,
              certainty: edge.certainty,
              field: Option.none(),
              detail: edge.detail,
            })
          }
        }
        if (want(DataFlowEdgeKind.WritesReadField)) {
          const otherWrites = stateWritesById.get(otherId) ?? []
          let matchedField = false
          for (const w of otherWrites) {
            for (const r of targetReads) {
              if (meets(w.path.segments, r.path.segments)) {
                matchedField = true
                refsOut.push({
                  from: otherId,
                  kind: DataFlowEdgeKind.WritesReadField,
                  certainty: dataFlowCertainty(w, r),
                  field: Option.some(r.path.display),
                  detail: Option.some(`write:${w.path.display}`),
                })
              }
            }
          }
          if (!matchedField && targetUnknown && otherWrites.length > 0) {
            refsOut.push({
              from: otherId,
              kind: DataFlowEdgeKind.WritesReadField,
              certainty: Certainty.Unknown({ reason: 'unknown-reads' }),
              field: Option.none(),
              detail: Option.none(),
            })
          }
        }
        if (want(DataFlowEdgeKind.SharedRead)) {
          const otherReads = stateReadsById.get(otherId) ?? []
          for (const o of otherReads) {
            for (const r of targetReads) {
              if (meets(o.path.segments, r.path.segments)) {
                refsOut.push({
                  from: otherId,
                  kind: DataFlowEdgeKind.SharedRead,
                  certainty: dataFlowCertainty(o, r),
                  field: Option.some(r.path.display),
                  detail: Option.none(),
                })
              }
            }
          }
        }
      }

      return refsOut
    }

    const reverseBfs = (
      seeds: Iterable<DeclarationId>,
      exclude: ReadonlySet<DeclarationId>,
    ): Set<DeclarationId> => {
      const reached = new Set<DeclarationId>()
      const queue = [...seeds]
      while (queue.length > 0) {
        const cur = queue.shift()!
        const rev = reverseDeps.get(cur)
        if (rev === undefined) continue
        for (const next of rev) {
          if (!exclude.has(next) && !reached.has(next)) {
            reached.add(next)
            queue.push(next)
          }
        }
      }
      return reached
    }

    const dataFlowReadersOf = (
      writers: Iterable<DeclarationId>,
      exclude: ReadonlySet<DeclarationId>,
    ): Array<DeclarationId> => {
      const writerPaths: Array<ReadonlyArray<string>> = []
      for (const wId of writers) {
        const writes = stateWritesById.get(wId)
        if (writes !== undefined) {
          for (const w of writes) writerPaths.push(w.path.segments)
        }
      }
      if (writerPaths.length === 0) return []
      const hit: Array<DeclarationId> = []
      for (const id of factsById.keys()) {
        if (exclude.has(id)) continue
        const reads = stateReadsById.get(id)
        if (reads === undefined || reads.length === 0) continue
        if (writerPaths.some(wp => reads.some(r => meets(wp, r.path.segments)))) {
          hit.push(id)
        }
      }
      return hit
    }

    const impact = (
      changedIds: ReadonlyArray<DeclarationId>,
      options?: ImpactOptions,
    ): ImpactReport => {
      const changedSet = new Set(changedIds)
      const affectedSet = reverseBfs(changedSet, changedSet)
      const changedOrAffected = new Set([...changedSet, ...affectedSet])
      const includeDataFlow = options?.includeDataFlow !== false

      const dataFlowSet = new Set<DeclarationId>()
      if (includeDataFlow) {
        const seen = new Set(changedOrAffected)
        let frontier: ReadonlyArray<DeclarationId> = [...changedOrAffected]
        while (frontier.length > 0) {
          const nextFrontier: Array<DeclarationId> = []
          const directReaders = dataFlowReadersOf(frontier, seen)
          for (const id of directReaders) {
            dataFlowSet.add(id)
            seen.add(id)
            nextFrontier.push(id)
          }
          for (const dep of reverseBfs(directReaders, seen)) {
            dataFlowSet.add(dep)
            seen.add(dep)
            nextFrontier.push(dep)
          }
          frontier = nextFrontier
        }
      }

      const knownSet = new Set([...changedOrAffected, ...dataFlowSet])
      const anyKnownWrites = [...knownSet].some(id => hasWrites(factsById.get(id) ?? []))
      const unknownSet = new Set<DeclarationId>()
      for (const [id, facts] of factsById) {
        if (knownSet.has(id)) continue
        if (
          (anyKnownWrites && hasUnknownReads(facts)) ||
          hasUnknownDep(dependencyEdgesById.get(id) ?? [])
        ) {
          unknownSet.add(id)
        }
      }
      const knownOrUnknown = new Set([...knownSet, ...unknownSet])
      let unknownFrontier: ReadonlyArray<DeclarationId> = [...unknownSet]
      while (unknownFrontier.length > 0) {
        const nextFrontier: Array<DeclarationId> = []
        for (const dep of reverseBfs(unknownFrontier, knownOrUnknown)) {
          unknownSet.add(dep)
          knownOrUnknown.add(dep)
          nextFrontier.push(dep)
        }
        if (includeDataFlow) {
          for (const reader of dataFlowReadersOf(unknownFrontier, knownOrUnknown)) {
            unknownSet.add(reader)
            knownOrUnknown.add(reader)
            nextFrontier.push(reader)
          }
        }
        unknownFrontier = nextFrontier
      }

      const unaffected = [...factsById.keys()].filter(id => !knownOrUnknown.has(id)).sort(cmpStr)

      return {
        changed: uniqueSorted(changedSet),
        affected: uniqueSorted(affectedSet),
        dataFlowAffected: uniqueSorted(dataFlowSet),
        unknown: uniqueSorted(unknownSet),
        unaffected,
      }
    }

    return {
      factsById,
      dependencyEdgesById,
      directDepsById,
      referencesOf,
      impact,
      implementsContractIds,
    }
  })
