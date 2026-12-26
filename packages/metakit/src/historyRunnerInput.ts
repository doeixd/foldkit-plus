/** The runner answers shared by History.verify and Journal.verify. */
import { Effect, Option, Result, Schema } from 'effect'
import { effectOption } from './loweredOption.js'
import type { Digest } from './hash.js'
import { snapshotPayloadOnce } from './historyBudget.js'
import { foreignNamesOf, ownCopy } from './historyRecord.js'
import { RunFailed } from './historyFault.js'
import {
  type AnyMachine,
  type HistoryMode,
  type Prepared,
  type Runner,
  type SentCommand,
  type StateOf,
  type TagOf,
  type TargetIdentity,
  type RawCommand,
  type StepAnswer,
} from './historyTypes.js'
import { stopWhyWire, WhyWire } from './historyWire.js'
import type { StateSchema } from './journalFold.js'
import { admit } from './journalHead.js'
import { ownList, ownOption } from './journalTake.js'
import type { LowerUnsupportedError } from './passes/error.js'
import type { ForeignFault } from './implementationTable.js'
import type { Transition } from './transitionShape.js'

/** What one step gave, of data the runner does not hold. */
type RunnerAnswer<S> =
  | {
      readonly _tag: 'Admitted'
      /** The state as its Schema admits it; none where it does not. */
      readonly next: Option.Option<S>
      readonly emitted: ReadonlyArray<Option.Option<unknown>>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire }

/** A runner ready to run some arms of a machine. */
export interface OwnPrepared<R, M extends AnyMachine = AnyMachine> {
  /** The hash of the definition each arm runs by; none where the runner cannot say. */
  readonly hashes: ReadonlyMap<string, Option.Option<string>>
  readonly step: (
    state: StateOf<M>,
    command: SentCommand<M> | RawCommand,
  ) => Effect.Effect<RunnerAnswer<StateOf<M>>, RunFailed, R>
}

/** A definition the runner cannot run: the pass that refused it, and what of it. */
export interface CannotRun {
  readonly _tag: 'Unsupported'
  readonly refusal: { readonly kind: string; readonly id: string }
}

/** A runner, its fields read. */
interface OwnRunner<R> {
  readonly fidelity: 'full' | 'state-only'
  readonly prepare: <M extends AnyMachine>(
    machine: M,
    arms: ReadonlyArray<TagOf<M>>,
    mode: HistoryMode,
  ) => Effect.Effect<OwnPrepared<R, M>, CannotRun | RunFailed, R>
}

const invalidAnswer = () => new RunFailed({ reason: 'invalid-answer', at: [] })

/** What `read` gives; an answer that cannot be read is an invalid one. */
const answered = <A>(read: () => A): Effect.Effect<A, RunFailed> =>
  Effect.try({ try: read, catch: invalidAnswer })

/** The failure `read` makes of the one a runner gave; one that cannot be read is an invalid answer. */
const failed = <E>(read: () => E): Effect.Effect<never, E | RunFailed> =>
  Effect.flatMap(answered(read), Effect.fail)

/**
 * A reason of the declared shapes. A field no shape declares is dropped, not refused: the log says
 * nothing of it, and a report must not hand on what a runner put there.
 */
const ownWhy = (why: unknown): WhyWire =>
  Schema.decodeUnknownSync(Schema.toType(WhyWire))(snapshotPayloadOnce(why))

// A later record may still differ when this one cannot be compared.
const ownEmission = Option.liftThrowable((value: unknown) => snapshotPayloadOnce(value))

/** What `answer` says. Each part is a copy before the next is read, so reading one cannot change another. */
const ownAnswer = <M extends AnyMachine>(
  schema: StateSchema<StateOf<M>>,
  given: StepAnswer<M>,
): RunnerAnswer<StateOf<M>> => {
  const { _tag } = given
  if (_tag === 'Refused') {
    return { _tag, why: stopWhyWire(ownWhy(given.why), schema.ast) }
  }
  if (_tag !== 'Admitted') throw invalidAnswer()
  return {
    _tag,
    next: Option.flatMap(ownCopy(schema, given.next), next =>
      Result.getSuccess(admit(schema, next)),
    ),
    emitted: ownList('emitted', given.emitted ?? null, ownEmission).value,
  }
}

/**
 * The error of a run, of nothing the runner wrote: an operation is named only
 * where it is one that `called` holds.
 */
const ownFailure = (error: RunFailed, called: ReadonlySet<string>): RunFailed => {
  const { reason, faults } = error
  switch (reason) {
    case 'crashed':
    case 'internal':
      return new RunFailed({ reason, at: [] })
    case 'implementation':
      return new RunFailed({
        reason,
        at: [],
        faults: ownList('faults', faults, ({ operation, fault }) =>
          called.has(operation) && FAULTS.includes(fault) ? [{ operation, fault }] : [],
        ).value.flat(),
      })
    default:
      return invalidAnswer()
  }
}

const FAULTS: ReadonlyArray<ForeignFault['fault']> = ['missing', 'threw', 'ill-typed']

/** Why `prepare` failed, of texts alone. */
const ownRefusal = (error: LowerUnsupportedError | RunFailed): CannotRun | RunFailed => {
  if (error instanceof RunFailed) return ownFailure(error, new Set())
  const { pass, parts, target } = error
  const kind: unknown = pass.id
  const id: unknown = parts[0].at[0] ?? target
  if (typeof kind !== 'string' || typeof id !== 'string') return invalidAnswer()
  return { _tag: 'Unsupported', refusal: { kind, id } }
}

const ownPrepared = <R, M extends AnyMachine>(
  machine: M,
  arms: ReadonlyArray<TagOf<M>>,
  prepared: Prepared<M, R>,
): OwnPrepared<R, M> => {
  const schema: StateSchema<StateOf<M>> = machine.stateSchema
  const called = new Set(
    arms.flatMap(arm => [
      ...foreignNamesOf(
        // cast: each is an arm of the machine's own, whose names do not hang on its types
        machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>,
      ),
    ]),
  )
  const step = prepared.step.bind(prepared)
  const given = prepared.hashes
  const hashes = new Map<string, Option.Option<string>>()
  for (const arm of arms) {
    const hash: Option.Option<Digest<'transition'>> | undefined = given.get(arm)
    hashes.set(arm, hash === undefined ? Option.none() : ownOption(hash))
  }
  return {
    hashes,
    step: (state, command) =>
      step(state, command).pipe(
        Effect.catch(error => failed(() => ownFailure(error, called))),
        Effect.flatMap(answer => answered(() => ownAnswer(schema, answer))),
      ),
  }
}

export const ownRunner = <R>(runner: Runner<R>): OwnRunner<R> => {
  const { fidelity } = runner
  if (fidelity !== 'full' && fidelity !== 'state-only') {
    throw new Error("[metakit/journal] a runner's fidelity must be 'full' or 'state-only'")
  }
  return {
    fidelity,
    prepare: (machine, arms, mode) =>
      runner.prepare(machine, [...arms], mode).pipe(
        Effect.catch(error => failed(() => ownRefusal(error))),
        Effect.flatMap(prepared => answered(() => ownPrepared(machine, arms, prepared))),
      ),
  }
}

/** History also records the runner's target in the certificate. Journal never asks for it. */
export const ownHistoryRunner = <R>(
  given: Runner<R>,
): OwnRunner<R> & {
  readonly target: Option.Option<TargetIdentity>
} => {
  const runner = ownRunner(given)
  const read = effectOption(given.target)
  if (read?.read === 'none') return { ...runner, target: Option.none() }
  if (read?.read !== 'some') throw new TypeError()
  const held = read.held
  if (typeof held !== 'object' || held === null || !('id' in held) || !('version' in held))
    throw new TypeError()
  const { id, version } = held
  if (typeof id !== 'string' || typeof version !== 'string') throw new TypeError()
  return { ...runner, target: Option.some({ id, version }) }
}
