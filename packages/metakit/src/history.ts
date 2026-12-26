/**
 * One typed, portable history representation (`@doeixd/metakit/history`) for
 * authored tests, recorded runs, generated sequences, and prover witnesses.
 *
 * `History<M>` carries a module-private brand set only by in-process
 * constructors (`author`, `recording`/`finish`, `witness`, `adopt`, `cut`).
 * Decoding bytes through `decode` or `History.schema(machine)` yields
 * `Decoded<M>`, which `verify` accepts and `replay`/`cut`/`adopt` refuse at
 * compile time.
 */
export { ImplementationError, RunFailed } from './historyFault.js'
export {
  AdoptError,
  DEFAULT_BUDGET,
  Foreign,
  FORMAT,
  HISTORY_DOMAIN,
  HistoryDecodeError,
  HistoryEncodeError,
  HistorySchemaError,
  ReplayError,
  UnrecordableError,
  WitnessError,
  type AnyMachine,
  type ArmOf,
  type Authored,
  type AuthoredCommand,
  type AuthoredData,
  type AuthoredEntry,
  type CheckingStage,
  type ClientArmOf,
  type ClientTagOf,
  type Command,
  type Decoded,
  type DecodeOptions,
  type EmitOfMachine,
  type ExactEntry,
  type Expectation,
  type ForeignService,
  type Generated,
  type GeneratedData,
  type History,
  type HistoryFormat,
  type HistoryMode,
  type MessageOfMachine,
  type Outcome,
  type Pins,
  type PostPredicate,
  type Prepared,
  type RawCommand,
  type Recorded,
  type RecordedCommand,
  type RecordedData,
  type RecordedEntry,
  type RejectedCommand,
  type RejectedOutcome,
  type RejectedWhy,
  type Replayable,
  type RunHistory,
  type Runner,
  type SentCommand,
  type StateOf,
  type StatePredicate,
  type StepAnswer,
  type TagOf,
  type TargetIdentity,
  type TransitionsOf,
  type Verified,
  type VerifyBudget,
  type Witness,
  type WitnessClaim,
  type WitnessData,
} from './historyTypes.js'
export type {
  Difference,
  PassedOver,
  Reached,
  Skipped,
  Unverified,
  Verification,
  VerificationIdentity,
  VerificationRun,
} from './historyVerdict.js'

export {
  equalWhyWire,
  isStepOneRefusal,
  matchesWhyPattern,
  OriginWire,
  originToWire,
  RejectedWhyWire,
  SegmentWire,
  segmentsToWire,
  stopStringPathAtRedacted,
  stopWhyWire,
  stopWirePlaceAtRedacted,
  toRejectedWhy,
  WhyWire,
  whyToWire,
  type WhyPattern,
} from './historyWire.js'

export { REDACTED_MARKER, WIRE_REDACTED_ID } from './historyRedact.js'

export { decode, encode, encodeValue, hash, schema } from './historyCodec.js'

export * as Expect from './historyExpect.js'

export {
  adopt,
  author,
  authorContract,
  type AuthorBuilder,
  type ContractAuthorBuilder,
  type ExpectSpec,
  type PostPredicateBuilder,
  type StatePredicateBuilder,
} from './historyAuthor.js'

export type {
  AuthoredFor,
  ContractHistory,
  ContractTarget,
  MachineSignature,
} from './historySignature.js'

export { finish, record, recording, type Recording, type RecordStep } from './historyRecord.js'

export { cut, replay } from './historyReplay.js'

export { isStandIn as isWithheld } from './redactedStandIn.js'

export {
  CrossSegmentError,
  crossSegment,
  replaySegment,
  upcastCommand,
  UpcastRefused,
} from './historyMigrate.js'

export {
  foreignLayer,
  fromHost,
  runner,
  type Host,
  type HostAnswer,
  type HostRequest,
} from './historyRunner.js'

export { verify } from './historyVerify.js'
export { verifyContract } from './historyVerifyContract.js'

export {
  generated,
  witness,
  witnessTrace,
  type ProverWitnessInput,
  type StepCommand,
} from './historyBuild.js'

export { passed, projectBundleOutcome } from './historyWitness.js'

export { pretty } from './historyPretty.js'

export type { ForeignFault } from './implementationTable.js'
