/** Recording a live machine run into a `Recorded<M>` history (`recording`, `record`, `finish`). */
import { Effect, identity, Option, Result, SchemaAST, type Schema } from 'effect'
import type { Digest } from './hash.js'
import { requestedIds } from './journalTake.js'
import { dispatched } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import { foreignRunBy } from './nodeReads.js'
import type { ForeignImplementations } from './ops/eval.js'
import { readAt } from './pathStore.js'
import { orThrow, readForeignOption } from './optionReads.js'
import { watched } from './implementationTableMake.js'
import { apart } from './rebuiltAround.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import { ownTransition } from './transitionMade.js'
import { copying, isStop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { stepObserving } from './transitionObserve.js'
import { bySignature, livePlanOf, planAt } from './transitionObservePlan.js'
import { prepareObserved } from './transitionObservePrepare.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { messageRefusal } from './messageRefusal.js'
import { askedAdmission as admission, Refused, type StepResult } from './transitionStep.js'
import { withoutContent } from './historyEntryEncode.js'
import { setOwnSafe } from './historyEscape.js'
import { getMachineCodecs } from './historySchema.js'
import { ImplementationError } from './historyFault.js'
import {
  brandHistory,
  FORMAT,
  HistoryEncodeError,
  HistorySchemaError,
  UnrecordableError,
  type AnyMachine,
  type EmitOfMachine,
  type HistoryMode,
  type Outcome,
  type Pins,
  type Recorded,
  type RecordedEntry,
  type SentCommand,
  type StateOf,
  type TagOf,
} from './historyTypes.js'
import { isStepOneRefusal, toRejectedWhy, whyToWire } from './historyWire.js'

/** Immutable in-progress recording of a machine run. */
export interface Recording<M extends AnyMachine> {
  readonly machine: M
  readonly mode: HistoryMode
  readonly previous: Option.Option<Digest<'history'>>
  readonly start: StateOf<M>
  readonly state: StateOf<M>
  readonly entries: ReadonlyArray<RecordedEntry<M>>
}

/** Result of one `History.record` call: the updated recording and the step's outcome. */
export interface RecordStep<M extends AnyMachine> {
  readonly recording: Recording<M>
  readonly result: Result.Result<StepResult<StateOf<M>, EmitOfMachine<M>>, Refused>
}

/**
 * Begin recording a run of `machine` from `start`.
 * Validates `History.schema(machine)` up front so redaction and secret-flow
 * errors fail immediately before any step runs.
 */
export const recording = <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: {
    readonly mode?: HistoryMode
    readonly previous?: Option.Option<Digest<'history'>>
  },
): Result.Result<Recording<M>, HistorySchemaError> => {
  const built = getMachineCodecs(machine)
  if (Result.isFailure(built)) return Result.fail(built.failure)
  // What a later step runs on is what the history starts from, whatever the caller does to its own value;
  // a start that cannot be read is refused by the first step.
  const held = Option.getOrElse(copied(machine.stateSchema, start), () => start)
  return Result.succeed({
    machine,
    mode: options?.mode ?? 'host',
    previous: options?.previous ?? Option.none(),
    start: held,
    state: held,
    entries: [],
  })
}

/** `value` read once under `schema` into a frozen copy, or none where it cannot be read. */
const copied = <A>(
  schema: Schema.Codec<A, unknown, unknown, unknown>,
  value: A,
  state = copying(),
): Option.Option<A> => {
  const copy = copyUnder(SchemaAST.toType(schema.ast), value, undefined, state)
  // cast: a copy that is no `Stop` is what was read of an `A`
  return isStop(copy) ? Option.none() : Option.some(copy as A)
}

/**
 * `value` read once under `schema` into a copy that shares with it nothing
 * that can change, a `Date` an earlier answer of ours held included; none
 * where it cannot be read.
 */
export const ownCopy = <A>(
  schema: Schema.Codec<A, unknown, unknown, unknown>,
  value: A,
): Option.Option<A> => copied(schema, value, apart())

/** The copy a history keeps of a caller's input or supplied values, read once; none where it could not be read so. */
export const partCopy = <A>(
  schema: Option.Option<Schema.Codec<A, unknown, unknown, unknown>>,
  value: A,
): Option.Option<A> =>
  Option.match(schema, {
    onNone: () => Option.some(value),
    onSome: each => ownCopy(each, value),
  })

/** The writes that took `before` to `after`, without the content of a secret. It throws on a value no history holds. */
const writesWithoutContent = <State>(
  transition: Transition<State, unknown, unknown, unknown>,
  before: State,
  after: State,
): ReadonlyArray<ObservedWrite> => {
  const writes: Array<ObservedWrite> = []
  const plan = Option.getOrUndefined(Option.map(transition.stateSchema, livePlanOf))
  for (const w of transition.writes) {
    const prev = readAt(w.target, before)
    const next = readAt(w.target, after)
    if (Option.isNone(next)) {
      if (Option.isSome(prev)) writes.push({ kind: 'delete', path: w.target })
      continue
    }
    if (Option.isSome(prev) && Object.is(prev.value, next.value)) continue
    writes.push({
      kind: 'path',
      path: w.target,
      // As a write of `stepObserving`: data that spells an envelope is escaped in both.
      value: prepareObserved(withoutContent(next.value), {
        plan: plan === undefined ? undefined : planAt(plan, after, w.target, bySignature),
      }),
    })
  }
  return writes
}

/**
 * A step run once, and its writes as a history holds them: where one writes a
 * secret they are said without its content. No writes where a written value is
 * one no history holds.
 */
export const stepWritten = <State, Emit>(
  transition: Transition<State, unknown, Emit, unknown>,
  state: State,
  input: unknown,
  supplied: unknown,
  options?: { readonly foreign?: ForeignImplementations },
): Result.Result<
  StepResult<State, Emit> & { readonly writes: Option.Option<ReadonlyArray<ObservedWrite>> },
  Refused
> =>
  Result.map(
    stepObserving(transition, state, input, supplied, options),
    ({ unobservable, writes, ...stepped }) => ({
      ...stepped,
      writes: Option.isNone(unobservable)
        ? Option.some(writes)
        : Result.getSuccess(
            Result.try(() => writesWithoutContent(transition, state, stepped.state)),
          ),
    }),
  )

/**
 * What `run` gives with the implementations `foreign` gives, or in place of
 * it the error that one of them failed the run: what such a run gave is no
 * answer, and is not to be kept or reported.
 */
export const hosted = <A>(
  foreign: ForeignImplementations | undefined,
  run: (foreign: ForeignImplementations) => A,
): Result.Result<A, ImplementationError> => {
  const { table, faults } = watched(foreign)
  const ran = run(table)
  return faults.length === 0
    ? Result.succeed(ran)
    : Result.fail(new ImplementationError({ faults: [...faults] }))
}

/**
 * Step `rec` with `message` (and optional host `supplied` / `foreign`),
 * returning the updated immutable `Recording` alongside the step result.
 * Fails with `UnrecordableError` (leaving `rec` intact) if the step produces
 * an unobservable write or an unregistered symbol in a refusal place, and
 * with `ImplementationError` if an implementation the step called was missing,
 * threw or answered outside its operation's result Schema. Throws where
 * `options.foreign` is no table `Operation.implementations` made.
 */
export const record = <M extends AnyMachine>(
  rec: Recording<M>,
  message: unknown,
  options?: {
    readonly supplied?: unknown
    readonly foreign?: ForeignImplementations
  },
): Result.Result<RecordStep<M>, UnrecordableError | ImplementationError> =>
  recordUnder(rec, message, options, orThrow(readForeignOption(options)).value)

/** `record`, for a caller that has read `options.foreign` already. */
export const recordUnder = <M extends AnyMachine>(
  rec: Recording<M>,
  message: unknown,
  options: { readonly supplied?: unknown } | undefined,
  given: ForeignImplementations | undefined,
): Result.Result<RecordStep<M>, UnrecordableError | ImplementationError> =>
  Result.flatMap(
    hosted(given, foreign => recordBy(rec, message, options, { foreign })),
    identity,
  )

const recordBy = <M extends AnyMachine>(
  rec: Recording<M>,
  message: unknown,
  options: { readonly supplied?: unknown } | undefined,
  implementations: { readonly foreign: ForeignImplementations },
): Result.Result<RecordStep<M>, UnrecordableError> => {
  const clientOnly = rec.mode === 'client'
  // cast: `memberName` gives the key the arm has among the machine's own transitions
  const nameOf = (arm: { readonly name: string }) =>
    memberName(rec.machine.transitions, arm, 'History.record', 'arm') as TagOf<M>
  // The arm dispatch looked up, named by the arm itself: the message's tag is never read again.
  let named: Option.Option<TagOf<M>> = Option.none()
  const read = dispatched(
    rec.machine.transitions,
    message as { readonly _tag: string; readonly input: unknown },
    options,
    arm => {
      if (clientOnly && !isClientArm(arm)) return false
      named = Option.some(nameOf(arm))
      return true
    },
  )

  if (!read.ok) {
    const why = messageRefusal(read.why)
    const refused = new Refused({ why })
    const rejWhy = Option.getOrElse(toRejectedWhy(why), () => ({ _tag: 'Input' as const }))
    const entry: RecordedEntry<M> = {
      command: { _tag: 'Rejected', arm: named },
      outcome: { _tag: 'Refused', why: rejWhy },
    }
    return Result.succeed({
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(refused),
    })
  }

  const tag = nameOf(read.arm)
  const transition = ownTransition(
    read.arm as Transition<StateOf<M>, unknown, EmitOfMachine<M>, unknown>,
  )
  const given = (read.supplied ?? {}) as Readonly<Record<string, unknown>>
  const unreadable = (refused: Refused): RecordStep<M> => {
    const why = Option.getOrElse(toRejectedWhy(refused.why), () => ({ _tag: 'Input' as const }))
    const entry: RecordedEntry<M> = {
      command: { _tag: 'Rejected', arm: Option.some(tag) },
      outcome: { _tag: 'Refused', why },
    }
    return {
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(refused),
    }
  }

  // The entry keeps copies no code of the caller's is handed, and each run gets copies of those, so
  // the history holds what ran whatever that code does to its own.
  const inputCopy = partCopy(transition.inputSchema, read.input)
  const suppliedCopy = partCopy(transition.suppliedSchema, given)
  if (Option.isNone(inputCopy) || Option.isNone(suppliedCopy)) {
    // The step never runs on a second reading of what could not be read once. The checks that come
    // first say how such a value is refused; one they let through answered two ways, and no entry says what it is.
    const first = admission(
      transition,
      'Input',
      Option.getOrElse(inputCopy, () => read.input),
    )
    const checked = Result.isFailure(first)
      ? first
      : admission(
          transition,
          'Supplied',
          Option.getOrElse(suppliedCopy, () => given),
        )
    return Result.isFailure(checked)
      ? Result.succeed(unreadable(checked.failure))
      : Result.fail(new UnrecordableError({ reason: 'unencodable', at: [tag] }))
  }
  const input = inputCopy.value
  const supplied = suppliedCopy.value

  const stepped = stepWritten(transition, rec.state, input, supplied, implementations)

  if (Result.isFailure(stepped)) {
    const { why } = stepped.failure
    if (isStepOneRefusal(why)) return Result.succeed(unreadable(stepped.failure))

    const wireWhy = whyToWire(why, rec.machine.stateSchema.ast)
    if (Result.isFailure(wireWhy)) return Result.fail(wireWhy.failure)

    const command = {
      _tag: 'Sent',
      arm: tag,
      input,
      supplied,
    } as SentCommand<M>
    const outcome: Outcome<M> = { _tag: 'Refused', why: wireWhy.success }
    const entry: RecordedEntry<M> = { command, outcome }
    return Result.succeed({
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(stepped.failure),
    })
  }

  const { state: nextState, emitted } = stepped.success
  if (Option.isNone(stepped.success.writes)) {
    return Result.fail(new UnrecordableError({ reason: 'unencodable', at: [tag] }))
  }
  const writes = stepped.success.writes.value
  const command = {
    _tag: 'Sent',
    arm: tag,
    input,
    supplied,
  } as SentCommand<M>
  const outcome: Outcome<M> = { _tag: 'Admitted', writes, emitted }
  const entry: RecordedEntry<M> = { command, outcome }
  return Result.succeed({
    recording: { ...rec, state: nextState, entries: [...rec.entries, entry] },
    result: Result.succeed({ state: nextState, emitted }),
  })
}

/** The `id@version` of each foreign operation a step of `arm` may call. Its `ensures` does not run. */
export const foreignNamesOf = (
  arm: Transition<unknown, unknown, unknown, unknown>,
): ReadonlySet<string> =>
  new Set(
    transitionParts({ ...arm, ensures: Option.none() }).flatMap(({ node }) =>
      foreignRunBy(node).map(Node.foreignName),
    ),
  )

/** The identity of each foreign operation `arms` call, or those that were given none. */
export const resolveRequiredForeign = (
  machine: AnyMachine,
  arms: ReadonlyArray<string>,
  foreignIdentities: Readonly<Record<string, Option.Option<string>>>,
): Result.Result<Readonly<Record<string, string>>, ReadonlyArray<string>> => {
  const required = new Set<string>()
  for (const tag of arms) {
    if (!Object.hasOwn(machine.transitions, tag)) continue
    const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
    for (const name of foreignNamesOf(arm)) required.add(name)
  }
  const resolved: Record<string, string> = {}
  const missing: Array<string> = []
  for (const opName of [...required].sort()) {
    const idOpt = Object.hasOwn(foreignIdentities, opName) ? foreignIdentities[opName] : undefined
    if (idOpt === undefined || Option.isNone(idOpt)) missing.push(opName)
    else setOwnSafe(resolved, opName, idOpt.value)
  }
  return missing.length > 0 ? Result.fail(missing) : Result.succeed(resolved)
}

/** Compute the `Pins` for a machine over the set of arm tags `usedArms`. */
export const computePins = <M extends AnyMachine>(
  machine: M,
  usedArms: ReadonlyArray<string>,
  foreignIdentities?: Readonly<Record<string, Option.Option<string>>>,
): Effect.Effect<Pins, HistoryEncodeError> =>
  Effect.gen(function* () {
    const stateHash = yield* schemaFingerprint(machine.stateSchema).pipe(
      Effect.mapError(err => new HistoryEncodeError({ phase: 'hash', detail: String(err) })),
    )
    const arms: Record<string, Option.Option<Digest<'transition'>>> = {}
    const foreignSet = new Set<string>()
    const uniqueArms = [...new Set(usedArms)].sort()

    for (const tag of uniqueArms) {
      if (!Object.hasOwn(machine.transitions, tag)) continue
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
      const hashed = yield* transitionFingerprint(arm).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
      )
      setOwnSafe(arms, tag, hashed)
      for (const name of foreignNamesOf(arm)) foreignSet.add(name)
    }

    const foreign: Record<string, Option.Option<string>> = {}
    for (const id of [...foreignSet].sort()) {
      const idOpt =
        foreignIdentities !== undefined && Object.hasOwn(foreignIdentities, id)
          ? foreignIdentities[id]!
          : Option.none<string>()
      setOwnSafe(foreign, id, idOpt)
    }

    return { stateSchema: stateHash, arms, foreign }
  })

/** Finalize a `Recording<M>` into a pinned, branded `Recorded<M>` history. */
export const finish = <M extends AnyMachine>(
  rec: Recording<M>,
  options?: { readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>> },
): Effect.Effect<Recorded<M>, HistoryEncodeError> => {
  const ids = requestedIds(options)
  return Effect.gen(function* () {
    const usedArms: Array<string> = []
    for (const entry of rec.entries) {
      if (entry.command._tag === 'Sent') usedArms.push(entry.command.arm)
    }
    const pins = yield* computePins(rec.machine, usedArms, (yield* ids).value)
    return brandHistory({
      _tag: 'Recorded' as const,
      format: FORMAT,
      mode: rec.mode,
      pins,
      previous: rec.previous,
      start: rec.start,
      entries: rec.entries,
    })
  })
}
