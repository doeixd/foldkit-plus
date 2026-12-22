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
import { hashAny } from './historyEncode.js'
import { findNonIdentityRedactedRead, normalizeRedactedMarkers } from './historyRedactedMarkers.js'
import { computePins } from './historyRecord.js'
import { getMachineCodecs } from './historySchema.js'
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
import { stopStringPathAtRedacted, type SegmentWire, type WhyWire } from './historyWire.js'
import type { CarriedPlaces } from './migrationCarried.js'
import { run as runMigration } from './migrationRun.js'
import { storeTerm } from './migrationStore.js'
import { MigrationRefused, MigrationWhy, type MachineMigration } from './migrationTypes.js'
import { readForeignOption } from './readerOptions.js'
import * as Node from './node.js'
import { heldBefore } from './placeBefore.js'
import { hasOwn } from './platform.js'
import { stopSegmentsAtRedacted } from './redactedFlow.js'
import { rebuilt } from './schemaRebuild.js'
import { Segment } from './storedPath.js'
import { applyObserved, observedPlanOf } from './transitionObserve.js'
import type { Transition } from './transitionShape.js'
import { checkerOf, WholeFailure, type WholeCheck } from './wholeCheck.js'
import { holdWrite, type WriteHolds } from './writeHoldRun.js'

/** Failure during `History.crossSegment`. */
export class CrossSegmentError extends Data.TaggedError('CrossSegmentError')<{
  readonly reason: 'unbranded' | 'invalid-origin' | 'drifted-pins' | 'redacted-read'
  readonly detail: string
}> {}

/** A step refusal an upcast passes on, named by the wire's own tags: a name `Why` lacks is an error. */
type StepWhy<Tag extends WhyWire['_tag']> = Tag

/** Failure during `History.upcastCommand`. */
export class UpcastRefused extends Data.TaggedError('UpcastRefused')<{
  readonly migration: Option.Option<Digest<'machine-migration'>>
  readonly arm: string
  readonly why:
    | 'UnknownArm'
    | 'Retired'
    | StepWhy<'State' | 'Input' | 'Supplied' | 'Guard' | 'GuardRefused' | 'Evaluation' | 'Invalid'>
  readonly at: ReadonlyArray<SegmentWire>
  readonly reason?: string | undefined
}> {}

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

const readForeignOnce = (
  options: { readonly foreign?: ForeignImplementations } | undefined,
): Result.Result<ForeignImplementations | undefined, 'threw' | 'invalid'> => {
  const read = readForeignOption(options)
  return read.ok ? Result.succeed(read.value) : Result.fail(read.reason)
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
  MigrationRefused | CrossSegmentError | ReplayError | HistoryEncodeError | HistorySchemaError
> =>
  Effect.gen(function* () {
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

    const foreignResult = readForeignOnce(options)
    if (Result.isFailure(foreignResult)) {
      return yield* new MigrationRefused({
        why:
          foreignResult.failure === 'threw'
            ? MigrationWhy.Unreadable({ stage: 'Supplied', at: [] })
            : MigrationWhy.Supplied({ at: [] }),
      })
    }
    const foreign = foreignResult.success
    const foreignIdentities = options?.foreignIdentities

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

    const runOpts = foreign === undefined ? undefined : { foreign }
    let suppliedVal: unknown
    if (Option.isSome(mm.state.suppliedSchema)) {
      try {
        suppliedVal = options?.supplied
      } catch {
        return yield* new MigrationRefused({
          why: MigrationWhy.Unreadable({ stage: 'Supplied', at: [] }),
        })
      }
    }
    const migrated = Option.isSome(mm.state.suppliedSchema)
      ? (
          runMigration as (
            m: unknown,
            from: unknown,
            supplied: unknown,
            opts: unknown,
          ) => Result.Result<StateOf<M2>, MigrationRefused>
        )(mm.state, normalizedFinalStateV1, suppliedVal, runOpts)
      : (
          runMigration as (
            m: unknown,
            from: unknown,
            opts: unknown,
          ) => Result.Result<StateOf<M2>, MigrationRefused>
        )(mm.state, normalizedFinalStateV1, runOpts)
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

const toWireSegments = (
  ast: SchemaAST.AST | undefined,
  segments: ReadonlyArray<Segment>,
): ReadonlyArray<SegmentWire> =>
  stopSegmentsAtRedacted(ast, segments).map(seg =>
    Segment.$match(seg, {
      Field: ({ name }) =>
        typeof name === 'symbol'
          ? { _tag: 'SymbolField' as const, key: Symbol.keyFor(name) ?? name.description ?? '' }
          : { _tag: 'Field' as const, name },
      Index: ({ index }) => ({ _tag: 'Index' as const, index }),
      Key: ({ key }) => ({ _tag: 'Key' as const, key }),
    }),
  )

const checkPart = (
  check: WholeCheck,
  value: unknown,
  ast: SchemaAST.AST | undefined,
  migration: Option.Option<Digest<'machine-migration'>>,
  arm: string,
  why: 'State' | 'Input' | 'Supplied' | 'Invalid',
): Result.Result<unknown, UpcastRefused> => {
  const checked = check(value)
  if (Result.isSuccess(checked)) return Result.succeed(checked.success)
  const at = WholeFailure.$match(checked.failure, {
    Invalid: ({ at: segs }) => toWireSegments(ast, segs),
    Unreadable: ({ at: segs }) => toWireSegments(ast, segs),
    Unavailable: () => [] as ReadonlyArray<SegmentWire>,
  })
  return Result.fail(new UpcastRefused({ migration, arm, why, at }))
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

/**
 * Upcast a pending command (or in-flight wait answer) captured under `M1`
 * against the pre-migration state `stateV1` into a `SentCommand<M2>`,
 * or refuse it naming the migration and retired/failing arm.
 */
export const upcastCommand = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  stateV1: StateOf<M1>,
  command: SentCommand<M1>,
  options?: {
    readonly migrationDigest?: Digest<'machine-migration'>
    readonly foreign?: ForeignImplementations
  },
): Result.Result<SentCommand<M2>, UpcastRefused> => {
  const migration = Option.fromUndefinedOr(options?.migrationDigest)
  let arm: string
  try {
    arm = command.arm
    // The type stops no JavaScript caller, whose value may be a secret: it is in no error.
    if (typeof arm !== 'string') throw new Error('command.arm must be a text')
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm: '',
        why: 'Invalid',
        at: [],
        reason: 'command.arm is no text that can be read',
      }),
    )
  }
  const foreignResult = readForeignOnce(options)
  if (Result.isFailure(foreignResult)) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Supplied',
        at: [],
        reason:
          foreignResult.failure === 'threw'
            ? 'options.foreign getter threw'
            : 'options.foreign must be an own data property',
      }),
    )
  }
  const foreign = foreignResult.success

  const disp = mm.dispositions.get(arm)
  if (disp === undefined) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'UnknownArm',
        at: [],
        reason: `unknown arm "${arm}"`,
      }),
    )
  }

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

  if (!hasOwn(mm.from.transitions, disp.fromTag)) {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'UnknownArm',
        at: [],
        reason: `unknown arm "${disp.fromTag}"`,
      }),
    )
  }
  const fromArm = mm.from.transitions[disp.fromTag] as RuntimeArm
  let rawInput: unknown
  try {
    rawInput = command.input
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Input',
        at: [],
        reason: 'command.input getter threw',
      }),
    )
  }
  let inputCopy: unknown = rawInput
  if (Option.isSome(fromArm.inputSchema)) {
    const inSchema = fromArm.inputSchema.value
    const checked = checkPart(
      checkerOf(rebuilt(inSchema)),
      rawInput,
      inSchema.ast,
      migration,
      arm,
      'Input',
    )
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    inputCopy = checked.success
  }

  let rawSupplied: unknown
  try {
    rawSupplied = command.supplied
  } catch {
    return Result.fail(
      new UpcastRefused({
        migration,
        arm,
        why: 'Supplied',
        at: [],
        reason: 'command.supplied getter threw',
      }),
    )
  }
  let suppliedCopy: unknown = rawSupplied ?? {}
  if (Option.isSome(fromArm.suppliedSchema)) {
    const supSchema = fromArm.suppliedSchema.value
    const checked = checkPart(
      checkerOf(rebuilt(supSchema)),
      rawSupplied,
      supSchema.ast,
      migration,
      arm,
      'Supplied',
    )
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
    suppliedCopy = checked.success
  }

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
