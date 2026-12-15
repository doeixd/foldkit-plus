/**
 * Journal lifecycle operations: `open`, `append`, `appendRaw`, `install`,
 * `checkpoint`, `compact`, `migrate`, `replayAcross`, and `routeOf`.
 */
import { Effect, Match, Option, Result, type SchemaAST } from 'effect'
import type { Digest } from './hash.js'
import { hashAny, sanitizeObservedWrites } from './historyEncode.js'
import { isValidWritePlace } from './historyFlow.js'
import { crossSegment, replaySegment, upcastCommand } from './historyMigrate.js'
import { finish, record, recording, type Recording } from './historyRecord.js'
import { schema as buildHistorySchema } from './historySchema.js'
import {
  HistoryEncodeError,
  HistorySchemaError,
  ReplayError,
  UnrecordableError,
  type AnyMachine,
  type EmitOfMachine,
  type HistoryMode,
  type MessageOfMachine,
  type Recorded,
  type SentCommand,
  type StateOf,
} from './historyTypes.js'
import { stopStringPathAtRedacted, type SegmentWire } from './historyWire.js'
import { normalizeRedactedMarkers } from './journalRedactNormalize.js'
import {
  computeRetentionFloor,
  keepAll,
  shouldCheckpointOnAppend,
  type CollapseOnExitPredicate,
  type RetentionPolicy,
} from './journalRetention.js'
import { JournalStore, type JournalStoreService } from './journalStore.js'
import {
  JournalConflictError,
  JournalInstallError,
  JournalInvalidStartError,
  JournalNotFoundError,
  JournalStoreError,
  type AuthorityId,
  type EachRouteKey,
  type JournalSegment,
  type SegmentBoundary,
  type StreamId,
  type StreamSnapshot,
  type StructuralRoute,
} from './journalTypes.js'
import { placementOf } from './machineTypes.js'
import { run as runMigration } from './migrationRun.js'
import type { MachineMigration, MigrationRefused } from './migrationTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { rebuilt } from './schemaRebuild.js'
import { Segment } from './storedPath.js'
import { applyObserved } from './transitionObserve.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import type { Refused, StepResult } from './transitionStep.js'
import { checkerOf, WholeFailure } from './wholeCheck.js'

type ForeignIds = Readonly<Record<string, Option.Option<string>>>

/** Options for `Journal.append` and `Journal.appendRaw`. */
export interface AppendOptions<M extends AnyMachine> {
  readonly expectedRevision?: number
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
  readonly compacted: boolean
}

/** Error union returned by `Journal.append` and `Journal.appendRaw`. */
export type AppendError =
  | JournalNotFoundError
  | JournalConflictError
  | JournalStoreError
  | HistorySchemaError
  | HistoryEncodeError
  | UnrecordableError
  | ReplayError

const finishOpts = (f: ForeignIds | undefined) =>
  f === undefined ? undefined : { foreignIdentities: f }

const toWireSegments = (ast: SchemaAST.AST, f: WholeFailure): ReadonlyArray<SegmentWire> =>
  WholeFailure.$match(f, {
    Invalid: ({ at }) => stopSegmentsAtRedacted(ast, at),
    Unreadable: ({ at }) => stopSegmentsAtRedacted(ast, at),
    Unavailable: () => [] as ReadonlyArray<Segment>,
  }).map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) =>
        typeof name === 'symbol'
          ? { _tag: 'SymbolField' as const, key: Symbol.keyFor(name) ?? name.description ?? '' }
          : { _tag: 'Field' as const, name },
      Index: ({ index }) => ({ _tag: 'Index' as const, index }),
      Key: ({ key }) => ({ _tag: 'Key' as const, key }),
    }),
  )

const toStringPath = (ast: SchemaAST.AST, f: WholeFailure) =>
  toWireSegments(ast, f).map(w =>
    Match.valueTags(w, {
      Field: ({ name }) => name,
      SymbolField: ({ key }) => key,
      Index: ({ index }) => String(index),
      Key: ({ key }) => String(key),
    }),
  )

const hashRecorded = <M extends AnyMachine>(m: M, rec: Recorded<M>) =>
  hashAny(m, rec).pipe(
    Effect.catchTag('Unhashable', err =>
      Effect.fail(new HistoryEncodeError({ phase: 'hash', detail: err.detail })),
    ),
  )

const readHead = <M extends AnyMachine>(s: StreamId, m: M, expectedRev: number | undefined) =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const snap = yield* store.read(s)
    const head = snap.segments[snap.segments.length - 1]! as JournalSegment<M>
    const state = yield* Effect.fromResult(
      Option.isSome(snap.headState)
        ? Result.succeed(snap.headState.value as StateOf<M>)
        : Result.map(replaySegment(m, head.recorded), v =>
            normalizeRedactedMarkers(v, m.stateSchema.ast),
          ),
    )
    return { store, snap, expected: expectedRev ?? snap.headRevision, head, state }
  })

const pushSeg = <M extends AnyMachine>(
  store: JournalStoreService,
  s: StreamId,
  expected: number,
  segment: JournalSegment<M>,
  headState: unknown,
) => store.commit(s, expected, { _tag: 'PushSegment', segment, headState, appendedEntries: 0 })

const cutEmpty = <M extends AnyMachine>(
  m: M,
  prev: JournalSegment<M>,
  start: StateOf<M>,
  revOffset: number,
  boundary: SegmentBoundary,
  foreignIds: ForeignIds | undefined,
) =>
  Effect.gen(function* () {
    const prevHash = yield* hashRecorded(m, prev.recorded)
    const rec = yield* Effect.fromResult(
      recording(m, start, { mode: prev.recorded.mode, previous: Option.some(prevHash) }),
    )
    const recorded = yield* finish(rec, finishOpts(foreignIds))
    const rev = prev.endRevision + revOffset
    return { index: prev.index + 1, baseRevision: rev, endRevision: rev, boundary, recorded }
  })

/** Walk `placementOf` recursively from outermost parent to innermost child. */
export const routeOf = <M extends AnyMachine>(
  machine: M,
  command: SentCommand<M>,
): StructuralRoute => {
  const states: Array<string> = []
  const placementPath: Array<string> = []
  const eachKeys: Array<EachRouteKey> = []
  let childTag: Option.Option<string> = Option.none()
  let curM: AnyMachine = machine
  let curTag: string = command.arm
  let curIn: unknown = command.input

  while (Object.hasOwn(curM.transitions, curTag)) {
    const placeOpt = placementOf(curM.transitions[curTag])
    if (Option.isNone(placeOpt)) break
    const p = placeOpt.value
    if (Option.isSome(p.state)) states.push(p.state.value)
    placementPath.push(...p.at)
    childTag = Option.some(p.tag)
    if (p.each && Option.isSome(p.key) && isPlainRecord(curIn)) {
      const k = p.key.value
      if (Object.hasOwn(curIn, k)) {
        eachKeys.push({ field: k, value: curIn[k] })
        if (Object.keys(curIn).length === 2 && Object.hasOwn(curIn, 'input')) curIn = curIn.input
      }
    }
    curM = p.machine
    curTag = p.tag
  }

  return { arm: command.arm, states, placementPath, childTag, eachKeys }
}

/** Open a new journal stream, validating schema and `start`. */
export const open = <M extends AnyMachine>(
  stream: StreamId,
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: {
    readonly mode?: HistoryMode
    readonly policy?: RetentionPolicy
    readonly foreignIdentities?: ForeignIds
  },
) =>
  Effect.gen(function* () {
    const rec = yield* Effect.fromResult(
      recording(machine, start, {
        ...(options?.mode === undefined ? {} : { mode: options.mode }),
        previous: Option.none(),
      }),
    )
    const checked = checkerOf(rebuilt(machine.stateSchema))(start)
    if (Result.isFailure(checked)) {
      return yield* new JournalInvalidStartError({
        stream: stream.name,
        at: toWireSegments(machine.stateSchema.ast, checked.failure),
      })
    }
    const recorded = yield* finish(rec, finishOpts(options?.foreignIdentities))
    const initial = {
      index: 0,
      baseRevision: 0,
      endRevision: 0,
      boundary: { _tag: 'Initial' as const },
      recorded,
    }
    const store = yield* JournalStore
    return yield* store.create(
      stream,
      initial,
      normalizeRedactedMarkers(start, machine.stateSchema.ast),
      options?.policy ?? keepAll,
    )
  })

/** Compact a stream according to its retention policy. */
export const compact = (stream: StreamId) =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const snap = yield* store.read(stream)
    const floor = computeRetentionFloor(snap.segments, snap.headRevision, snap.policy)
    if (Option.isNone(floor)) return { droppedSegments: 0, floorRevision: snap.floorRevision }
    const updated = yield* store.truncateBefore(stream, floor.value.floorSegmentIndex)
    return {
      droppedSegments: snap.segments.length - updated.segments.length,
      floorRevision: updated.floorRevision,
    }
  })

const appendInternal = <M extends AnyMachine>(
  s: StreamId,
  m: M,
  message: unknown,
  opts?: AppendOptions<M>,
): Effect.Effect<AppendResult<M>, AppendError, JournalStore> =>
  Effect.gen(function* () {
    const { store, snap, expected, head, state } = yield* readHead(s, m, opts?.expectedRevision)
    const baseRec = yield* Effect.fromResult(
      recording(m, head.recorded.start, {
        mode: head.recorded.mode,
        previous: head.recorded.previous,
      }),
    )
    const rec: Recording<M> = { ...baseRec, state, entries: head.recorded.entries }
    const stepped = yield* Effect.fromResult(
      record(
        rec,
        message,
        opts === undefined
          ? undefined
          : {
              supplied: opts.supplied,
              ...(opts.foreign === undefined ? {} : { foreign: opts.foreign }),
            },
      ),
    )

    if (Result.isFailure(stepped.result) && !snap.policy.keepRefused) {
      return {
        revision: snap.headRevision,
        state,
        result: stepped.result,
        checkpointed: false,
        compacted: false,
      }
    }

    const nextHead = normalizeRedactedMarkers(stepped.recording.state, m.stateSchema.ast)
    const nextRec = yield* finish(stepped.recording, finishOpts(opts?.foreignIdentities))
    const headSegment = {
      index: head.index,
      baseRevision: head.baseRevision,
      endRevision: head.baseRevision + nextRec.entries.length,
      boundary: head.boundary,
      recorded: nextRec,
    }
    const checkpointed = shouldCheckpointOnAppend(
      snap.policy,
      nextRec.entries.length,
      state,
      stepped.recording.state,
      opts?.collapseOnExit,
    )
    const committed = checkpointed
      ? yield* store.commit(s, expected, {
          _tag: 'ExtendAndCheckpoint',
          headSegment,
          checkpointSegment: yield* cutEmpty(
            m,
            headSegment,
            nextHead,
            0,
            { _tag: 'Checkpoint' },
            opts?.foreignIdentities,
          ),
          headState: nextHead,
          appendedEntries: 1,
        })
      : yield* store.commit(s, expected, {
          _tag: 'ExtendHead',
          segment: headSegment,
          headState: nextHead,
          appendedEntries: 1,
        })
    let compacted = false
    if (Option.exists(snap.policy.compactEvery, k => committed.entriesSinceCompact >= k)) {
      const c = yield* compact(s).pipe(
        Effect.catch(() =>
          Effect.succeed({ droppedSegments: 0, floorRevision: committed.floorRevision }),
        ),
      )
      compacted = c.droppedSegments > 0
    }
    return {
      revision: committed.headRevision,
      state: stepped.recording.state,
      result: stepped.result,
      checkpointed,
      compacted,
    }
  })

/** Append a typed wire message to a stream. */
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

/** Install external writes onto a stream without running guards. */
export const install = <M extends AnyMachine>(
  s: StreamId,
  machine: M,
  auth: AuthorityId,
  writes: ReadonlyArray<ObservedWrite>,
  opts?: { readonly expectedRevision?: number; readonly foreignIdentities?: ForeignIds },
) =>
  Effect.gen(function* () {
    try {
      buildHistorySchema(machine)
    } catch (err) {
      if (err instanceof HistorySchemaError) return yield* err
      throw err
    }
    const { store, expected, head, state } = yield* readHead(s, machine, opts?.expectedRevision)
    const ast = machine.stateSchema.ast
    for (const w of writes) {
      if (!isValidWritePlace(ast, w)) {
        return yield* new JournalInstallError({
          stream: s.name,
          reason: 'invalid-write-place',
          at: stopStringPathAtRedacted(ast, w.path),
        })
      }
    }
    let nextState: StateOf<M>
    try {
      nextState = applyObserved(state, writes, { schema: machine.stateSchema })
    } catch {
      return yield* new JournalInstallError({
        stream: s.name,
        reason: 'write-failed',
        at: stopStringPathAtRedacted(ast, writes[0]?.path ?? []),
      })
    }
    const checked = checkerOf(rebuilt(machine.stateSchema))(nextState)
    if (Result.isFailure(checked)) {
      return yield* new JournalInstallError({
        stream: s.name,
        reason: 'invalid-state',
        at: toStringPath(ast, checked.failure),
      })
    }
    const sanitizedWrites = sanitizeObservedWrites(ast, writes)
    const nextHead = normalizeRedactedMarkers(
      applyObserved(state, sanitizedWrites, { schema: machine.stateSchema }),
      ast,
    )
    const seg = yield* cutEmpty(
      machine,
      head,
      nextHead,
      1,
      { _tag: 'Installed', authority: auth, writes: sanitizedWrites },
      opts?.foreignIdentities,
    )
    const committed = yield* pushSeg(store, s, expected, seg, nextHead)
    return { revision: committed.headRevision, state: nextState }
  })

/** Cut an explicit checkpoint segment at the current head revision. */
export const checkpoint = <M extends AnyMachine>(
  s: StreamId,
  m: M,
  opts?: { readonly expectedRevision?: number; readonly foreignIdentities?: ForeignIds },
) =>
  Effect.gen(function* () {
    const { store, expected, head, state } = yield* readHead(s, m, opts?.expectedRevision)
    const norm = normalizeRedactedMarkers(state, m.stateSchema.ast)
    const seg = yield* cutEmpty(m, head, norm, 0, { _tag: 'Checkpoint' }, opts?.foreignIdentities)
    const committed = yield* pushSeg(store, s, expected, seg, norm)
    return { revision: committed.headRevision, segmentIndex: seg.index }
  })

/** Migrate a stream's head segment across `mm` and upcast any in-flight commands. */
export const migrate = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  stream: StreamId,
  mm: MachineMigration<M1, M2, Supplied>,
  options?: {
    readonly expectedRevision?: number
    readonly supplied?: Supplied
    readonly foreign?: ForeignImplementations
    readonly foreignIdentities?: ForeignIds
    readonly migrationDigest?: Digest<'machine-migration'>
    readonly inFlight?: ReadonlyArray<SentCommand<M1>>
  },
) =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const snap = yield* store.read(stream)
    const expected = options?.expectedRevision ?? snap.headRevision
    const head = snap.segments[snap.segments.length - 1]! as JournalSegment<M1>
    const crossed = yield* crossSegment(mm, head.recorded, {
      ...(options?.supplied === undefined ? {} : { supplied: options.supplied }),
      ...(options?.foreign === undefined ? {} : { foreign: options.foreign }),
      ...finishOpts(options?.foreignIdentities),
    })
    const upcast = (options?.inFlight ?? []).map(cmd =>
      upcastCommand(mm, crossed.finalStateV1, cmd, {
        ...(options?.migrationDigest === undefined
          ? {}
          : { migrationDigest: options.migrationDigest }),
        ...(options?.foreign === undefined ? {} : { foreign: options.foreign }),
      }),
    )
    const rev = head.endRevision + 1
    const segment = {
      index: head.index + 1,
      baseRevision: rev,
      endRevision: rev,
      boundary: {
        _tag: 'Migration' as const,
        migration: Option.fromUndefinedOr(options?.migrationDigest),
        fromStateSchema: head.recorded.pins.stateSchema,
        toStateSchema: crossed.segment.pins.stateSchema,
      },
      recorded: crossed.segment,
    }
    const nextHead = normalizeRedactedMarkers(crossed.segment.start, mm.to.stateSchema.ast)
    yield* pushSeg(store, stream, expected, segment, nextHead)
    return { segment, finalStateV1: crossed.finalStateV1, startV2: crossed.segment.start, upcast }
  })

const runMigrationRaw = runMigration as (
  ...args: ReadonlyArray<unknown>
) => Result.Result<unknown, MigrationRefused>

/** Replay a chain of segments spanning one or more `MachineMigration`s. */
export const replayAcross = (
  segments: ReadonlyArray<JournalSegment>,
  migrations: ReadonlyArray<MachineMigration<any, any, any>>,
  options?: {
    readonly supplied?: ReadonlyArray<unknown>
    readonly foreign?: ForeignImplementations
  },
): Result.Result<unknown, ReplayError | MigrationRefused> => {
  if (segments.length === 0) return Result.fail(new ReplayError({ reason: 'out-of-range', at: [] }))
  if (migrations.length === 0)
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  let curM: AnyMachine = migrations[0]!.from
  let migIdx = 0
  const first = replaySegment(curM, segments[0]!.recorded)
  if (Result.isFailure(first)) return first
  let state: unknown = normalizeRedactedMarkers(first.success, curM.stateSchema.ast)

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i]!
    const onNonMig = () => replaySegment(curM, seg.recorded)
    const stepRes: Result.Result<unknown, ReplayError | MigrationRefused> = Match.valueTags(
      seg.boundary,
      {
        Initial: onNonMig,
        Checkpoint: onNonMig,
        Installed: onNonMig,
        Migration: () => {
          const mm = migrations[migIdx]
          if (mm === undefined)
            return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
          const ro = options?.foreign === undefined ? undefined : { foreign: options.foreign }
          const sup = options?.supplied?.[migIdx++]
          const mig = Option.isSome(mm.state.suppliedSchema)
            ? runMigrationRaw(mm.state, state, sup, ro)
            : runMigrationRaw(mm.state, state, ro)
          if (Result.isFailure(mig)) return mig
          curM = mm.to
          let next = mig.success
          for (let j = 0; j < seg.recorded.entries.length; j++) {
            const e = seg.recorded.entries[j]!
            if (
              e.command._tag === 'Rejected' ||
              e.outcome._tag === 'Refused' ||
              e.outcome.writes.length === 0
            )
              continue
            try {
              next = applyObserved(next, e.outcome.writes, { schema: curM.stateSchema })
            } catch {
              return Result.fail(new ReplayError({ reason: 'write-failed', entry: j, at: [] }))
            }
          }
          return Result.succeed(next)
        },
      },
    )
    if (Result.isFailure(stepRes)) return stepRes
    state = normalizeRedactedMarkers(stepRes.success, curM.stateSchema.ast)
  }
  return Result.succeed(state)
}
