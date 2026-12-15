/**
 * What `SemanticIndex` indexes and reports: declaration identity, the `Definition` constructors, the
 * report shapes and the service.
 */
import { Context, Data, type Effect, Option, Schema } from 'effect'
import type * as Artifact from './artifact.js'
import type { ReadinessTarget, UnsupportedReason } from './languageReadiness.js'
import type { DerivedDescriptor } from './definitionHash.js'
import type { Migration } from './migrationTypes.js'
import type * as Node from './node.js'
import type { AnyOperation } from './operationDefine.js'
import { validate } from './operationSchema.js'
import type { Expr as ExprType } from './path.js'
import type * as Transition from './transition.js'
import type { TransitionContract } from './transitionContract.js'

/** Logical declaration identifier (e.g. `"Account.canWithdraw"`), stable across non-semantic edits. */
export type DeclarationId = string

/** What a named definition is. */
export type DefinitionKind =
  | 'expr'
  | 'transition'
  | 'transition-spec'
  | 'fn'
  | 'operation'
  | 'machine'
  | 'migration'

/** A definition's executable hash: `Artifact.fingerprint` of an expression, or the `executable` of its kind's hashes. */
export type DefinitionFingerprint = Artifact.Hash.Digest<DefinitionKind>

/** Optional source provenance; excluded from every fingerprint. */
export interface SourceOrigin {
  readonly uri: string
  readonly line: number
  readonly column: number
  readonly endLine?: number
  readonly endColumn?: number
}

export interface DefinitionOptions {
  /**
   * The definitions this one builds on, for `SemanticIndex`'s `dependencies`
   * and `impact`: the entries the `Definition` constructors returned.
   * `manifest` ignores it and takes references from the definitions.
   */
  readonly dependsOn?: ReadonlyArray<DefinitionEntry>
  readonly origin?: SourceOrigin
  readonly description?: string
}

interface EntryBase {
  readonly id: DeclarationId
  readonly dependsOn: ReadonlyArray<DeclarationId>
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
}

export type DefinitionEntry =
  | (EntryBase & { readonly _tag: 'Expr'; readonly expr: ExprType<never, unknown> })
  | (EntryBase & {
      readonly _tag: 'Transition'
      readonly transition: Transition.Transition<never, never, unknown, unknown>
    })
  | (EntryBase & {
      readonly _tag: 'TransitionContract'
      readonly contract: TransitionContract<never, never, unknown, unknown, unknown, boolean>
    })
  | (EntryBase & { readonly _tag: 'Fn'; readonly fn: Artifact.FnDefinition })
  | (EntryBase & { readonly _tag: 'Operation'; readonly operation: DerivedDescriptor })
  | (EntryBase & { readonly _tag: 'Machine'; readonly machine: Artifact.MachineDefinition })
  | (EntryBase & {
      readonly _tag: 'Migration'
      readonly migration: Migration<unknown, unknown, unknown>
    })

const base = (id: DeclarationId, options: DefinitionOptions | undefined): EntryBase => ({
  id,
  dependsOn: (options?.dependsOn ?? []).map(entry => entry.id),
  origin: Option.fromUndefinedOr(options?.origin),
  description: Option.fromUndefinedOr(options?.description),
})

/** Constructors for named MetaKit definitions, indexed by `SemanticIndex` and listed by `manifest`. */
export const Definition = {
  expr: (
    id: DeclarationId,
    expr: ExprType<never, unknown>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({ ...base(id, options), _tag: 'Expr', expr }),
  transition: <S, I, Emit, Supplied>(
    id: DeclarationId,
    transition: Transition.Transition<S, I, Emit, Supplied>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(id, options),
    _tag: 'Transition',
    // cast: the entry table stores every transition erased; State, Input and Supplied are invariant in a Transition
    transition: transition as unknown as Transition.Transition<never, never, unknown, unknown>,
  }),
  /** A body-less transition contract (`Transition.contract`). */
  transitionContract: <S, I, Emit, Supplied, InputServices, EmitDeclared extends boolean>(
    id: DeclarationId,
    contract: TransitionContract<S, I, Emit, Supplied, InputServices, EmitDeclared>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(id, options),
    _tag: 'TransitionContract',
    // cast: the entry table stores every contract erased; State, Input and Supplied are invariant
    contract: contract as unknown as TransitionContract<
      never,
      never,
      unknown,
      unknown,
      unknown,
      boolean
    >,
  }),
  /** A function (`Fn.params(...)…body(...)`). */
  fn: (
    id: DeclarationId,
    fn: Artifact.FnDefinition,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(id, options),
    _tag: 'Fn',
    fn,
  }),
  /** A derived operation (`Operation.derived`), refused by `Operation.validate` if malformed. */
  operation: (
    id: DeclarationId,
    operation: AnyOperation & { readonly descriptor: DerivedDescriptor },
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(id, options),
    _tag: 'Operation',
    operation: validate(operation).descriptor,
  }),
  /** A machine (`Machine.make`). */
  machine: (
    id: DeclarationId,
    machine: Artifact.MachineDefinition,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({ ...base(id, options), _tag: 'Machine', machine }),
  /** A migration (`Migration.make`). */
  migration: <From, To, Supplied>(
    id: DeclarationId,
    migration: Migration<From, To, Supplied>,
    options?: DefinitionOptions,
  ): DefinitionEntry => ({
    ...base(id, options),
    _tag: 'Migration',
    // cast: the entry table stores every migration erased; From, To and Supplied are invariant
    migration: migration as unknown as Migration<unknown, unknown, unknown>,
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

export interface DefinitionInfo {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  /** Content fingerprint; `Option.none()` only when it holds an `Opaque` node or a non-portable literal. */
  readonly fingerprint: Option.Option<DefinitionFingerprint>
  readonly portable: boolean
  readonly reads: ReadonlyArray<string>
  readonly writes: ReadonlyArray<string>
  readonly requiredCoreOps: ReadonlyArray<Node.CoreOpId>
  readonly requiredForeignOps: ReadonlyArray<string>
  readonly dependsOn: ReadonlyArray<DeclarationId>
  readonly origin: Option.Option<SourceOrigin>
  readonly description: Option.Option<string>
}

export interface Reference {
  readonly from: DeclarationId
  readonly kind: 'depends-on' | 'shared-read' | 'writes-read-field'
  readonly field?: string
}

export interface DependencyReport {
  readonly id: DeclarationId
  readonly direct: ReadonlyArray<DeclarationId>
  readonly transitive: ReadonlyArray<DeclarationId>
  readonly cycles: ReadonlyArray<ReadonlyArray<DeclarationId>>
  readonly reads: ReadonlyArray<string>
  readonly writes: ReadonlyArray<string>
}

export interface ImpactReport {
  readonly changed: ReadonlyArray<DeclarationId>
  readonly affected: ReadonlyArray<DeclarationId>
  readonly unaffected: ReadonlyArray<DeclarationId>
}

export interface ToolingDiagnostic {
  readonly code: 'MK001' | 'MK002' | 'MK003' | 'MK004' | 'MK005'
  readonly severity: 'error' | 'warning'
  readonly id: DeclarationId
  readonly message: string
  readonly origin: Option.Option<SourceOrigin>
}

export type ObligationStatus = Data.TaggedEnum<{
  /** A specification (`TransitionContract`) that has no writes/implementation yet. */
  readonly Unimplemented: { readonly detail: string }
  /** A definition outside the portable subset (`Opaque` node or non-portable literal). */
  readonly Opaque: { readonly detail: string }
  /** A target readiness gap (when checked against a specific `ReadinessTarget`). */
  readonly Unsupported: { readonly path: string; readonly detail: string }
}>
export const ObligationStatus = /* @__PURE__ */ Data.taggedEnum<ObligationStatus>()

export interface DefinitionObligation {
  readonly id: DeclarationId
  readonly kind: DefinitionKind
  readonly status: ObligationStatus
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
  readonly definition: (id: DeclarationId) => Effect.Effect<DefinitionInfo, UnknownDeclarationError>
  readonly references: (
    id: DeclarationId,
  ) => Effect.Effect<ReadonlyArray<Reference>, UnknownDeclarationError>
  readonly dependencies: (
    id: DeclarationId,
  ) => Effect.Effect<DependencyReport, UnknownDeclarationError>
  readonly impact: (changedIds: ReadonlyArray<DeclarationId>) => Effect.Effect<ImpactReport>
  readonly diagnostics: (
    target?: ReadinessTarget,
  ) => Effect.Effect<ReadonlyArray<ToolingDiagnostic>>
  readonly obligations: (options?: {
    readonly id?: DeclarationId
    readonly target?: ReadinessTarget
  }) => Effect.Effect<ReadonlyArray<DefinitionObligation>, UnknownDeclarationError>
  readonly explain: (
    id: DeclarationId,
    target: ReadinessTarget,
  ) => Effect.Effect<ExplainReport, UnknownDeclarationError>
  readonly toMermaid: () => Effect.Effect<string>
}

/** Effect `Context.Service` providing semantic analysis over indexed MetaKit definitions. */
export class SemanticIndex extends Context.Service<SemanticIndex, SemanticIndexService>()(
  'metakit/SemanticIndex',
) {}
