/**
 * Public entry barrel for MetaKit history journals (`@doeixd/metakit/history/journal`).
 */
export {
  authority,
  JournalConflictError,
  JournalInstallError,
  JournalInvalidStartError,
  JournalNotFoundError,
  JournalStoreError,
  RevisionCompactedError,
  RevisionOutOfRangeError,
  stream,
  validateIdentifier,
  type AuthorityId,
  type CommitUpdate,
  type EachRouteKey,
  type JournalSegment,
  type SegmentBoundary,
  type StreamId,
  type StreamSnapshot,
  type StructuralRoute,
} from './journalTypes.js'
export {
  computeRetentionFloor,
  keepAll,
  make as makeRetention,
  RetentionPolicySchema,
  shouldCheckpointOnAppend,
  type CollapseOnExitPredicate,
  type RetentionFloor,
  type RetentionPolicy,
} from './journalRetention.js'
export {
  normalizeRedactedByPlan,
  normalizeRedactedMarkers,
  redactedPlanOf,
  WIRE_REDACTED_ID,
  type RedactedPlan,
  type RedactedUnionMember,
} from './journalRedactNormalize.js'
export {
  JournalStore,
  makeMemoryStore,
  memoryStore,
  type JournalStoreService,
} from './journalStore.js'
export { replay, type ReplayOptions, type ReplayResult } from './journalReplay.js'
export {
  append,
  appendRaw,
  checkpoint,
  compact,
  install,
  open,
  routeOf,
  type AppendError,
  type AppendOptions,
  type AppendResult,
} from './journalOps.js'
export { migrate, replayAcross } from './journalMigrate.js'
export {
  passed,
  verify,
  verifyDecoded,
  type BoundaryFailure,
  type JournalVerifyReport,
  type SegmentVerifyReport,
} from './journalVerify.js'
export {
  decodeEnvelope,
  decodePending,
  encodeEnvelope,
  encodePending,
  JOURNAL_FORMAT,
  type DecodedJournalEnvelope,
  type DecodedJournalSegment,
  type PendingIntentWire,
} from './journalCodec.js'
