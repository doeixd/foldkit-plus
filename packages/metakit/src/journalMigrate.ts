/**
 * Cross-version journal migration (`Journal.migrate`) and multi-version replay
 * (`Journal.replayAcross`).
 */
import { Effect, Match, Option, Result } from 'effect'
import type { Digest } from './hash.js'
import { crossSegment, replaySegment, upcastCommand } from './historyMigrate.js'
import { finish, recording } from './historyRecord.js'
import { isBrandedHistory, ReplayError, type AnyMachine, type SentCommand } from './historyTypes.js'
import { normalizeRedactedMarkers } from './journalRedactNormalize.js'
import { JournalStore } from './journalStore.js'
import { JournalStoreError, type JournalSegment, type StreamId } from './journalTypes.js'
import { run as runMigration } from './migrationRun.js'
import type { MachineMigration, MigrationRefused } from './migrationTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { applyObserved } from './transitionObserve.js'

type ForeignIds = Readonly<Record<string, Option.Option<string>>>

const finishOpts = (f: ForeignIds | undefined) =>
  f === undefined ? undefined : { foreignIdentities: f }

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
    if (snap.segments.length === 0) {
      return yield* new JournalStoreError({
        operation: 'read',
        stream: stream.name,
        detail: 'stream snapshot contains no segments',
      })
    }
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
    const nextHead = normalizeRedactedMarkers(crossed.segment.start, mm.to.stateSchema.ast)
    const scrubbedSegment = Object.is(nextHead, crossed.segment.start)
      ? crossed.segment
      : yield* finish(
          yield* Result.match(
            recording(mm.to, nextHead as never, {
              mode: crossed.segment.mode,
              previous: crossed.segment.previous,
            }),
            {
              onFailure: err => Effect.fail(err),
              onSuccess: rec => Effect.succeed(rec),
            },
          ),
          finishOpts(options?.foreignIdentities),
        )
    const segment = {
      index: head.index + 1,
      baseRevision: rev,
      endRevision: rev,
      boundary: {
        _tag: 'Migration' as const,
        migration: Option.fromUndefinedOr(options?.migrationDigest),
        fromStateSchema: head.recorded.pins.stateSchema,
        toStateSchema: scrubbedSegment.pins.stateSchema,
      },
      recorded: scrubbedSegment,
    }
    yield* store.commit(stream, expected, {
      _tag: 'PushSegment',
      segment,
      headState: nextHead,
      appendedEntries: 0,
    })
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
        Initial: () => Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] })),
        Checkpoint: onNonMig,
        Installed: onNonMig,
        Migration: () => {
          if (!isBrandedHistory(seg.recorded)) {
            return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
          }
          if (seg.recorded._tag !== 'Recorded') {
            return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
          }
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
