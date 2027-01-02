/**
 * Public entry barrel for MetaKit history journals (`@doeixd/metakit/history/journal`).
 */
export {
  authority,
  JournalConflictError,
  JournalContinuityError,
  JournalFoldError,
  JournalInstallError,
  JournalInvalidStartError,
  JournalLogError,
  JournalNotFoundError,
  JournalStoreError,
  RevisionCompactedError,
  RevisionOutOfRangeError,
  stream,
  validateIdentifier,
  type AuthorityId,
  type BoundaryFailure,
  type ConflictCondition,
  type ContinuityReason,
  type EachRouteKey,
  type JournalCommit,
  type JournalLog,
  type JournalLogReason,
  type JournalSegment,
  type LogOption,
  type SegmentBoundary,
  type SegmentEntry,
  type SegmentPins,
  type StreamId,
  type StreamSnapshot,
  type StructuralRoute,
} from './journalTypes.js'
export type { LogData } from './journalData.js'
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
export { floorRevision, headRevision } from './journalSegment.js'
export {
  applyCommit,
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
  type AppendError,
  type AppendOptions,
  type AppendResult,
} from './journalOps.js'
export { routeOf } from './journalRoute.js'
export { type Compacted, type CompactError, type CompactOptions } from './journalCompact.js'
export { migrate, replayAcross, type AcrossResult, type Crossing } from './journalMigrate.js'
export { type SegmentIdentity } from './journalChoose.js'
export {
  passed,
  type GivenStart,
  type JournalVerifyReport,
  type SegmentRun,
  type SegmentVerifyReport,
} from './journalReport.js'
export { verify, verifyDecoded, type JournalVerifyOptions } from './journalVerify.js'
export { encode, JOURNAL_FORMAT, restore } from './journalCodec.js'
export { decodePending, encodePending, type PendingIntentWire } from './journalPending.js'
