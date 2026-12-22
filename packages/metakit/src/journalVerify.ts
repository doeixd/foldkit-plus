/**
 * `Journal.verify`: whether a log is what its machine's rules give. It works
 * out every state from the log, runs each command again from the state before
 * it, and compares what the runner gives with the state after it.
 */
import { Effect, Option, Result, SchemaAST } from 'effect'
import { resolveBudget } from './historyBudget.js'
import { decodeRecordedEntry } from './historyEntryDecode.js'
import { runner as referenceRunner } from './historyRunner.js'
import {
  Foreign,
  type AnyMachine,
  type DecodeOptions,
  type Difference,
  type HistoryDecodeError,
  type Outcome,
  type Prepared,
  type Runner,
  type SentCommand,
  type StateOf,
  type TagOf,
  type VerifyBudget,
} from './historyTypes.js'
import { equalWhyWire, stopWhyWire } from './historyWire.js'
import { chosen } from './journalChoose.js'
import { restore } from './journalCodec.js'
import { linkFailure, startFailure } from './journalCompact.js'
import type { LogData } from './journalData.js'
import { afterEntry, startOf, type StateSchema } from './journalFold.js'
import { admit, lent, placeText, samePersisted, secretsAbsent } from './journalHead.js'
import { compareHash, pinsOf, type ForeignIds } from './journalPins.js'
import type {
  GivenStart,
  JournalVerifyReport,
  SegmentRun,
  SegmentVerifyReport,
} from './journalReport.js'
import { routeOf } from './journalRoute.js'
import { liveDifference, partedPlaces } from './journalSame.js'
import { fromLog } from './journalSegment.js'
import { JournalStore, readStream } from './journalStore.js'
import {
  numberOf,
  type BoundaryFailure,
  type JournalFoldError,
  type JournalLog,
  type JournalLogError,
  type JournalNotFoundError,
  type JournalSegment,
  type JournalStoreError,
  type StreamId,
  type StructuralRoute,
} from './journalTypes.js'
import { isWireEscape } from './loweredObservedTable.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { hasOwn, isArray } from './platform.js'
import { isRedactedMarker } from './redactedMarker.js'
import { applyObserved } from './transitionObserve.js'
import type { Transition } from './transitionShape.js'

/** Options of `Journal.verify`. */
export interface JournalVerifyOptions<R = never> {
  readonly budget: VerifyBudget
  readonly runner?: Runner<R>
  /** Machines the stream ran under before, for the segments whose pins the current one does not have. */
  readonly earlier?: ReadonlyArray<AnyMachine>
}

/** Whether `data`, an encoded value, holds the marker a secret leaves. An escaped record of its shape is data. */
const holdsSecret = (data: LogData): boolean => {
  if (typeof data !== 'object' || data === null) return false
  if (isRedactedMarker(data)) return true
  if (isArray(data)) return data.some(holdsSecret)
  // cast: `data` is no list
  const record = data as Readonly<Record<string, LogData>>
  // cast: an escape's `value` is the record it escapes, of encoded values
  const held = isWireEscape(record) ? (record.value as typeof record) : record
  return Object.values(held).some(holdsSecret)
}

/** Counts of one segment's comparisons. */
interface Tally {
  compared: number
  admitted: number
  readonly refused: Record<string, number>
  readonly skipped: { rejected: number; redacted: number; tainted: number }
}

const differs = (entry: number, ...fields: ReadonlyArray<Difference>): SegmentRun => ({
  _tag: 'Differs',
  entry,
  fields,
})

const verifyLog = <R = never>(
  log: JournalLog,
  machine: AnyMachine,
  options: JournalVerifyOptions<R>,
): Effect.Effect<JournalVerifyReport, never, R> =>
  Effect.gen(function* () {
    // cast: the reference runner needs no services
    const runner = (options.runner ?? referenceRunner) as Runner<R>
    const machines = [machine, ...(options.earlier ?? [])]
    const identities = Option.match(yield* Effect.serviceOption(Foreign), {
      onNone: (): ForeignIds => ({}),
      onSome: service => service.identities,
    })
    const { fidelity } = runner
    const { budget, invalid, exceeded } = resolveBudget({
      steps: numberOf('budget.steps', options.budget.steps),
      evaluations: numberOf('budget.evaluations', options.budget.evaluations),
    })
    let stepsUsed = 0

    /** Runs entry `at` again from `before`; none where the runner agrees with `after`, or was not asked. */
    const compareEntry = (
      own: AnyMachine,
      prepared: Prepared<AnyMachine, R>,
      segment: JournalSegment,
      at: number,
      before: unknown,
      after: unknown,
      tally: Tally,
    ): Effect.Effect<
      Option.Option<readonly [SegmentRun, Option.Option<SentCommand<AnyMachine>>]>,
      never,
      R
    > =>
      Effect.gen(function* () {
        const stop = (
          run: SegmentRun,
          ran: Option.Option<SentCommand<AnyMachine>> = Option.none(),
        ) => Option.some([run, ran] as const)
        const raw = segment.entries[at]!
        if (raw.command._tag === 'Rejected') {
          tally.skipped.rejected++
          return Option.none()
        }
        if (holdsSecret(raw.command.input) || holdsSecret(raw.command.supplied)) {
          tally.skipped.redacted++
          return Option.none()
        }
        if (stepsUsed >= budget.steps) return stop(exceeded('steps', at))
        stepsUsed++
        const decoded = yield* Effect.option(decodeRecordedEntry(own, segment.mode, raw, at))
        if (Option.isNone(decoded) || decoded.value.command._tag !== 'Sent') {
          return stop({ _tag: 'NotDecodable', entry: at, reason: 'invalid-command', at: [] })
        }
        const { command } = decoded.value
        // cast: a sent entry decodes to no refusal from before its step
        const outcome = decoded.value.outcome as Outcome<AnyMachine>
        const differ = (...fields: ReadonlyArray<Difference>) =>
          stop(differs(at, ...fields), Option.some(command))
        // cast: a machine's state Schema decodes its state
        const schema = own.stateSchema as StateSchema<unknown>
        const given = yield* Effect.option(lent(schema, before))
        if (Option.isNone(given)) {
          return stop({ _tag: 'NotDecodable', entry: at, reason: 'invalid-state', at: [] })
        }
        // cast: `before` was admitted under the state Schema `own` has
        const step = prepared.step(given.value as StateOf<AnyMachine>, command)
        const stepped = yield* Effect.result(step)
        if (Result.isFailure(stepped)) {
          return stop({ _tag: 'Failed', entry: at, reason: stepped.failure.reason })
        }
        const answer = stepped.success
        if (answer._tag !== outcome._tag) {
          return differ({ _tag: 'OutcomeKind', expected: outcome._tag, actual: answer._tag })
        }
        const { ast } = own.stateSchema
        if (answer._tag === 'Refused' && outcome._tag === 'Refused') {
          const actual = stopWhyWire(answer.why, ast)
          if (fidelity === 'full' && !equalWhyWire(outcome.why, actual)) {
            return differ({ _tag: 'Refusal', expected: outcome.why, actual })
          }
          tally.refused[actual._tag] = (tally.refused[actual._tag] ?? 0) + 1
        }
        if (answer._tag === 'Admitted' && outcome._tag === 'Admitted') {
          const next = yield* Effect.option(secretsAbsent<unknown>(answer.next, ast, []))
          const same = Option.isNone(next)
            ? Option.none<boolean>()
            : yield* samePersisted(schema, after, next.value).pipe(
                Effect.catch(() => Effect.succeed(Option.none<boolean>())),
              )
          if (!Option.contains(same, true)) {
            const places = Option.isNone(next) ? [] : partedPlaces(after, next.value)
            const found = places.length === 0 ? [[]] : places
            return differ(...found.map(place => ({ _tag: 'State' as const, place })))
          }
          if (fidelity === 'full') {
            const emitted = yield* emittedAbsent(own, command.arm, answer.emitted)
            const index = Option.isNone(emitted) ? 0 : firstParted(outcome.emitted, emitted.value)
            if (index !== -1) return differ({ _tag: 'Emitted', index })
          }
          tally.admitted++
        }
        tally.compared++
        return Option.none()
      })

    const boundaryFailures: Array<BoundaryFailure> = []
    const givenStarts: Array<GivenStart> = []
    const segments: Array<SegmentVerifyReport> = []
    let totalCompared = 0
    const totalSkipped = { rejected: 0, redacted: 0, tainted: 0 }
    let previous: Option.Option<{
      readonly segment: JournalSegment
      readonly state: Option.Option<unknown>
    }> = Option.none()

    for (const segment of log.segments) {
      const segmentIndex = segment.index
      const { identity, machine: own, schema } = yield* chosen(segment, machines, identities)
      if (Option.isNone(previous) || segment.boundary._tag === 'Migration') {
        givenStarts.push({ segmentIndex, boundary: segment.boundary._tag })
      }
      if (Option.isSome(previous)) {
        const unlinked = yield* linkFailure(previous.value.segment, segment)
        if (Option.isSome(unlinked)) boundaryFailures.push(unlinked.value)
      }

      const tally: Tally = {
        compared: 0,
        admitted: 0,
        refused: {},
        skipped: { rejected: 0, redacted: 0, tainted: 0 },
      }
      let stopped: Option.Option<SegmentRun> = Option.isNone(own)
        ? Option.some({ _tag: 'NotRun' })
        : Option.map(invalid, which => exceeded(which, 0))
      let route: Option.Option<StructuralRoute> = Option.none()
      let state: Option.Option<unknown> = Option.none()

      if (Option.isSome(schema)) {
        const held = schema.value
        const started = yield* Effect.result(startOf(segment, held))
        const start = Result.isFailure(started)
          ? Result.fail<ReadonlyArray<string>>([])
          : Result.mapError(admit(held, started.success), placeText)
        if (Result.isFailure(start)) {
          stopped = Option.some({ _tag: 'StartRefused', at: start.failure })
        } else {
          state = Option.some(start.success)
          if (Option.isSome(previous) && Option.isSome(previous.value.state)) {
            const parted = yield* startFailure(
              held,
              previous.value.state.value,
              segment,
              start.success,
            ).pipe(
              Effect.catch(() =>
                Effect.succeed(
                  Option.some<BoundaryFailure>({ _tag: 'Incomparable', segmentIndex }),
                ),
              ),
            )
            if (Option.isSome(parted)) boundaryFailures.push(parted.value)
          }
        }

        let prepared: Option.Option<Prepared<AnyMachine, R>> = Option.none()
        if (Option.isSome(own) && Option.isNone(stopped)) {
          // cast: each is an arm of the machine's own; a runner looks them up by name
          const arms = Object.keys(segment.pins.arms).filter(arm =>
            hasOwn(own.value.transitions, arm),
          ) as ReadonlyArray<TagOf<AnyMachine>>
          const ready = yield* Effect.result(runner.prepare(own.value, [...arms], segment.mode))
          if (Result.isFailure(ready)) {
            const { pass, parts, target } = ready.failure
            const refusal = { kind: pass.id, id: parts[0].at[0] ?? target }
            stopped = Option.some({ _tag: 'Unsupported', refusal })
          } else {
            const others = yield* preparedFromOthers(own.value, arms, ready.success)
            if (others.length > 0) stopped = Option.some({ _tag: 'OtherDefinitions', arms: others })
            else prepared = Option.some(ready.success)
          }
        }

        // The states go on being worked out after a difference: the next segment is held to them.
        for (let at = 0; at < segment.entries.length && Option.isSome(state); at++) {
          const before = state.value
          const folded: Result.Result<
            unknown,
            Pick<JournalFoldError, 'reason' | 'at'>
          > = Result.flatMap(afterEntry(segment, held, before, at, applyObserved), next =>
            Object.is(next, before)
              ? Result.succeed(next)
              : Result.mapError(admit(held, next), place => ({
                  reason: 'invalid-state' as const,
                  at: placeText(place),
                })),
          )
          if (Result.isFailure(folded)) {
            state = Option.none()
            const { reason, at: place } = folded.failure
            if (Option.isNone(stopped)) {
              stopped = Option.some({ _tag: 'NotDecodable', entry: at, reason, at: place })
            }
            break
          }
          state = Option.some(folded.success)
          if (Option.isNone(stopped) && Option.isSome(own) && Option.isSome(prepared)) {
            const found = yield* compareEntry(
              own.value,
              prepared.value,
              segment,
              at,
              before,
              folded.success,
              tally,
            )
            if (Option.isSome(found)) {
              const [run, ran] = found.value
              stopped = Option.some(run)
              route = Option.map(ran, command => routeOf(own.value, command))
            }
          }
        }
      }

      const { compared, skipped } = tally
      const reached = { admitted: tally.admitted, refused: tally.refused }
      const skippedAny = skipped.rejected + skipped.redacted > 0
      const run: SegmentRun = Option.getOrElse(stopped, () =>
        skippedAny
          ? { _tag: 'Partial', fidelity, compared, skipped, reached }
          : { _tag: 'Agreed', fidelity, compared, reached },
      )
      totalCompared += compared
      totalSkipped.rejected += skipped.rejected
      totalSkipped.redacted += skipped.redacted
      segments.push({
        segmentIndex,
        baseRevision: segment.baseRevision,
        verification: { identity, run },
        route,
      })
      previous = Option.some({ segment, state })
    }
    return {
      stream: log.stream,
      boundaryFailures,
      givenStarts,
      segments,
      totalCompared,
      totalSkipped,
    }
  })

/** The arms a runner was prepared to run from another definition than `machine`'s, or of which it cannot say. */
const preparedFromOthers = <R>(
  machine: AnyMachine,
  arms: ReadonlyArray<TagOf<AnyMachine>>,
  { hashes }: Prepared<AnyMachine, R>,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.option(pinsOf(machine, arms, undefined)).pipe(
    Effect.map(now =>
      arms.filter(arm => {
        const own = Option.flatMap(now, pins =>
          hasOwn(pins.arms, arm) ? fromLog(pins.arms[arm]!) : Option.none(),
        )
        return compareHash(own, hashes.get(arm) ?? Option.none()) === 'Changed'
      }),
    ),
  )

/** The first place where two lists of decoded records differ to any reader (`sameLive`, as an append reads them back), or -1. */
const firstParted = (stored: ReadonlyArray<unknown>, ran: ReadonlyArray<unknown>): number => {
  const parted = stored.findIndex(
    (each, at) => at >= ran.length || Option.isSome(liveDifference(ran[at], each)),
  )
  return parted === -1 && ran.length > stored.length ? stored.length : parted
}

/** What an arm's step emitted with its secrets absent, as the log holds it. */
const emittedAbsent = (
  machine: AnyMachine,
  tag: string,
  emitted: ReadonlyArray<unknown>,
): Effect.Effect<Option.Option<ReadonlyArray<unknown>>> => {
  if (emitted.length === 0) return Effect.succeed(Option.some(emitted))
  // cast: the machine's own arm
  const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
  if (arm.emits.length === 0) return Effect.succeed(Option.none())
  const ast = SchemaAST.toType(recordsSchemaOf(arm).ast)
  return Effect.option(Effect.forEach(emitted, each => secretsAbsent(each, ast, [])))
}

/** Verify the stream a `JournalStore` holds against `machine`, the one it runs under now. */
export const verify = <R = never>(
  stream: StreamId,
  machine: AnyMachine,
  options: JournalVerifyOptions<R> & {
    /** The index of the first segment to verify; its start is then taken as given. */
    readonly fromSegment?: number
  },
): Effect.Effect<
  JournalVerifyReport,
  JournalNotFoundError | JournalStoreError | JournalLogError,
  JournalStore | R
> =>
  Effect.gen(function* () {
    const store = yield* JournalStore
    const log = yield* readStream(store, stream)
    const fromSegment = numberOf('fromSegment', options.fromSegment)
    const segments =
      fromSegment === undefined
        ? log.segments
        : log.segments.filter(({ index }) => index >= fromSegment)
    return yield* verifyLog({ ...log, segments }, machine, options)
  })

/** Verify the text of a log from anyone, without putting it in a store or giving it back. */
export const verifyDecoded = <R = never>(
  text: string,
  machine: AnyMachine,
  options: JournalVerifyOptions<R> & DecodeOptions,
): Effect.Effect<JournalVerifyReport, HistoryDecodeError, R> =>
  Effect.flatMap(restore(text, options), log => verifyLog(log, machine, options))
