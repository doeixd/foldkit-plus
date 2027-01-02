/**
 * What `SemanticIndex` indexes and reports: declaration identity (`Kit.Ref`),
 * the `Definition` constructors for all indexed kinds, the report shapes, and
 * the `SemanticIndex` service.
 */
import { Context, type Effect, Option, Schema } from 'effect'
import type * as Artifact from './artifact.js'
import type { DefinitionKind } from './hash.js'
import type { HistoryMode } from './historyTypes.js'
import type { KeptDefinition } from './keptHash.js'
import type { AnyRef, Ref } from './kitRef.js'
import { isRef } from './kitRef.js'
import type { LanguageDefinition } from './languageHash.js'
import type { ReadinessTarget, UnsupportedReason } from './languageReadiness.js'
import type { Migration } from './migrationTypes.js'
import type * as Node from './node.js'
import type { Top as OperationTop } from './operationTop.js'
import { validate } from './operationSchema.js'
import type { Expr as ExprType } from './path.js'
import type { PolicyDefinition } from './policyHash.js'
import type { Relation } from './relation.js'
import type { ContextReport } from './toolingContext.js'
import type { ObligationsOptions, ObligationsReport } from './toolingObligations.js'
import type { Certainty, DependencyEdgeKind, DerivedFact, EdgeKind } from './toolingRelations.js'
import type * as Transition from './transition.js'
import type { TransitionContract } from './transitionContract.js'
import type { ContractRoots, TaggedEmitSchema } from './transitionEmitTypes.js'
import { withOwnArms } from './machineTypes.js'
import { ownTransition } from './transitionMade.js'

export type { DefinitionKind }

/**
 * Logical declaration identifier. Every `Definition.*` entry sets `id` to
 * `ref.address` (canonical `AddressText`, e.g. `'["Account","canWithdraw"]'`);
 * un-named manifest referents may carry synthetic names (`op@1`, `<machine>.<arm>`).
 */
export type DeclarationId = string

/**
 * A definition's executable hash: `Artifact.fingerprint` of an expression, the
 * executable digest of its kind, or `signature` for a primitive `Operation`.
 */
export type DefinitionFingerprint = Artifact.Hash.Digest<DefinitionKind | 'signature'>

/** Optional source provenance; excluded from every fingerprint. */
export interface SourceOrigin {
  readonly uri: string
  readonly line: number
  readonly column: number
  readonly endLine?: number
  readonly endColumn?: number
}

/** An authored, recorded, generated, or witness history attached to a definition entry. */
export interface IndexedHistory {
  readonly _tag: 'Authored' | 'Recorded' | 'Generated' | 'Witness'
  readonly format: string
  readonly mode: HistoryMode
  readonly start: unknown
  readonly entries: ReadonlyArray<unknown>
}

export interface DefinitionOptions {
  readonly origin?: SourceOrigin
  readonly description?: string
  /**
   * Explicit link from a `Transition` entry to the `TransitionContract` ref it
   * implements (for `context`, `obligations`, `diagnostics`, and `verify`).
   */
  readonly implements?: Ref<
    string,
    string,
    TransitionContract<
      any,
      any,
      any,
      any,
      any,
      any,
      ContractRoots | undefined,
      TaggedEmitSchema | undefined
    >
  >
  /**
   * Authored/recorded/generated/witness histories attached to a `Machine` or
   * `Transition` entry (in addition to `TransitionContract.histories`).
   */
  readonly histories?: ReadonlyArray<IndexedHistory>
}

interface EntryBase {
  readonly id: DeclarationId
  readonly ref: AnyRef
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
  readonly implements: Option.Option<NonNullable<DefinitionOptions['implements']>>
  readonly histories: ReadonlyArray<IndexedHistory>
}

type IndexedContract = TransitionContract<
  never,
  never,
  unknown,
  unknown,
  unknown,
  boolean,
  ContractRoots | undefined,
  TaggedEmitSchema | undefined
>

export type DefinitionEntry =
  | (EntryBase & { readonly _tag: 'Expr'; readonly expr: ExprType<never, unknown> })
  | (EntryBase & {
      readonly _tag: 'Transition'
      readonly transition: Transition.Transition<never, never, unknown, unknown>
    })
  | (EntryBase & {
      readonly _tag: 'TransitionContract'
      readonly contract: IndexedContract
    })
  | (EntryBase & { readonly _tag: 'Fn'; readonly fn: Artifact.FnDefinition })
  | (EntryBase & { readonly _tag: 'Operation'; readonly operation: Node.ForeignOp })
  | (EntryBase & { readonly _tag: 'Machine'; readonly machine: Artifact.MachineDefinition })
  | (EntryBase & {
      readonly _tag: 'Migration'
      readonly migration: Migration<unknown, unknown, unknown>
    })
  | (EntryBase & { readonly _tag: 'Relation'; readonly relation: Relation<any, any> })
  | (EntryBase & { readonly _tag: 'Policy'; readonly policy: PolicyDefinition })
  | (EntryBase & { readonly _tag: 'Kept'; readonly kept: KeptDefinition })
  | (EntryBase & { readonly _tag: 'Language'; readonly language: LanguageDefinition })

const requireRef = (ref: unknown, who: string): AnyRef => {
  if (!isRef(ref)) {
    throw new Error(
      `[metakit/tooling] ${who}: expected a Kit.Ref created by Kit.refs(...), got ${typeof ref}`,
    )
  }
  return ref
}

const ALLOWED_OPTION_KEYS = new Set(['origin', 'description', 'implements', 'histories'])

const validateOptions = (options: unknown, who: string): DefinitionOptions | undefined => {
  if (options === undefined) return undefined
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new Error(
      `[metakit/tooling] ${who}: options must be a DefinitionOptions object — Definition.* takes (ref, options?) because Kit.Ref already carries its definition`,
    )
  }
  for (const key of Object.keys(options)) {
    if (!ALLOWED_OPTION_KEYS.has(key)) {
      throw new Error(
        `[metakit/tooling] ${who}: unexpected option key "${key}" — Definition.* takes (ref, options?) because Kit.Ref already carries its definition`,
      )
    }
  }
  return options as DefinitionOptions
}

const base = (ref: unknown, options: DefinitionOptions | undefined, who: string): EntryBase => {
  const checked = requireRef(ref, who)
  const validOptions = validateOptions(options, who)
  if (validOptions?.implements !== undefined) {
    requireRef(validOptions.implements, `${who}({ implements })`)
  }
  return {
    id: checked.address,
    ref: checked,
    origin: Option.fromUndefinedOr(validOptions?.origin),
    description: Option.fromUndefinedOr(validOptions?.description),
    implements: Option.fromUndefinedOr(validOptions?.implements),
    histories: validOptions?.histories ?? [],
  }
}

/** Constructors for named MetaKit definitions, indexed by `SemanticIndex` and listed by `manifest`. */
export const Definition = {
  expr: <E, A>(
    ref: Ref<string, string, ExprType<E, A>>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.expr'),
    _tag: 'Expr',
    // cast: the entry table stores every expression erased; E is contravariant in Expr
    expr: ref.def as unknown as ExprType<never, unknown>,
  }),
  transition: <S, I, Emit, Supplied>(
    ref: Ref<string, string, Transition.Transition<S, I, Emit, Supplied>>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.transition'),
    _tag: 'Transition',
    // cast: the entry table stores every transition erased; State, Input and Supplied are invariant
    transition: ownTransition(ref.def) as unknown as Transition.Transition<
      never,
      never,
      unknown,
      unknown
    >,
  }),
  /** A body-less transition contract (`Transition.contract`). */
  transitionContract: <
    S,
    I,
    Emit,
    Supplied,
    InputServices,
    EmitDeclared extends boolean,
    Roots extends ContractRoots | undefined,
    Dest extends TaggedEmitSchema | undefined,
  >(
    ref: Ref<
      string,
      string,
      TransitionContract<S, I, Emit, Supplied, InputServices, EmitDeclared, Roots, Dest>
    >,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.transitionContract'),
    _tag: 'TransitionContract',
    // cast: the entry table stores every contract erased; State, Input and Supplied are invariant
    contract: ref.def as unknown as IndexedContract,
  }),
  /** A function (`Fn.params(...)...body(...)`). */
  fn: (
    ref: Ref<string, string, Artifact.FnDefinition>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.fn'),
    _tag: 'Fn',
    fn: ref.def,
  }),
  /** A derived or primitive operation (`Operation.derived` / `Operation.define`), validated by `Operation.validate`. */
  operation: (
    ref: Ref<string, string, OperationTop>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.operation'),
    _tag: 'Operation',
    operation: validate(ref.def).descriptor,
  }),
  /** A machine (`Machine.make`). */
  machine: (
    ref: Ref<string, string, Artifact.MachineDefinition>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.machine'),
    _tag: 'Machine',
    machine: withOwnArms(ref.def),
  }),
  /** A migration (`Migration.make`). */
  migration: <From, To, Supplied>(
    ref: Ref<string, string, Migration<From, To, Supplied>>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.migration'),
    _tag: 'Migration',
    // cast: the entry table stores every migration erased; From, To and Supplied are invariant
    migration: ref.def as unknown as Migration<unknown, unknown, unknown>,
  }),
  /** A typed relation (`Relation.between` / `Relation.make`). */
  relation: <To, From>(
    ref: Ref<string, string, Relation<To, From>>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.relation'),
    _tag: 'Relation',
    relation: ref.def,
  }),
  /** An authorization policy (`Policy.make`). */
  policy: (
    ref: Ref<string, string, PolicyDefinition>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.policy'),
    _tag: 'Policy',
    policy: ref.def,
  }),
  /** A kept collection pipeline or join (`Kept.pipe`, `Kept.pipeFold`, `Kept.join`). */
  kept: (
    ref: Ref<string, string, KeptDefinition>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.kept'),
    _tag: 'Kept',
    kept: ref.def,
  }),
  /** A domain language (`Language.make`). */
  language: (
    ref: Ref<string, string, LanguageDefinition>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(ref, options, 'Definition.language'),
    _tag: 'Language',
    language: ref.def,
  }),
} as const

// ---------------------------------------------------------------------------
// Typed errors & report shapes
// ---------------------------------------------------------------------------

/** Two definitions claimed the same explicit `DeclarationId`. */
export class DuplicateDeclarationError extends Schema.TaggedError<DuplicateDeclarationError>()(
  'DuplicateDeclarationError',
  {
    id: Schema.String,
    detail: Schema.String,
  },
) {}

/** Lookup of a `DeclarationId` not present in the index. */
export class UnknownDeclarationError extends Schema.TaggedError<UnknownDeclarationError>()(
  'UnknownDeclarationError',
  {
    id: Schema.String,
    detail: Schema.String,
  },
) {}

/** A shorthand boundary query (e.g. `"Owner.name"`) matched more than one indexed declaration. */
export class AmbiguousDeclarationError extends Schema.TaggedError<AmbiguousDeclarationError>()(
  'AmbiguousDeclarationError',
  {
    query: Schema.String,
    matches: Schema.Array(Schema.String),
    detail: Schema.String,
  },
) {}

export interface DefinitionInfo {
  readonly id: DeclarationId
  readonly ref: AnyRef
  readonly kind: DefinitionKind
  /** Content fingerprint; `Option.none()` only when it holds an `Opaque` node, `FallbackOp`, or non-portable literal. */
  readonly fingerprint: Option.Option<DefinitionFingerprint>
  /** Contract hash (executable + claims); `Option.none()` when unhashable. */
  readonly contractHash: Option.Option<Artifact.Hash.Digest>
  readonly portable: boolean
  readonly reads: ReadonlyArray<string>
  readonly writes: ReadonlyArray<string>
  readonly requiredCoreOps: ReadonlyArray<Node.CoreOpId>
  readonly requiredForeignOps: ReadonlyArray<string>
  readonly dependsOn: ReadonlyArray<DeclarationId>
  readonly facts: ReadonlyArray<DerivedFact>
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
}

export interface Reference {
  readonly from: DeclarationId
  readonly kind: EdgeKind
  readonly certainty: Certainty
  readonly field: Option.Option<string>
  readonly detail: Option.Option<string>
}

export interface ReferencesOptions {
  readonly kinds?: ReadonlyArray<EdgeKind>
}

export interface DependencyEdge {
  readonly to: DeclarationId
  readonly kind: DependencyEdgeKind
  readonly certainty: Certainty
  readonly resolved: boolean
  readonly detail: Option.Option<string>
}

export interface DependencyReport {
  readonly id: DeclarationId
  readonly direct: ReadonlyArray<DeclarationId>
  readonly edges: ReadonlyArray<DependencyEdge>
  readonly transitive: ReadonlyArray<DeclarationId>
  readonly cycles: ReadonlyArray<ReadonlyArray<DeclarationId>>
  readonly reads: ReadonlyArray<string>
  readonly writes: ReadonlyArray<string>
  readonly facts: ReadonlyArray<DerivedFact>
}

export interface ImpactOptions {
  /** Include data-flow (`WritesReadField`) impact propagation (default: `true`). */
  readonly includeDataFlow?: boolean
}

export interface ImpactReport {
  readonly changed: ReadonlyArray<DeclarationId>
  readonly affected: ReadonlyArray<DeclarationId>
  readonly dataFlowAffected: ReadonlyArray<DeclarationId>
  readonly unknown: ReadonlyArray<DeclarationId>
  readonly unaffected: ReadonlyArray<DeclarationId>
}

export interface ToolingDiagnostic {
  readonly code: 'MK001' | 'MK002' | 'MK003' | 'MK004' | 'MK005'
  readonly severity: 'error' | 'warning'
  readonly id: DeclarationId
  readonly message: string
  readonly origin: Option.Option<SourceOrigin>
}

export interface ExplainReport {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly fingerprint: Option.Option<DefinitionFingerprint>
  readonly portable: boolean
  readonly supported: boolean
  readonly reads: ReadonlyArray<string>
  readonly writes: ReadonlyArray<string>
  readonly requiredCoreOps: ReadonlyArray<Node.CoreOpId>
  readonly requiredForeignOps: ReadonlyArray<string>
  readonly unsupportedNodes: ReadonlyArray<UnsupportedReason>
  readonly origin: Option.Option<SourceOrigin>
}

// ---------------------------------------------------------------------------
// SemanticIndex Effect service
// ---------------------------------------------------------------------------

export interface SemanticIndexService {
  readonly list: () => Effect.Effect<ReadonlyArray<DefinitionInfo>>
  /** Raw indexed `DefinitionEntry`s in canonical id order (used by `@doeixd/metakit/tooling/verify`). */
  readonly entries: () => Effect.Effect<ReadonlyArray<DefinitionEntry>>
  /** Look up one raw `DefinitionEntry` by canonical `DeclarationId`. */
  readonly entryById: (id: DeclarationId) => Effect.Effect<DefinitionEntry, UnknownDeclarationError>
  /** Resolve a canonical `AddressText` or `"Owner.name"` shorthand at CLI/manifest boundaries. */
  readonly resolveId: (
    query: string,
  ) => Effect.Effect<DeclarationId, UnknownDeclarationError | AmbiguousDeclarationError>
  readonly definition: (ref: AnyRef) => Effect.Effect<DefinitionInfo, UnknownDeclarationError>
  readonly definitionById: (
    id: DeclarationId,
  ) => Effect.Effect<DefinitionInfo, UnknownDeclarationError>
  readonly context: (ref: AnyRef) => Effect.Effect<ContextReport, UnknownDeclarationError>
  readonly contextById: (id: DeclarationId) => Effect.Effect<ContextReport, UnknownDeclarationError>
  readonly references: (
    ref: AnyRef,
    options?: ReferencesOptions,
  ) => Effect.Effect<ReadonlyArray<Reference>, UnknownDeclarationError>
  readonly referencesById: (
    id: DeclarationId,
    options?: ReferencesOptions,
  ) => Effect.Effect<ReadonlyArray<Reference>, UnknownDeclarationError>
  readonly dependencies: (ref: AnyRef) => Effect.Effect<DependencyReport, UnknownDeclarationError>
  readonly dependenciesById: (
    id: DeclarationId,
  ) => Effect.Effect<DependencyReport, UnknownDeclarationError>
  readonly impact: (
    changedRefs: ReadonlyArray<AnyRef>,
    options?: ImpactOptions,
  ) => Effect.Effect<ImpactReport>
  readonly impactByIds: (
    changedIds: ReadonlyArray<DeclarationId>,
    options?: ImpactOptions,
  ) => Effect.Effect<ImpactReport>
  readonly diagnostics: (
    target?: ReadinessTarget,
  ) => Effect.Effect<ReadonlyArray<ToolingDiagnostic>>
  readonly obligations: (
    options?: ObligationsOptions,
  ) => Effect.Effect<ObligationsReport, UnknownDeclarationError>
  readonly explain: (
    ref: AnyRef,
    target: ReadinessTarget,
  ) => Effect.Effect<ExplainReport, UnknownDeclarationError>
  readonly explainById: (
    id: DeclarationId,
    target: ReadinessTarget,
  ) => Effect.Effect<ExplainReport, UnknownDeclarationError>
  readonly toMermaid: () => Effect.Effect<string>
}

/** Effect `Context.Service` providing semantic analysis over indexed MetaKit definitions. */
export class SemanticIndex extends Context.Service<SemanticIndex, SemanticIndexService>()(
  'metakit/SemanticIndex',
) {}
