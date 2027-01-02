/**
 * `foldkit-sync` — a local-first replica of a shared Foldkit projection.
 *
 * The application's Message union and update function stay authoritative: sync
 * wraps them rather than introducing a second reducer. The replica owns the
 * local outbox, optimistic projection, and reconciliation; a durable server
 * journal provides authoritative order.
 *
 * `Sync` is the namespace: `Sync.forApplication`, `Sync.mount`,
 * `Sync.transport.socket`. Ids are branded schemas, so they construct through
 * `DocumentId.make('todos')`. Every name is also exported on its own.
 */
import type { Sync as SyncContract } from './sync.js'
import * as SyncMembers from './syncMembers.js'

/**
 * The contract `Sync.define` and `Sync.forApplication(App).make` produce: the
 * wire codecs, the server journal's contract, and `openReplica`.
 *
 * This is the type; `Sync` is also the value namespace below, the way
 * `Effect.Effect` is both.
 */
export type Sync<Message, Shared, Durable = Message> = SyncContract<Message, Shared, Durable>

// The package's public surface, grouped; a namespace, not an object, so a page
// keeps only the members it reads (rule 29). Exported under the type's name.
export { SyncMembers as Sync }

export type {
  ExchangeDefect,
  ExchangeFailed,
  HistoryRebuilt,
  HostDefect,
  HostStage,
  ListenerFailed,
  ListenerSite,
  ReactionFailed,
  ReactionParked,
  ReactionSkipped,
  ServerOnlySubmitted,
  SyncDiagnostic,
  UnknownRefusal,
} from './diagnostics.js'
export { SyncRefusal, isInvalidBy } from './refusal.js'
export {
  indexedDb,
  tabStorage,
  type OutboxEntry,
  type Storage,
  type TabStorageOptions,
} from './indexedDb.js'
export {
  fact,
  mount,
  type CommittedView,
  type MountOptions,
  type Reinstall,
  type MountUrl,
  type Mounted,
} from './mount.js'
export {
  forApplication,
  type ApplicationSync,
  type AuthorizeDecision,
  type AuthorizePolicy,
  type AuthorizeRequest,
  type DeclaredReplay,
  type DeclaredTransition,
  type DefinedSync,
  type Footprint,
  type FragmentMessages,
  type HistoryOption,
  type Law,
  type LawsOption,
  type MakeOptions,
  type MsgOf,
  type PolicyJournalContract,
  type ServerMsgOf,
  type StampPolicy,
  type SyncFragment,
} from './make.js'
export {
  DocumentId,
  LocalSequence,
  OpId,
  ReplicaId,
  Sequence,
  documentId,
  localSequence,
  opId,
  replicaId,
  sequence,
} from './ids.js'
export {
  AmbiguousMessageError,
  CheckpointRegressionError,
  CommittedOrderError,
  ForeignAcknowledgementError,
  ForeignRejectionError,
  InvalidExchangeError,
  InvalidOutboxError,
  InvalidReplicaHistoryError,
  LawBrokenError,
  ReplayError,
  ReplicaClosedError,
  ReplicaFullError,
  ServerKeyReusedError,
  ServerOnlyMessageError,
  StaleParkedRunError,
  StorageError,
  UnreadableHistoryError,
  UnreadableMessageError,
  UnsupportedClockVersionError,
  UnsupportedMessageVersionError,
  UnsupportedReplicaVersionError,
  WrongReplicaStorageError,
  type ReplicaError,
} from './errors.js'
export { migrations, type Migrations } from './migrations.js'
export { lwwRegister, openLwwClock, type LwwClock, type LwwClockState } from './lww.js'
export {
  createPresence,
  createPresenceHub,
  loopbackPresenceChannel,
  servePresence,
  socketPresenceChannel,
  type Presence,
  type PresenceChannel,
  type PresenceHub,
  type PresenceOptions,
  type PresencePeer,
  type PresenceUpdate,
} from './presence.js'
export {
  layerFromPromise,
  layerLoopback,
  layerSocket,
  nativeSocket,
  portSocket,
  serveSocket,
  toPromise,
  workerSocket,
  Transport,
  TransportSocket,
  TransportError,
  ExchangeRefused,
  type ExchangeFrame,
  type ExchangeReply,
  type NotifyFrame,
  type SocketLike,
  type SocketOptions,
  type TransportShape,
} from './transport.js'
export {
  defineSync,
  syncMetrics,
  type Checkpoint,
  type CommitStamp,
  type CommittedOperation,
  type DeclaredLaw,
  type Exchange,
  type JournalContract,
  type MessageHistory,
  type OpenReplicaOptions,
  type Operation,
  type Rejection,
  type Replica,
  type ReplicaSnapshot,
  type ReplicaState,
  type ReplicaStatus,
  type SyncDefinition,
  type SyncDefinitionOptions,
  type TransportClient,
  type WrittenOperation,
} from './sync.js'
