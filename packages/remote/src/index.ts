/**
 * `foldkit-remote` — normalized application-facing server state.
 *
 * The pure core (entities, selections, the store, the planner, connections,
 * live classification, optimistic layers) performs no I/O. The `Remote.*`
 * helpers that read or mutate go through the `RemoteClient` Effect service.
 */
export { Can, CanRefusal, CanWire, type CapabilityChecks, type CapabilityRequest } from './can.js'
export { storeRowPath } from './storePath.js'
export { dependentQuery, type DependentQuery, type DependentQueryOptions } from './dependent.js'
export * from './client.js'
export type { RemoteResumePart } from './resume.js'
export {
  PredictionPart,
  type ExpectedDisagreements,
  type InsertUnpredicted,
  type LiveRefused,
  type OutboxUnreadable,
  type OutboxUnsaved,
  type OutputUnreadable,
  type PredictionMismatch,
  type ReadUnmade,
  type RemoteDiagnostic,
  type VerifyPredictions,
  type WriteUnheard,
} from './diagnostics.js'
// The channel Remote reports into, for a server or a test that uses Remote alone.
export { Diagnostics, type Diagnostic, type ReportDiagnostic } from 'foldkit-surface'
export * from './coalesce.js'
export { RemoteJsonAnswer, RemoteJsonRequest, type RemoteJsonSend } from './json.js'
export * from './connection.js'
export {
  Entity,
  type AnySchema,
  type EntityDescriptor,
  type EntityPatch,
  type EntityRef,
  type FieldsFrom,
  type PatchValues,
  type RefKey,
  type RefPage,
} from './entity.js'
export {
  CachedRead,
  CacheStore,
  EdgeCache,
  PageReads,
  cachePolicy,
  listTag,
  maxAgeSeconds,
  rowTag,
  shorterPolicy,
  type CacheOptions,
  type CachePolicy,
  type PageCacheStore,
  type WorkersCache,
  type WorkersKv,
} from './edgeCache.js'
export * from './inspect.js'
export * from './liveState.js'
export * from './liveEvents.js'
// Exported from `liveEvents.js` until every domain with writes kept a read's values.
export * from './matching.js'
export { placeIn, RowPlace } from './placement.js'
export {
  dismissQueued,
  emptyRefresh,
  failureOf,
  fieldMark,
  forgetRemote,
  initialRemoteModel,
  invalidateConnections,
  isFieldFailed,
  isLoading,
  isLoadingThrough,
  isQueryLoading,
  isRemoteMessage,
  noFailures,
  onlyOverlaid,
  overlaysOf,
  readsStale,
  refreshIsInFlight,
  refreshedAt,
  remoteMessageCases,
  remoteMessageSchema,
  remoteModelSchema,
  retentionRootsSchema,
  windowGrowthKey,
  withRefreshRequested,
  writeRead,
  type Evicted,
  type Failures,
  type PlacedOrder,
  type RefreshState,
  type RemoteMessage,
  type RemoteMessageInput,
  type RemoteMessageTag,
  type RemoteModel,
  type StreamHealth,
} from './model.js'
export { updateRemote } from './update.js'
export * from './mutation.js'
export * from './ledger.js'
export * from './derived.js'
export {
  Mutation,
  Refusal,
  type MutationDescriptor,
  type RefusalOfWrite,
  type WriteInputFields,
  type WriteMutation,
} from './mutationDescriptor.js'
export * from './schema.js'
export {
  ConnectionChange,
  addLayer,
  addOverlay,
  beginOptimistic,
  connectionIdentity,
  emptyOptimistic,
  goneIn,
  heldOnlyByRequests,
  plannedStore,
  pruneOverlays,
  removeLayer,
  removeOverlay,
  resolvedPatches,
  settleFailure,
  settleSuccess,
  visibleItems,
  visibleStore,
  type ConnectionIdentity,
  type ConnectionOverlay,
  type EntityLayer,
  type OptimisticOperation,
  type OptimisticState,
} from './optimistic.js'
export type { ReplayOptions } from './replay.js'
export {
  Capability,
  Installs,
  type Capabilities,
  type Install,
  type LayerCapability,
  type Lists,
  type ListQuery,
} from './capability.js'
export * from './plan.js'
export { RemotePolicy } from './policy.js'
export * from './query.js'
export type { StoredInput } from './storedInput.js'
export {
  IDENTITY_SEPARATOR,
  QueryInputNotEncodable,
  queryIdentity,
  stableStringify,
} from './queryIdentity.js'
export * from './reaches.js'
export * from './relation.js'
export {
  Denied,
  Freshness,
  RemoteData,
  remoteDataSchema,
  remoteErrorSchema,
  type RemoteDataValues,
  type RemoteError,
} from './remoteData.js'
export * from './writing.js'
export {
  RemoteConnections,
  RemoteRequirements,
  Requirement,
  connectionsOf,
  requirementsOf,
  type ConnectionRequirement,
  type RelationRequirement,
} from './requirement.js'
export * from './retain.js'
export {
  Selection,
  assemble,
  pageSchema,
  relationOf,
  unavailableOf,
  type Page,
  type SelectionOf,
  type SelectionValue,
  type SelectionValueOf,
} from './selection.js'
export * from './store.js'
export * from './wire.js'
export { internalFailure, type InternalFailure, type ServerDefect } from './serverDefect.js'
export type {
  EntityLike,
  EntitySelection,
  Registered,
  SelectsEntity,
  RemoteDefinition,
  RemoteDescriptor,
  BoundRemote,
  RemoteBinding,
  DomainMutateOptions,
  ActiveEntry,
  RemoteEntry,
  SubscriptionEntries,
  LiveDependencies,
  SubscriptionsOptions,
  RemoteWiring,
  WiringOptions,
  FailedWrite,
  FailedWriteOf,
  MutationStarted,
  RemoteDomain,
  ClientDomain,
  FoldedMutationStarted,
  RemoteFold,
  ModelOfDomain,
  QueryRequirement,
  QueryWindowOptions,
  QueryOptions,
  QueryProjection,
  QueryInput,
  QueryEntity,
  ReadMeta,
  MutateOptions,
  RetainOptions,
  RetainEntryOptions,
  ObserveOptions,
  SatisfyOptions,
  LiveOptions,
  ReadDeadline,
  ReadDependencies,
  RefreshTarget,
  RefreshOptions,
} from './domain.js'
export { RemoteUnsatisfied } from './domain.js'
export * as Remote from './remote.js'
