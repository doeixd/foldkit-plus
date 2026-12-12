/**
 * `foldkit-surface` — the observation boundary for a Foldkit application.
 *
 * A Surface is a pure projection of the Model: it declares which fields a
 * feature reads and which Messages it may construct, from the application's
 * own Schema rather than a second hand-written interface. `foldkit-remote`,
 * `foldkit-sync`, `foldkit-agent`, and `foldkit-mirror` all read this boundary,
 * and `Module` validates that each Model path has one owner.
 *
 * Nothing here runs: the deliverable is the type surface, pinned by
 * `test/inference.test-d.ts`.
 */
export {
  Action,
  MessageSet,
  ModelRef,
  Module,
  Projection,
  RefTypeId,
  Surface,
  pathsRead,
  type Activation,
  type ActiveSurface,
  type AppScope,
  type Application,
  type Contract,
  type DependencyTree,
  type Derived,
  type Entries,
  type FieldRef,
  type Finding,
  type Focus,
  type Indexes,
  type Invalid,
  type MergeConstructors,
  type MergeFields,
  type ModelPlace,
  type ModeledDerived,
  type ModuleItem,
  type ModuleManifest,
  type OptionalRef,
  type Ownership,
  type ParamsSchema,
  type RefTree,
  type Renderer,
  type RunnableApplication,
  type Selects,
  type SelectsSome,
  type SurfaceFamily,
  type SurfaceInspection,
  type SurfaceInstance,
  type SurfaceSource,
  type Wiring,
  type WritableProjection,
} from './core.js'
export {
  Evidence,
  Metadata,
  MetadataTypeId,
  type MetadataKey,
  type MetadataSummary,
} from 'foldkit-metadata'
export {
  Closure,
  type ClosureProjection,
  ClosureViolation,
  ownedFields,
  type OwnedFields,
} from './closure.js'
export {
  Graph,
  GraphEdge,
  GraphNode,
  type Breaker,
  type ContractLaws,
  type GraphFacts,
  type GraphMachine,
  type GraphOptions,
  type GraphReaderId,
  type GraphSpace,
  type GraphWriterId,
} from './graph.js'
export { Diagnostics, type Diagnostic, type ReportDiagnostic } from './diagnostics.js'
export {
  CachedRead,
  CacheStore,
  PageReads,
  cachePolicy,
  maxAgeSeconds,
  shorterPolicy,
  type CacheOptions,
  type CachePolicy,
  type PageCacheStore,
  type WorkersCache,
  type WorkersKv,
} from './edgeCache.js'
