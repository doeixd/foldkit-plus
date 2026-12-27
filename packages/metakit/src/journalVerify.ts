/**
 * `Journal.verify`: whether a log is what its machine's rules give. It works
 * out every state from the log, runs each command again from the state before
 * it, and compares what the runner gives with the state after it.
 */
import { Effect, Match, Option, Result, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import type { Hashable } from './hash.js'
import { decodeRecordedEntry } from './historyEntryDecode.js'
import { entryEncoders } from './historyEntryEncode.js'
import { otherDefinitions } from './historyIdentity.js'
import { runner as referenceRunner } from './historyRunner.js'
import { RunFailed } from './historyFault.js'
import { givenForeign } from './historyForeign.js'
import {
  type AnyMachine,
  type DecodeOptions,
  type HistoryDecodeError,
  type Outcome,
  type Runner,
  type SentCommand,
  type TagOf,
  type VerifyBudget,
} from './historyTypes.js'
import { skippedOf, type Difference, type PassedOver } from './historyVerdict.js'
import { holdsPart } from './heldParts.js'
import { holdsStandIn } from './redactedStandIn.js'
import { storedByGuess } from './historySpelling.js'
import { compareEmitted } from './historyWitness.js'
import { equalWhyWire } from './historyWire.js'
import { chosen } from './journalChoose.js'
import { restore } from './journalCodec.js'
import { linkFailure, startFailure } from './journalCompact.js'
import { afterEntry, startOf, type StateSchema } from './journalFold.js'
import {
  admit,
  lent,
  placeText,
  recordedDifference,
  secretsAbsent,
  stateDifference,
} from './journalHead.js'
import type {
  GivenStart,
  JournalVerifyReport,
  SegmentRun,
  SegmentVerifyReport,
} from './journalReport.js'
import { routeOf } from './journalRoute.js'
import { resolveBudget, type ResolvedBudget } from './historyBudget.js'
import { ownRunner, type OwnPrepared } from './historyRunnerInput.js'
import { JournalStore, readStream } from './journalStore.js'
import { liveDifference } from './journalSame.js'
import { ownList, ownStream } from './journalTake.js'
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
import { hasOwn } from './platform.js'
import { collectRedactedPaths } from './redactedFlow.js'
import { livePlanOf } from './transitionObservePlan.js'
import { applyWrites } from './transitionObserveReplay.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'

/** Options of `Journal.verify`. */
export interface JournalVerifyOptions<R = never> {
  readonly budget: VerifyBudget
  readonly runner?: Runner<R>
  /** Machines the stream ran under before, for the segments whose pins the current one does not have. */
  readonly earlier?: ReadonlyArray<AnyMachine>
}

/** Counts of one segment's comparisons. */
interface Tally {
  compared: number
  admitted: number
  readonly refused: Record<string, number>
  readonly passedOver: Array<PassedOver>
}

/** Whether `arm` can be given a secret. */
const takesSecret = (arm: Transition<unknown, unknown, unknown, unknown>): boolean =>
  [arm.inputSchema, arm.suppliedSchema].some(schema =>
    Option.exists(schema, ({ ast }) => collectRedactedPaths(SchemaAST.toType(ast), []).length > 0),
  )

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
    const { fidelity, prepare } = ownRunner((options.runner ?? referenceRunner) as Runner<R>)
    const machines = [machine, ...ownList('earlier', options.earlier).value]
    // Read before any machine is chosen, so every segment is held to the same ones.
    const { identities, under } = yield* givenForeign
    const { budget, invalid, exceeded } = ownBudget(options.budget)
    let stepsUsed = 0

    /** Runs entry `at` again from `before`; none where the runner agrees with `after`, or was not asked. */
    const compareEntry = (
      own: AnyMachine,
      prepared: OwnPrepared<R>,
      segment: JournalSegment,
      at: number,
      before: unknown,
      after: unknown,
      tally: Tally,
    ): Effect.Effect<
      Option.Option<readonly [SegmentRun, Option.Option<StructuralRoute>]>,
      never,
      R
    > =>
      Effect.gen(function* () {
        const stop = (run: SegmentRun, route: Option.Option<StructuralRoute> = Option.none()) =>
          Option.some([run, route] as const)
        const raw = segment.entries[at]!
        if (raw.command._tag === 'Rejected') {
          tally.passedOver.push({ entry: at, because: 'rejected' })
          return Option.none()
        }
        const place = { entry: at, arm: Option.some(raw.command.arm) }
        const spelled = (detail: string) => stop({ _tag: 'SpelledOtherwise', ...place, detail })
        const taken = yield* Effect.result(
          Effect.all([
            decodeRecordedEntry(own, segment.mode, raw, at),
            entryEncoders(own, segment.mode),
          ]),
        )
        if (Result.isFailure(taken)) {
          const { failure } = taken
          if (failure._tag === 'HistoryDecodeError' && failure.phase === 'spelled-otherwise') {
            return spelled(failure.detail)
          }
        }
        if (Result.isFailure(taken) || taken.success[0].command._tag !== 'Sent') {
          return stop({ _tag: 'NotDecodable', entry: at, reason: 'invalid-command', at: [] })
        }
        const [decoded, { encodeSent }] = taken.success
        // cast: narrowed above, through the tuple
        const command = decoded.command as SentCommand<AnyMachine>
        // Read before the runner has the command, which may be another afterwards.
        const { arm: name } = command
        // cast: the decoder found the arm in `own`
        const arm = own.transitions[name] as Transition<unknown, unknown, unknown, unknown>
        if (takesSecret(arm)) {
          // A secret is written as a marker and read as absent, so what was read writes another text
          // than the log holds. Without its secret, the step is another step than the one that ran.
          const written = yield* Effect.option(encodeSent(command, at))
          if (!Option.exists(written, text => sameText(raw.command, text))) {
            tally.passedOver.push({ entry: at, because: 'redacted' })
            return Option.none()
          }
        }
        if (stepsUsed >= budget.steps) return stop(exceeded('steps', at))
        stepsUsed++
        // cast: a sent entry decodes to no refusal from before its step
        const outcome = decoded.outcome as Outcome<AnyMachine>
        // The command that was run may be another by now, so its place is that of the one recorded.
        const differ = (...fields: ReadonlyArray<Difference>) =>
          Effect.map(Effect.option(decodeRecordedEntry(own, segment.mode, raw, at)), again =>
            stop(
              differs(at, ...fields),
              Option.flatMap(again, recorded =>
                Match.valueTags(recorded.command, {
                  Sent: sent => Option.some(routeOf(own, sent)),
                  Rejected: () => Option.none(),
                }),
              ),
            ),
          )
        // cast: a machine's state Schema decodes its state
        const schema = own.stateSchema as StateSchema<unknown>
        const given = yield* Effect.option(lent(schema, before))
        if (Option.isNone(given)) {
          return stop({ _tag: 'NotDecodable', entry: at, reason: 'invalid-state', at: [] })
        }
        const stepped = yield* Effect.result(under(prepared.step(given.value, command)))
        if (Result.isFailure(stepped)) {
          const { reason, faults } = stepped.failure
          return stop({
            _tag: 'Failed',
            entry: at,
            reason,
            ...(faults === undefined ? {} : { faults }),
          })
        }
        const answer = stepped.success
        const anotherKind = () =>
          differ({ _tag: 'OutcomeKind', expected: outcome._tag, actual: answer._tag })
        if (answer._tag === 'Refused') {
          if (outcome._tag !== 'Refused') {
            const guessed = storedByGuess(place, answer.why)
            return Option.isSome(guessed) ? spelled(guessed.value) : yield* anotherKind()
          }
          if (fidelity === 'full' && !equalWhyWire(outcome.why, answer.why)) {
            return yield* differ({ _tag: 'Refusal', expected: outcome.why, actual: answer.why })
          }
          tally.refused[answer.why._tag] = (tally.refused[answer.why._tag] ?? 0) + 1
          tally.compared++
          return Option.none()
        }
        const emitted = Option.all(answer.emitted)
        if (Option.isNone(emitted))
          return stop({ _tag: 'Failed', entry: at, reason: 'invalid-answer' })
        if (outcome._tag !== 'Admitted') return yield* anotherKind()
        // The log's states hold no secret, and neither did this command. Below, both sides are compared
        // without their secrets, so where each has one is asked first, of the writes as the log has them.
        let withheld = false
        if (Option.isSome(answer.next)) {
          const { value: held } = answer.next
          const parted =
            holdsStandIn(outcome.writes) || holdsSecret(held)
              ? secretsParted(schema, before, outcome.writes, held, () => (withheld = true))
              : Option.none()
          if (Option.isSome(parted)) return yield* differ({ _tag: 'State', place: parted.value })
        }
        const next = Option.isNone(answer.next)
          ? answer.next
          : yield* Effect.option(secretsAbsent(answer.next.value, own.stateSchema.ast, []))
        const parted = Option.isNone(next)
          ? Option.none()
          : Option.flatten(yield* Effect.option(stateDifference(schema, after, next.value)))
        const places = Option.getOrElse(parted, () => [[]])
        if (places.length > 0) {
          return yield* differ(...places.map(place => ({ _tag: 'State' as const, place })))
        }
        if (fidelity === 'full') {
          const judged = compareEmitted(
            outcome.emitted,
            answer.emitted,
            () => (withheld = true),
            place,
          )
          if (Option.isSome(judged)) {
            const found = judged.value
            switch (found._tag) {
              case 'SpelledOtherwise':
                return spelled(found.detail)
              case 'Differs':
              case 'Incomparable':
                return yield* differ(...found.fields)
            }
          }
        }
        tally.admitted++
        if (withheld) tally.passedOver.push({ entry: at, because: 'withheld' })
        else tally.compared++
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
        passedOver: [],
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

        let prepared: Option.Option<OwnPrepared<R>> = Option.none()
        if (Option.isSome(own) && Option.isNone(stopped)) {
          // cast: each is an arm of the machine's own; a runner looks them up by name
          const arms = Object.keys(segment.pins.arms).filter(arm =>
            hasOwn(own.value.transitions, arm),
          ) as ReadonlyArray<TagOf<AnyMachine>>
          const ready = yield* Effect.result(under(prepare(own.value, arms, segment.mode)))
          if (Result.isFailure(ready)) {
            const { failure } = ready
            stopped = Option.some(
              failure instanceof RunFailed
                ? { _tag: 'Failed', entry: 0, reason: failure.reason }
                : failure,
            )
          } else {
            const others = yield* otherDefinitions(own.value, arms, ready.success.hashes)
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
          > = Result.flatMap(afterEntry(segment, held, before, at), next =>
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
              route = ran
            }
          }
        }
      }

      const { compared, passedOver } = tally
      const skipped = skippedOf(passedOver)
      const reached = { admitted: tally.admitted, refused: tally.refused }
      const run: SegmentRun = Option.getOrElse(stopped, () =>
        passedOver.length > 0
          ? { _tag: 'Partial', fidelity, compared, skipped, passedOver, reached }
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

/**
 * The first place where `answered` is not what `writes` make of `before`, a secret whose content they
 * leave out taken for any at its own place, of which `withheld` is told; the root where they do not fit.
 */
const secretsParted = (
  schema: StateSchema<unknown>,
  before: unknown,
  writes: ReadonlyArray<ObservedWrite>,
  answered: unknown,
  withheld: () => void,
): Option.Option<ReadonlyArray<string>> => {
  try {
    const expected = applyWrites(before, writes, livePlanOf(schema))
    return liveDifference(expected, answered, { secrets: { withheld }, unread: 'passed' })
  } catch {
    return Option.some([])
  }
}

const holdsSecret = (value: unknown): boolean => holdsPart(value, isEffectRedacted)

/** Whether two texts, both as the log holds them, are one. */
const sameText = (a: Hashable, b: Hashable): boolean =>
  Option.exists(recordedDifference(a, b), parted => parted.length === 0)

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
    const log = yield* readStream(store, ownStream(stream))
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

/** The limits a verification runs under, each a number. */
const ownBudget = ({ steps, evaluations }: VerifyBudget): ResolvedBudget =>
  resolveBudget({
    steps: numberOf('budget.steps', steps),
    evaluations: numberOf('budget.evaluations', evaluations),
  })
