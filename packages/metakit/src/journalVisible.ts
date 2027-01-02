/**
 * Public entry barrel for MetaKit optimistic visible models (`@doeixd/metakit/history/visible`).
 */
export {
  drop,
  DuplicateIntentError,
  enqueue,
  make,
  rebase,
  type DerivedSpec,
  type DerivedValues,
  type PendingIntent,
  type RejectedIntent,
  type VisibleModel,
} from './journalVisibleCore.js'
