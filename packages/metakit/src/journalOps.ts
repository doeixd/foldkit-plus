/**
 * Journal operations: `open`, `append`, `appendRaw`, `install`,
 * `checkpoint` and `compact`. Each reads the log once, works out its whole
 * change, and commits it once against the version it read.
 */
import { Effect, Option, Predicate, Result, type Schema, type SchemaAST } from 'effect'
import { snapshotPayloadOnce } from './historyBudget.js'
import { encodeWriteWire } from './historyEntryEncode.js'
import { isValidWritePlace } from './historyFlow.js'
import { recording, recordUnder } from './historyRecord.js'
import { getMachineCodecs } from './historySchema.js'
import type { ImplementationError } from './historyFault.js'
import {
  HistoryEncodeError,
  HistorySchemaError,
  UnrecordableError,
  type AnyMachine,
  type EmitOfMachine,
  type HistoryMode,
  type MessageOfMachine,
  type StateOf,
} from './historyTypes.js'
import type { SegmentWire } from './historyWire.js'
import { isWrite, misshapen } from './journalCodec.js'
import {
  planCompaction,
  type Compacted,
  type CompactError,
  type CompactOptions,
} from './journalCompact.js'
import type { LogData, NotLogData } from './journalData.js'
import { armsOf, writtenEntry } from './journalEntry.js'
import { applyStored, type StateSchema } from './journalFold.js'
import {
  admit,
  headOf,
  lent,
  placeText,
  rememberHead,
  schemaHash,
  segmentHash,
  settledState,
  stateDifference,
  toLog,
  writeStart,
  type WrittenStart,
} from './journalHead.js'
import { joinPins, pinsOf } from './journalPins.js'
import {
  make as makeRetention,
  shouldCheckpointOnAppend,
  type CollapseOnExitPredicate,
  type RetentionPolicy,
} from './journalRetention.js'
import { begin, extend, follow, headRevision, isCount, lastSegment } from './journalSegment.js'
import { applyCommit, JournalStore, readStream } from './journalStore.js'
import {
  ownAuthority,
  requestedIds,
  requestedRevision,
  type RevisionOptions,
  ownStream,
  type ForeignIds,
} from './journalTake.js'
import {
  JournalConflictError,
  JournalFoldError,
  JournalInstallError,
  JournalInvalidStartError,
  JournalLogError,
  JournalNotFoundError,
  JournalStoreError,
  numberOf,
  type AuthorityId,
  type JournalCommit,
  type JournalLog,
  type JournalSegment,
  type SegmentBoundary,
  type SegmentEntry,
  type SegmentPins,
  type StreamId,
} from './journalTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { every, isArray } from './platform.js'
import { stopStringPathAtRedacted } from './redactedFlow.js'
import { Segment } from './storedPath.js'
import { livePlanOf } from './transitionObservePlan.js'
import { applyWrites } from './transitionObserveReplay.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import { orThrow, readForeignOption } from './optionReads.js'
import type { Refused, StepResult } from './transitionStep.js'

/** Options for `Journal.append` and `Journal.appendRaw`. */
export interface AppendOptions<M extends AnyMachine> extends RevisionOptions {
  readonly supplied?: unknown
  readonly foreign?: ForeignImplementations
  readonly foreignIdentities?: ForeignIds
  readonly collapseOnExit?: CollapseOnExitPredicate<StateOf<M>>
}

/** Result of `Journal.append` or `Journal.appendRaw`. */
export interface AppendResult<M extends AnyMachine> {
  readonly revision: number
  readonly state: StateOf<M>
  readonly result: Result.Result<StepResult<StateOf<M>, EmitOfMachine<M>>, Refused>
  readonly checkpointed: boolean
  /** The compaction this append attempted (`compactEvery`), and why where it was refused; the entry is kept either way. */
  readonly compaction: Option.Option<Result.Result<Compacted, CompactError>>
}

/** What reading a stream's log can fail with. */
type ReadError = JournalNotFoundError | JournalStoreError | JournalLogError

/** Error union returned by `Journal.append` and `Journal.appendRaw`. */
export type AppendError =
  | ReadError
  | JournalConflictError
  | JournalFoldError
  | HistorySchemaError
  | HistoryEncodeError
  | UnrecordableError
  | ImplementationError

const wireSegments = (segments: ReadonlyArray<Segment>): ReadonlyArray<SegmentWire> =>
  segments.map(segment =>
    Segment.$match(segment, {
      Field: ({ name }) =>
        typeof name === 'symbol'
          ? { _tag: 'SymbolField' as const, key: Symbol.keyFor(name) ?? name.description ?? '' }
          : { _tag: 'Field' as const, name },
      Index: ({ index }) => ({ _tag: 'Index' as const, index }),
      Key: ({ key }) => ({ _tag: 'Key' as const, key }),
    }),
  )

/** The stream's log, read once, and the store it came from. */
export const openLog = (stream: StreamId, revision?: number | undefined) =>
  Effect.gen(function* () {
    const expectedRevision = numberOf('expectedRevision', revision)
    const store = yield* JournalStore
    const log = yield* readStream(store, ownStream(stream))
    const actual = headRevision(log)
    if (expectedRevision !== undefined && expectedRevision !== actual) {
      return yield* new JournalConflictError({
        stream: log.stream.name,
        condition: { _tag: 'Revision', expected: expectedRevision, actual },
      })
    }
    return { store, log }
  })

/** The last segment of `log` and its state, where `machine` has the state Schema that segment was written under. */
export const readHead = <M extends AnyMachine>(log: JournalLog, machine: M) =>
  Effect.gen(function* () {
    const segment = lastSegment(log)
    // cast: a machine's state Schema decodes its state
    const schema = machine.stateSchema as StateSchema<StateOf<M>>
    if ((yield* schemaHash(schema)) !== segment.pins.stateSchema) {
      return yield* new JournalLogError({
        stream: log.stream.name,
        segmentIndex: segment.index,
        reason: 'schema-changed',
      })
    }
    return { segment, schema, state: yield* headOf(segment, schema) }
  })

/** A segment as the operations commit one: made of data, and of a shape `restore` reads. */
const made = (
  segment: Result.Result<JournalSegment, NotLogData>,
): Effect.Effect<JournalSegment, UnrecordableError> => {
  const refuse = (at: ReadonlyArray<string>) => new UnrecordableError({ reason: 'unencodable', at })
  return Effect.fromResult(
    Result.flatMap(
      Result.mapError(segment, ({ at }) => refuse(at)),
      each =>
        Option.match(misshapen(each), {
          onNone: () => Result.succeed(each),
          onSome: field => Result.fail(refuse([field])),
        }),
    ),
  )
}

/** The segment that follows `previous`, starting from `start`. */
export const followed = <S>(
  previous: JournalSegment,
  schema: StateSchema<S>,
  start: WrittenStart<S>,
  parts: {
    readonly boundary: SegmentBoundary
    readonly pins: SegmentPins
    readonly entries?: ReadonlyArray<SegmentEntry>
  },
) =>
  Effect.gen(function* () {
    const segment = yield* made(
      follow(previous, yield* segmentHash(previous), {
        boundary: parts.boundary,
        pins: parts.pins,
        start: start.data,
        entries: parts.entries ?? [],
      }),
    )
    if (segment.entries.length === 0) rememberHead(segment, schema, start.state)
    return segment
  })

const checkpointBoundary: SegmentBoundary = { _tag: 'Checkpoint' }

const noPins = ({ stateSchema }: SegmentPins): SegmentPins => ({
  stateSchema,
  arms: {},
  foreign: {},
})

/** Open a new journal stream from `start`. */
export const open = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: {
    readonly mode?: HistoryMode
    readonly policy?: RetentionPolicy
    readonly foreignIdentities?: ForeignIds
  },
) => {
  const ids = requestedIds(options)
  return Effect.gen(function* () {
    const { value: named } = ownStream(stream)
    const identities = yield* ids
    const policy = makeRetention(options?.policy)
    const mode = options?.mode ?? 'host'
    yield* Effect.fromResult(getMachineCodecs(machine))
    // cast: a machine's state Schema decodes its state
    const schema = machine.stateSchema as StateSchema<StateOf<M>>
    const admitted = admit(schema, start)
    if (Result.isFailure(admitted)) {
      return yield* new JournalInvalidStartError({
        stream: named.name,
        at: wireSegments(admitted.failure),
      })
    }
    const written = yield* writeStart(schema, admitted.success)
    const pins = yield* pinsOf(machine, [], identities)
    const segment = yield* made(begin({ mode, pins, start: written.data }))
    rememberHead(segment, schema, written.state)
    const store = yield* JournalStore
    return yield* store.create({
      stream: named,
      policy,
      segments: [segment],
      entriesSinceCompact: 0,
    })
  })
}

/**
 * Drop the segments the stream's retention policy no longer keeps, having
 * checked that the log it keeps follows from each. `schema` is the stream's
 * state Schema.
 *
 * It never passes a segment a migration began, whose start nothing in the
 * log can show, unless `acceptMigrations` names it.
 */
export const compact = <S>(
  stream: StreamId,
  schema: Schema.Codec<S, unknown, unknown, unknown>,
  options?: CompactOptions & RevisionOptions,
): Effect.Effect<Compacted, CompactError | ReadError | JournalConflictError, JournalStore> => {
  const revision = requestedRevision(options)
  return Effect.gen(function* () {
    const { store, log } = yield* openLog(stream, yield* revision)
    const { compacted, dropBefore } = yield* planCompaction(log, schema, options)
    if (Option.isSome(dropBefore)) {
      yield* store.commit(log.stream, log.version, {
        extended: Option.none(),
        opened: [],
        dropBefore,
        entriesSinceCompact: 0,
      })
    }
    return compacted
  })
}

const appendInternal = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  message: unknown,
  options?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore> => {
  const asked = readForeignOption(options)
  const ids = requestedIds(options)
  const revision = requestedRevision(options)
  return Effect.gen(function* () {
    const { store, log } = yield* openLog(stream, yield* revision)
    const identities = yield* ids
    const { segment, schema, state } = yield* readHead(log, machine)
    const given = yield* lent(schema, state)
    const stepped = yield* Effect.fromResult(
      Result.flatMap(recording(machine, given, { mode: segment.mode }), started =>
        recordUnder(started, message, options, orThrow(asked).value),
      ),
    )
    if (Result.isFailure(stepped.result) && !log.policy.keepRefused) {
      return {
        revision: headRevision(log),
        state: given,
        result: stepped.result,
        checkpointed: false,
        compaction: Option.none(),
      }
    }

    const entriesSinceCompact = log.entriesSinceCompact + 1
    if (!isCount(entriesSinceCompact)) {
      return yield* new JournalLogError({
        stream: log.stream.name,
        segmentIndex: segment.index,
        reason: 'discontinuous',
      })
    }

    const { entry, next } = yield* writtenEntry(
      machine,
      schema,
      state,
      segment.mode,
      stepped.recording.entries[0]!,
      stepped.recording.state,
    )
    const arms = armsOf(entry.command)
    const pins = yield* pinsOf(machine, arms, identities)
    const joined = yield* joinPins(machine, segment.pins, pins)

    // An entry run by another definition than the one this segment pins opens a segment of its own.
    const change = yield* Option.match(joined, {
      onSome: all =>
        Effect.map(made(extend(segment, entry, all)), extended => ({
          extended: Option.some(extended),
          opened: [] as ReadonlyArray<JournalSegment>,
          last: extended,
        })),
      onNone: () =>
        Effect.gen(function* () {
          const start = yield* writeStart(schema, state)
          const parts = { boundary: checkpointBoundary, pins, entries: [entry] }
          const last = yield* followed(segment, schema, start, parts)
          return { extended: Option.none<JournalSegment>(), opened: [last], last }
        }),
    })
    rememberHead(change.last, schema, next)

    // The predicate sees what the log gives, and copies: the states here go on to the log and to the caller.
    const collapse = options?.collapseOnExit
    const checkpointed = shouldCheckpointOnAppend(
      log.policy,
      change.last.entries.length,
      collapse === undefined ? state : yield* lent(schema, state),
      collapse === undefined ? next : yield* lent(schema, next),
      collapse,
    )
    const opened = checkpointed
      ? [
          ...change.opened,
          yield* followed(change.last, schema, yield* writeStart(schema, next), {
            boundary: checkpointBoundary,
            pins: noPins(pins),
          }),
        ]
      : change.opened
    const appended: JournalCommit = {
      extended: change.extended,
      opened,
      dropBefore: Option.none(),
      entriesSinceCompact,
    }

    const due = Option.exists(log.policy.compactEvery, every => entriesSinceCompact % every === 0)
    const planned = due
      ? Option.some(yield* Effect.result(planCompaction(applyCommit(log, appended), schema)))
      : Option.none()
    const dropBefore = Option.flatMap(planned, plan =>
      Result.isSuccess(plan) ? plan.success.dropBefore : Option.none(),
    )
    yield* store.commit(
      log.stream,
      log.version,
      Option.isSome(dropBefore) ? { ...appended, dropBefore, entriesSinceCompact: 0 } : appended,
    )
    return {
      revision: headRevision(log) + 1,
      state: stepped.recording.state,
      result: stepped.result,
      checkpointed,
      compaction: Option.map(planned, plan => Result.map(plan, ({ compacted }) => compacted)),
    }
  })
}

/**
 * Append a typed wire message to a stream. Nothing is recorded where an
 * implementation the step called failed (`ImplementationError`). An option
 * that is not of its type (`foreign` that is no table, `expectedRevision`
 * that is no number, an identity that is no `Option`) is a mistake in the
 * program: the Effect dies with an error that names it, and nothing is recorded.
 */
export const append = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  message: NoInfer<MessageOfMachine<M>>,
  options?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore> =>
  appendInternal(stream, machine, message, options)

/** Append an untrusted wire message (recording step-1 refusals as `Rejected`). */
export const appendRaw = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  message: unknown,
  options?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore> =>
  appendInternal(stream, machine, message, options)

/** Where a write of no known shape writes: its path where the state has that place, up to a secret; else nothing of it. */
const placeOfWrite = (ast: SchemaAST.AST, write: unknown): ReadonlyArray<string> => {
  const path = Predicate.hasProperty(write, 'path') ? write.path : undefined
  if (!isArray(path) || !every(path, Predicate.isString)) return []
  return isValidWritePlace(ast, { kind: 'path', path, value: null })
    ? stopStringPathAtRedacted(ast, path)
    : []
}

/** Install external writes onto a stream without running guards. */
export const install = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  authority: AuthorityId,
  writes: ReadonlyArray<ObservedWrite>,
  options?: RevisionOptions & { readonly foreignIdentities?: ForeignIds },
) => {
  const ids = requestedIds(options)
  const revision = requestedRevision(options)
  return Effect.gen(function* () {
    const { name: vouched } = ownAuthority(authority).value
    yield* Effect.fromResult(getMachineCodecs(machine))
    const identities = yield* ids
    const { store, log } = yield* openLog(stream, yield* revision)
    const { segment, schema, state } = yield* readHead(log, machine)
    const { ast } = schema
    const refuse = (reason: JournalInstallError['reason'], at: ReadonlyArray<string>) =>
      new JournalInstallError({ stream: log.stream.name, reason, at })

    const copied = yield* Effect.try({
      try: () => snapshotPayloadOnce(writes),
      catch: () => refuse('write-failed', []),
    })
    // Its type stops no JavaScript caller, whose value may be a secret: of a write of another shape
    // (a NaN is one, being no value here) an error says only the place, where the state declares it.
    if (!isArray(copied)) return yield* refuse('invalid-write', [])
    if (!every(copied, isWrite)) {
      const [other] = copied.filter(write => !isWrite(write))
      return yield* refuse('invalid-write', placeOfWrite(ast, other))
    }
    const misplaced = copied.find(write => !isValidWritePlace(ast, write))
    if (misplaced !== undefined) {
      return yield* refuse('invalid-write-place', stopStringPathAtRedacted(ast, misplaced.path))
    }
    const firstPlace = stopStringPathAtRedacted(ast, copied[0]?.path ?? [])
    const live = yield* Effect.try({
      try: () => applyWrites(state, copied, livePlanOf(schema)),
      catch: () => refuse('write-failed', firstPlace),
    })
    const admitted = yield* Effect.fromResult(
      Result.mapError(admit(schema, live), at => refuse('invalid-state', placeText(at))),
    )
    const installed = yield* settledState(schema, admitted)

    const stored: Array<LogData> = []
    for (const write of copied) {
      const encoded = yield* Effect.try({
        try: () => encodeWriteWire(ast, write),
        catch: () =>
          new UnrecordableError({
            reason: 'unencodable',
            at: stopStringPathAtRedacted(ast, write.path),
          }),
      })
      const at = stopStringPathAtRedacted(ast, write.path)
      const data = yield* toLog(encoded, at)
      stored.push(data)
    }
    const read = applyStored(schema, state, stored)
    if (Result.isFailure(read)) return yield* refuse('state-mismatch', read.failure.at)
    const parted = yield* stateDifference(schema, installed, read.success)
    if (!Option.exists(parted, ({ length }) => length === 0))
      return yield* refuse('state-mismatch', firstPlace)

    const next = yield* followed(segment, schema, yield* writeStart(schema, installed), {
      boundary: { _tag: 'Installed', authority: vouched, writes: stored },
      pins: yield* pinsOf(machine, [], identities),
    })
    yield* store.commit(log.stream, log.version, {
      extended: Option.none(),
      opened: [next],
      dropBefore: Option.none(),
      entriesSinceCompact: log.entriesSinceCompact,
    })
    return { revision: next.baseRevision, state: admitted }
  })
}

/** Begin a new segment at the current head revision. */
export const checkpoint = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  options?: RevisionOptions & { readonly foreignIdentities?: ForeignIds },
) => {
  const ids = requestedIds(options)
  const revision = requestedRevision(options)
  return Effect.gen(function* () {
    const identities = yield* ids
    const { store, log } = yield* openLog(stream, yield* revision)
    const { segment, schema, state } = yield* readHead(log, machine)
    const next = yield* followed(segment, schema, yield* writeStart(schema, state), {
      boundary: checkpointBoundary,
      pins: yield* pinsOf(machine, [], identities),
    })
    yield* store.commit(log.stream, log.version, {
      extended: Option.none(),
      opened: [next],
      dropBefore: Option.none(),
      entriesSinceCompact: log.entriesSinceCompact,
    })
    return { revision: next.baseRevision, segmentIndex: next.index }
  })
}
