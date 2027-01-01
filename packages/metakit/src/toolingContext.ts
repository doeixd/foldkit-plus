/**
 * Pure `context` / `contextById` report builder for `@doeixd/metakit/tooling`:
 * summarizes a definition's contract, attached histories, derived facts,
 * dependencies & dependents (each with `Certainty`), diagnostics, and unknown reasons.
 */
import { nodeOf } from './term.js'
import { Data, type Effect, Match, Option } from 'effect'
import type * as Artifact from './artifact.js'
import { armsOf } from './definitionHash.js'
import type { AnyRef } from './kitRef.js'
import * as Node from './node.js'
import { isTypedRelation } from './relationHash.js'
import { cmpId, uniqueSorted } from './toolingAnalysis.js'
import type {
  DeclarationId,
  DefinitionEntry,
  DefinitionFingerprint,
  DefinitionInfo,
  DefinitionKind,
  DependencyEdge,
  Reference,
  SemanticIndexService,
  SourceOrigin,
  ToolingDiagnostic,
  UnknownDeclarationError,
} from './toolingDefinitions.js'
import { Certainty, DependencyEdgeKind, type EdgeKind, type FactKind } from './toolingRelations.js'

/** A dependency or dependent edge shown in a `ContextReport`. */
export interface ContextEdge {
  readonly id: DeclarationId
  readonly kind: Option.Option<DefinitionKind>
  readonly relation: EdgeKind
  readonly certainty: Certainty
  readonly resolved: boolean
  readonly detail: Option.Option<string>
}

/** A derived semantic fact shown in a `ContextReport`. */
export interface ContextFact {
  readonly relation: FactKind
  readonly target: string
  readonly certainty: Certainty
  readonly detail: Option.Option<string>
}

/** Summary of an authored, recorded, generated, or witness history attached to a definition. */
export interface HistorySummary {
  readonly label: string
  readonly mode: 'authored' | 'recorded' | 'generated' | 'witness'
  readonly steps: number
  readonly hash: Option.Option<string>
}

/** Per-kind structural contract summary for a `ContextReport`. */
export type ContractSummary = Data.TaggedEnum<{
  readonly Expr: {
    readonly portable: boolean
    readonly requiredCoreOps: ReadonlyArray<string>
    readonly requiredForeignOps: ReadonlyArray<string>
  }
  readonly Transition: {
    readonly hasGuard: boolean
    readonly writes: ReadonlyArray<string>
    readonly emits: ReadonlyArray<string>
    readonly hasEnsures: boolean
    readonly implements: Option.Option<DeclarationId>
  }
  readonly TransitionContract: {
    readonly requiresCount: number
    readonly ensuresCount: number
    readonly emits: Option.Option<ReadonlyArray<string>>
    readonly implementedBy: ReadonlyArray<DeclarationId>
  }
  readonly Fn: {
    readonly whereCount: number
    readonly obligationsCount: number
    readonly ensuresCount: number
  }
  readonly Operation: {
    readonly opName: string
    readonly derived: boolean
    readonly nulls: 'strict' | 'own'
    readonly claims: ReadonlyArray<string>
  }
  readonly Machine: {
    readonly arms: ReadonlyArray<string>
    readonly hasStates: boolean
  }
  readonly Migration: {
    readonly hasGuard: boolean
  }
  readonly Relation: {
    readonly name: string
    readonly typed: boolean
    readonly by: Option.Option<string>
    readonly key: Option.Option<string>
  }
  readonly Policy: {
    readonly always: ReadonlyArray<string>
    readonly rules: ReadonlyArray<string>
    readonly disclosures: ReadonlyArray<{
      readonly rule: string
      readonly relation: string
      readonly disclosure: string
    }>
  }
  readonly Kept: {
    readonly variant: 'pipeline' | 'fold' | 'join'
    readonly operatorCount: number
    readonly hasFallback: boolean
    readonly fold: Option.Option<string>
  }
  readonly Language: {
    readonly families: ReadonlyArray<string>
    readonly operationCount: number
  }
}>
export const ContractSummary = /* @__PURE__ */ Data.taggedEnum<ContractSummary>()

/** Complete semantic context of one indexed definition. */
export interface ContextReport {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly fingerprint: Option.Option<DefinitionFingerprint>
  readonly contractHash: Option.Option<Artifact.Hash.Digest>
  readonly portable: boolean
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
  readonly contract: ContractSummary
  readonly histories: ReadonlyArray<HistorySummary>
  readonly facts: ReadonlyArray<ContextFact>
  readonly dependsOn: ReadonlyArray<ContextEdge>
  readonly dependedOnBy: ReadonlyArray<ContextEdge>
  readonly diagnostics: ReadonlyArray<ToolingDiagnostic>
  readonly unknownReasons: ReadonlyArray<string>
}

/** Alias of `ContextReport` for `context(index, ref)` callers. */
export type DefinitionContext = ContextReport

const isTrivialTrue = (node: Node.Node): boolean => Node.$is('Lit')(node) && node.value === true

const historyMode = (history: {
  readonly _tag: 'Authored' | 'Recorded' | 'Generated' | 'Witness'
}): HistorySummary['mode'] =>
  Match.valueTags(history, {
    Authored: () => 'authored' as const,
    Recorded: () => 'recorded' as const,
    Generated: () => 'generated' as const,
    Witness: () => 'witness' as const,
  })

const summarizeHistories = (entry: DefinitionEntry): ReadonlyArray<HistorySummary> => {
  const out: Array<HistorySummary> = []
  if (entry._tag === 'TransitionContract') {
    entry.contract.histories.forEach((h, i) => {
      const mode = historyMode(h)
      out.push({
        label: `contract:${mode}:${i}`,
        mode,
        steps: h.entries.length,
        hash: Option.none(),
      })
    })
  }
  entry.histories.forEach((h, i) => {
    const mode = historyMode(h)
    out.push({
      label: `attached:${mode}:${i}`,
      mode,
      steps: h.entries.length,
      hash: Option.none(),
    })
  })
  return out
}

const claimNamesOf = (claims: Node.ForeignOp['claims']): ReadonlyArray<string> => {
  if (claims === undefined) return []
  return Object.entries(claims)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([key]) => key)
    .sort(cmpId)
}

const summarizeContract = (
  entry: DefinitionEntry,
  info: DefinitionInfo,
  references: ReadonlyArray<Reference>,
): ContractSummary =>
  Match.valueTags(entry, {
    Expr: () =>
      ContractSummary.Expr({
        portable: info.portable,
        requiredCoreOps: info.requiredCoreOps,
        requiredForeignOps: info.requiredForeignOps,
      }),
    Transition: ({ transition }) =>
      ContractSummary.Transition({
        hasGuard: !isTrivialTrue(nodeOf(transition.when)),
        writes: info.writes,
        emits: uniqueSorted(transition.emits.map(e => e.tag)),
        hasEnsures: Option.isSome(transition.ensures),
        implements: Option.map(entry.implements, ref => ref.address),
      }),
    TransitionContract: ({ contract }) =>
      ContractSummary.TransitionContract({
        requiresCount: contract.requiresClauses.length,
        ensuresCount: contract.ensuresClauses.length,
        emits: Option.map(contract.emitSchemas, entries => uniqueSorted(entries.map(e => e.tag))),
        implementedBy: uniqueSorted(
          references.filter(r => r.kind === DependencyEdgeKind.ImplementsContract).map(r => r.from),
        ),
      }),
    Fn: ({ fn }) =>
      ContractSummary.Fn({
        whereCount: fn.whereClauses.length,
        obligationsCount: fn.obligations.length,
        ensuresCount: fn.ensuresClauses.length,
      }),
    Operation: ({ operation }) =>
      ContractSummary.Operation({
        opName: Node.foreignName(operation),
        derived: operation.definition !== undefined,
        nulls: operation.nulls,
        claims: claimNamesOf(operation.claims),
      }),
    Machine: ({ machine }) =>
      ContractSummary.Machine({
        arms: armsOf(machine)
          .map(([tag]) => tag)
          .sort(cmpId),
        hasStates: 'states' in machine && machine.states !== undefined,
      }),
    Migration: ({ migration }) =>
      ContractSummary.Migration({
        hasGuard: !isTrivialTrue(nodeOf(migration.when)),
      }),
    Relation: ({ relation }) => {
      const typed = isTypedRelation(relation as unknown)
      return ContractSummary.Relation({
        name: relation.name,
        typed,
        by: typed ? Option.some(relation.by.join('.')) : Option.none(),
        key: typed ? Option.some(relation.key.join('.')) : Option.none(),
      })
    },
    Policy: ({ policy }) =>
      ContractSummary.Policy({
        always: Object.keys(policy.always).sort(cmpId),
        rules: Object.keys(policy.rules).sort(cmpId),
        disclosures: [...policy.disclosures]
          .map(({ rule, relation, disclosure }) => ({ rule, relation, disclosure }))
          .sort(
            (a, b) =>
              cmpId(a.rule, b.rule) ||
              cmpId(a.relation, b.relation) ||
              cmpId(a.disclosure, b.disclosure),
          ),
      }),
    Kept: ({ kept }) =>
      Match.valueTags(kept, {
        CollectionPipeline: p =>
          ContractSummary.Kept({
            variant: 'pipeline',
            operatorCount: p.operators.length,
            hasFallback: p.operators.some(op => op._tag === 'Fallback'),
            fold: Option.none(),
          }),
        FoldPipeline: p =>
          ContractSummary.Kept({
            variant: 'fold',
            operatorCount: p.operators.length,
            hasFallback: p.operators.some(op => op._tag === 'Fallback'),
            fold: Option.some(p.fold._tag),
          }),
        Join: j =>
          ContractSummary.Kept({
            variant: 'join',
            operatorCount: 0,
            hasFallback: false,
            fold: j.fold === undefined ? Option.none() : Option.some(j.fold._tag),
          }),
      }),
    Language: ({ language }) => {
      const families = Object.keys(language.families).sort(cmpId)
      let operationCount = 0
      for (const familyName of families) {
        operationCount += Object.keys(language.families[familyName]!).length
      }
      return ContractSummary.Language({ families, operationCount })
    },
  })

const compareEdges = (a: ContextEdge, b: ContextEdge): number =>
  cmpId(a.id, b.id) || cmpId(a.relation.name, b.relation.name)

const compareFacts = (a: ContextFact, b: ContextFact): number =>
  cmpId(a.relation.name, b.relation.name) || cmpId(a.target, b.target)

/** Build a `ContextReport` for one indexed definition from precomputed index state. */
export const buildContextReport = (params: {
  readonly entry: DefinitionEntry
  readonly info: DefinitionInfo
  readonly infos: ReadonlyMap<DeclarationId, DefinitionInfo>
  readonly dependencyEdges: ReadonlyArray<DependencyEdge>
  readonly references: ReadonlyArray<Reference>
  readonly diagnostics: ReadonlyArray<ToolingDiagnostic>
}): ContextReport => {
  const { entry, info, infos, dependencyEdges, references, diagnostics } = params

  const facts: ReadonlyArray<ContextFact> = info.facts
    .map(f => ({
      relation: f.relation,
      target: f.target,
      certainty: f.certainty,
      detail: f.detail,
    }))
    .sort(compareFacts)

  const dependsOn: ReadonlyArray<ContextEdge> = dependencyEdges
    .map(edge => ({
      id: edge.to,
      kind: edge.resolved ? Option.fromUndefinedOr(infos.get(edge.to)?.kind) : Option.none(),
      relation: edge.kind,
      certainty: edge.certainty,
      resolved: edge.resolved,
      detail: edge.detail,
    }))
    .sort(compareEdges)

  const dependedOnBy: ReadonlyArray<ContextEdge> = references
    .map(ref => ({
      id: ref.from,
      kind: Option.fromUndefinedOr(infos.get(ref.from)?.kind),
      relation: ref.kind,
      certainty: ref.certainty,
      resolved: true,
      detail: Option.orElse(ref.detail, () => ref.field),
    }))
    .sort(compareEdges)

  const unknownReasons = new Set<string>()
  const collectUnknown = (c: Certainty): void => {
    Certainty.$match(c, {
      Exact: () => {},
      May: () => {},
      Unknown: ({ reason }) => {
        unknownReasons.add(reason)
      },
    })
  }
  for (const f of facts) collectUnknown(f.certainty)
  for (const e of dependsOn) collectUnknown(e.certainty)
  for (const e of dependedOnBy) collectUnknown(e.certainty)

  return {
    id: info.id,
    kind: info.kind,
    fingerprint: info.fingerprint,
    contractHash: info.contractHash,
    portable: info.portable,
    origin: info.origin,
    description: info.description,
    contract: summarizeContract(entry, info, references),
    histories: summarizeHistories(entry),
    facts,
    dependsOn,
    dependedOnBy,
    diagnostics,
    unknownReasons: uniqueSorted(unknownReasons),
  }
}

/** Query the semantic context of a `Kit.Ref` definition from `index`. */
export const context = (
  index: SemanticIndexService,
  ref: AnyRef,
): Effect.Effect<DefinitionContext, UnknownDeclarationError> => index.context(ref)

/** Query the semantic context of a `DeclarationId` from `index` (CLI/wire boundary). */
export const contextById = (
  index: SemanticIndexService,
  id: DeclarationId,
): Effect.Effect<DefinitionContext, UnknownDeclarationError> => index.contextById(id)
