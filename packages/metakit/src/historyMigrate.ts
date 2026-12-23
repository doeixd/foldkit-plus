/**
 * `History` segment crossing and pending-command / in-flight-answer upcasting
 * across a `MachineMigration<M1, M2>` (`replaySegment`, `crossSegment`,
 * `upcastCommand`).
 *
 * Lives in `@doeixd/metakit/history` so `@doeixd/metakit/migration` imports
 * zero `history*` modules.
 */
import { Data, Effect, Match, Option, Result, SchemaAST } from 'effect'
import { evalNode, type ForeignImplementations } from './build.js'
import type { Digest } from './hash.js'
import { requestedIds } from './journalTake.js'
import { hashAny } from './historyEncode.js'
import { findNonIdentityRedactedRead, normalizeRedactedMarkers } from './historyRedactedMarkers.js'
import { computePins, hosted } from './historyRecord.js'
import { getMachineCodecs } from './historySchema.js'
import type { ImplementationError } from './historyFault.js'
import {
  brandHistory,
  FORMAT,
  HistoryEncodeError,
  HistorySchemaError,
  isBrandedHistory,
  ReplayError,
  type AnyMachine,
  type Pins,
  type Recorded,
  type SentCommand,
  type StateOf,
} from './historyTypes.js'
import { stopStringPathAtRedacted } from './historyWire.js'
import type { CarriedPlaces } from './migrationCarried.js'
import { foreignOf, run as runMigration, suppliedOf } from './migrationRun.js'
import { storeTerm } from './migrationStore.js'
import type { MachineMigration, MigrationRefused } from './migrationTypes.js'
import { readForeignOption } from './optionReads.js'
import * as Node from './node.js'
import { heldBefore } from './placeBefore.js'
import { hasOwn } from './platform.js'
import { captureCommand, checkPart, UpcastRefused, type Captured } from './historyUpcastInput.js'
import { applyObserved, observedPlanOf } from './transitionObserve.js'
import type { Transition } from './transitionShape.js'
import type { WholeCheck } from './wholeCheck.js'
import { holdWrite, type WriteHolds } from './writeHoldRun.js'

/** Failure during `History.crossSegment`. */
export class CrossSegmentError extends Data.TaggedError('CrossSegmentError')<{
  readonly reason: 'unbranded' | 'invalid-origin' | 'drifted-pins' | 'redacted-read'
  readonly detail: string
}> {}

export { UpcastRefused } from './historyUpcastInput.js'

/**
 * Fold a single `Recorded<M>` segment's entries from `segment.start`
 * regardless of `segment.previous`, enabling chained `M1 -> M2 -> M3`
 * migrations while keeping `History.replay`'s `has-previous` guard intact.
 */
export const replaySegment = <M extends AnyMachine>(
  machine: M,
  segment: Recorded<M>,
): Result.Result<StateOf<M>, ReplayError> => {
  if (!isBrandedHistory(segment)) {
    return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
  }
  if (segment._tag !== 'Recorded') {
    return Result.fail(new ReplayError({ reason: 'invalid-origin', at: [] }))
  }
  let current: StateOf<M> = segment.start
  const stateAst = machine.stateSchema.ast
  const obsPlan = observedPlanOf(machine.stateSchema)
  for (let i = 0; i < segment.entries.length; i++) {
    const entry = segment.entries[i]!
    if (entry.command._tag === 'Rejected' || entry.outcome._tag === 'Refused') continue
    const { writes } = entry.outcome
    if (writes.length === 0) continue
    try {
      current = applyObserved(current, writes, { plan: obsPlan })
    } catch {
      const firstPath = writes[0]?.path ?? []
      return Result.fail(
        new ReplayError({
          reason: 'write-failed',
          entry: i,
          at: stopStringPathAtRedacted(stateAst, firstPath),
        }),
      )
    }
  }
  return Result.succeed(current)
}

const pinsMatch = (recorded: Pins, expected: Pins): Option.Option<string> => {
  if (recorded.stateSchema !== expected.stateSchema) {
    return Option.some('segment stateSchema pin does not match mm.from.stateSchema')
  }
  for (const tag of Object.keys(expected.arms)) {
    if (!hasOwn(recorded.arms, tag)) {
      return Option.some(`segment is missing arm pin "${tag}"`)
    }
  }
  for (const tag of Object.keys(recorded.arms)) {
    if (!hasOwn(expected.arms, tag)) {
      return Option.some(`segment arm pin "${tag}" is not declared on mm.from`)
    }
    const recHash = recorded.arms[tag]!
    const expHash = expected.arms[tag]!
    if (Option.isSome(recHash) !== Option.isSome(expHash)) {
      return Option.some(`segment arm pin "${tag}" presence differs from mm.from`)
    }
    if (Option.isSome(recHash) && Option.isSome(expHash) && recHash.value !== expHash.value) {
      return Option.some(`segment arm pin "${tag}" hash does not match mm.from`)
    }
  }
  for (const opId of Object.keys(expected.foreign)) {
    if (!hasOwn(recorded.foreign, opId)) {
      return Option.some(`segment is missing foreign pin "${opId}"`)
    }
  }
  for (const opId of Object.keys(recorded.foreign)) {
    const recId = recorded.foreign[opId]!
    const expId = hasOwn(expected.foreign, opId) ? expected.foreign[opId]! : Option.none<string>()
    if (Option.isSome(recId) && (!Option.isSome(expId) || recId.value !== expId.value)) {
      return Option.some(`segment foreign pin "${opId}" does not match mm.from`)
    }
  }
  return Option.none()
}

/**
 * Migrate a recorded `M1` segment's final state across `mm` and start a new
 * `Recorded<M2>` segment whose `previous` is `Option.some(hash(segment))`.
 * Never mutates or rewrites `segment`.
 */
export const crossSegment = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  segment: Recorded<M1>,
  options?: {
    readonly supplied?: Supplied
    readonly foreign?: ForeignImplementations
    readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>>
  },
): Effect.Effect<
  { readonly segment: Recorded<M2>; readonly finalStateV1: StateOf<M1> },
  | MigrationRefused
  | CrossSegmentError
  | ReplayError
  | HistoryEncodeError
  | HistorySchemaError
  | ImplementationError
> => {
  const asked = foreignOf(options)
  const given = suppliedOf(options)
  const ids = requestedIds(options)
  return Effect.gen(function* () {
    if (!isBrandedHistory(segment)) {
      return yield* new CrossSegmentError({
        reason: 'unbranded',
        detail: 'segment is not a branded in-process History',
      })
    }
    if (segment._tag !== 'Recorded') {
      return yield* new CrossSegmentError({
        reason: 'invalid-origin',
        detail: 'expected a Recorded segment',
      })
    }

    yield* Effect.fromResult(getMachineCodecs(mm.to))

    const implementations = yield* Effect.fromResult(asked)
    const foreignIdentities = (yield* ids).value

    const executedArms: Array<string> = []
    for (let i = 0; i < segment.entries.length; i++) {
      const cmd = segment.entries[i]!.command
      if (cmd._tag === 'Sent') {
        if (!hasOwn(segment.pins.arms, cmd.arm)) {
          return yield* new CrossSegmentError({
            reason: 'drifted-pins',
            detail: `segment is missing arm pin "${cmd.arm}" for executed entry ${i}`,
          })
        }
        executedArms.push(cmd.arm)
      }
    }
    const allArms = [...new Set([...executedArms, ...Object.keys(segment.pins.arms)])]

    const expectedPins = yield* computePins(mm.from, allArms, foreignIdentities)
    const drift = pinsMatch(segment.pins, expectedPins)
    if (Option.isSome(drift)) {
      return yield* new CrossSegmentError({ reason: 'drifted-pins', detail: drift.value })
    }

    const rawFinalStateV1 = yield* Effect.fromResult(replaySegment(mm.from, segment))

    const markerPaths: Array<ReadonlyArray<string>> = []
    const normalizedFinalStateV1 = normalizeRedactedMarkers(
      rawFinalStateV1,
      mm.from.stateSchema.ast,
      [],
      markerPaths,
    ) as StateOf<M1>

    const prefixedMarkers = markerPaths.map(p => ['from', ...p])
    const badRead = findNonIdentityRedactedRead(mm.state.transform.node, prefixedMarkers)
    if (Option.isSome(badRead)) {
      return yield* new CrossSegmentError({
        reason: 'redacted-read',
        detail: `migration transform applies a non-identity read to redacted place "${badRead.value.join('.')}" overwritten with REDACTED_MARKER`,
      })
    }

    const suppliedVal = yield* Effect.fromResult(given)
    const migrated = yield* Effect.fromResult(
      hosted(implementations, foreign =>
        Option.isSome(mm.state.suppliedSchema)
          ? (
              runMigration as (
                m: unknown,
                from: unknown,
                supplied: unknown,
                opts: unknown,
              ) => Result.Result<StateOf<M2>, MigrationRefused>
            )(mm.state, normalizedFinalStateV1, suppliedVal, { foreign })
          : (
              runMigration as (
                m: unknown,
                from: unknown,
                opts: unknown,
              ) => Result.Result<StateOf<M2>, MigrationRefused>
            )(mm.state, normalizedFinalStateV1, { foreign }),
      ),
    )
    const startV2 = yield* Effect.fromResult(migrated)

    const previousDigest = yield* hashAny(mm.from, segment).pipe(
      Effect.catchTag('Unhashable', err =>
        Effect.fail(new HistoryEncodeError({ phase: 'hash', detail: err.detail })),
      ),
    )
    const pinsV2 = yield* computePins(mm.to, [], foreignIdentities)

    const nextSegment: Recorded<M2> = brandHistory({
      _tag: 'Recorded' as const,
      format: FORMAT,
      mode: segment.mode,
      pins: pinsV2,
      previous: Option.some(previousDigest),
      start: startV2,
      entries: [],
    })

    return { segment: nextSegment, finalStateV1: normalizedFinalStateV1 }
  })
}

/** A part of a command, as its target's write plan stores it. */
type Part = (plan: Option.Option<WriteHolds>) => unknown
/** A part sent on as it was recorded: it keeps its own forms of absence. */
const recorded =
  (value: unknown): Part =>
  plan =>
    holdWrite(value, heldBefore(value), undefined, Option.getOrUndefined(plan))

const applyHoldAndCheck = (
  part: Part,
  holdPlan: Option.Option<WriteHolds>,
  check: Option.Option<WholeCheck>,
  ast: SchemaAST.AST | undefined,
  migration: Option.Option<Digest<'machine-migration'>>,
  arm: string,
): Result.Result<unknown, UpcastRefused> => {
  const held = part(holdPlan)
  if (Node.isRefusal(held)) {
    return Result.fail(
      new UpcastRefused({ migration, arm, why: 'Invalid', at: [], reason: held.message }),
    )
  }
  return Option.isNone(check)
    ? Result.succeed(held)
    : checkPart(check.value, held, ast, migration, arm, 'Invalid')
}

type RuntimeArm = Transition<unknown, unknown, unknown, unknown>

interface UpcastOptions {
  readonly migrationDigest?: Digest<'machine-migration'>
  readonly foreign?: ForeignImplementations
}

/**
 * Upcast a pending command (or in-flight wait answer) captured under `M1`
 * against the pre-migration state `stateV1` into a `SentCommand<M2>`,
 * or refuse it naming the migration and retired/failing arm.
 */
export const upcastCommand = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  stateV1: StateOf<M1>,
  command: SentCommand<M1>,
  options?: UpcastOptions,
): Result.Result<SentCommand<M2>, UpcastRefused> => {
  return applyUpcast(mm, captureCommand(mm, command), stateV1, options)
}

/** Internal to the journal. Capture a command before the state and migration digest are available. */
export const prepareUpcast = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  command: SentCommand<M1>,
) => {
  const captured = captureCommand(mm, command)
  return (stateV1: StateOf<M1>, options?: UpcastOptions) =>
    applyUpcast(mm, captured, stateV1, options)
}

const applyUpcast = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  captured: Result.Result<Captured, UpcastRefused>,
  stateV1: StateOf<M1>,
  options?: UpcastOptions,
): Result.Result<SentCommand<M2>, UpcastRefused> => {
  const migration = Option.fromUndefinedOr(options?.migrationDigest)
  const refused = ({ arm, why, at, reason }: UpcastRefused) =>
    Result.fail(new UpcastRefused({ migration, arm, why, at, reason }))
  if (Result.isFailure(captured)) return refused(captured.failure)
  const { arm, disp, parts } = captured.success
  const foreignRead = readForeignOption(options)
  if (!foreignRead.ok) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Supplied',
        at: [],
        reason: foreignRead.refusal.message,
      }),
    )
  }
  const foreign = foreignRead.value

  const stateChecked = checkPart(
    mm.state.keeps.from,
    stateV1,
    mm.from.stateSchema.ast,
    migration,
    arm,
    'State',
  )
  if (Result.isFailure(stateChecked)) return Result.fail(stateChecked.failure)
  const stateCopy = stateChecked.success

  if (Result.isFailure(parts)) return refused(parts.failure)
  const { inputCopy, suppliedCopy } = parts.success

  const finishSent = (
    toTag: string,
    input: Part,
    supplied: Part,
    checks: {
      readonly toInputCheck: Option.Option<WholeCheck>
      readonly toInputHoldPlan: Option.Option<WriteHolds>
      readonly toSuppliedCheck: Option.Option<WholeCheck>
      readonly toSuppliedHoldPlan: Option.Option<WriteHolds>
    },
  ): Result.Result<SentCommand<M2>, UpcastRefused> => {
    const toArm = mm.to.transitions[toTag] as RuntimeArm
    const inAst = Option.getOrUndefined(Option.map(toArm.inputSchema, s => s.ast))
    const supAst = Option.getOrUndefined(Option.map(toArm.suppliedSchema, s => s.ast))
    const outInput = applyHoldAndCheck(
      input,
      checks.toInputHoldPlan,
      checks.toInputCheck,
      inAst,
      migration,
      arm,
    )
    if (Result.isFailure(outInput)) return Result.fail(outInput.failure)
    const outSupplied = applyHoldAndCheck(
      supplied,
      checks.toSuppliedHoldPlan,
      checks.toSuppliedCheck,
      supAst,
      migration,
      arm,
    )
    if (Result.isFailure(outSupplied)) return Result.fail(outSupplied.failure)
    return Result.succeed({
      _tag: 'Sent',
      arm: toTag,
      input: outInput.success,
      supplied: outSupplied.success,
    } as SentCommand<M2>)
  }

  return Match.valueTags(disp, {
    Retire: ({ reason }) =>
      Result.fail(new UpcastRefused({ migration, arm, why: 'Retired', at: [], reason })),
    Keep: keep => finishSent(keep.toTag, recorded(inputCopy), recorded(suppliedCopy), keep),
    Upcast: up => {
      const env = { state: stateCopy, input: inputCopy, supplied: suppliedCopy }
      const whenVal = evalNode(up.when.node, env, foreign)
      if (Node.isRefusal(whenVal)) {
        return Result.fail(
          new UpcastRefused({
            migration,
            arm,
            why: 'GuardRefused',
            at: [],
            reason: whenVal.message,
          }),
        )
      }
      if (whenVal !== true) {
        return Result.fail(
          new UpcastRefused({
            migration,
            arm,
            why: 'Guard',
            at: [],
            reason: 'upcast guard evaluated to false',
          }),
        )
      }
      const term =
        (value: unknown, carried: Option.Option<CarriedPlaces>): Part =>
        plan =>
          storeTerm(value, carried, plan, env, foreign)
      const rawInput = evalNode(up.input.node, env, foreign)
      if (Node.isRefusal(rawInput)) {
        return Result.fail(
          new UpcastRefused({
            migration,
            arm,
            why: 'Evaluation',
            at: [],
            reason: rawInput.message,
          }),
        )
      }
      let sentSupplied = recorded(suppliedCopy)
      if (Option.isSome(up.supplied)) {
        const evalSup = evalNode(up.supplied.value.node, env, foreign)
        if (Node.isRefusal(evalSup)) {
          return Result.fail(
            new UpcastRefused({
              migration,
              arm,
              why: 'Evaluation',
              at: [],
              reason: evalSup.message,
            }),
          )
        }
        sentSupplied = term(evalSup, up.suppliedCarried)
      }
      return finishSent(up.toTag, term(rawInput, up.inputCarried), sentSupplied, up)
    },
  })
}
