/**
 * A runner as `Journal.verify` uses one: what it is and what it answers are
 * read once, held to their shape, and used from the copy, as `journalTake.ts`
 * does with the rest a caller gives.
 */
import { Effect, Option, Result, Schema } from 'effect'
import type { Digest } from './hash.js'
import { resolveBudget, snapshotPayloadOnce, type ResolvedBudget } from './historyBudget.js'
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
  type VerifyBudget,
} from './historyTypes.js'
import { stopWhyWire, WhyWire } from './historyWire.js'
import type { StateSchema } from './journalFold.js'
import { admit } from './journalHead.js'
import { ownList, ownOption } from './journalTake.js'
import { numberOf } from './journalTypes.js'
import type { LowerUnsupportedError } from './passes/error.js'
import type { ForeignFault } from './implementationTable.js'
import type { Transition } from './transitionShape.js'

/** What one step gave, of data the runner does not hold. */
type RunnerAnswer =
  | {
      readonly _tag: 'Admitted'
      /** The state as its Schema admits it; none where it does not. */
      readonly next: Option.Option<unknown>
      readonly emitted: ReadonlyArray<unknown>
    }
  | { readonly _tag: 'Refused'; readonly why: WhyWire }

/** A runner ready to run some arms of a machine. */
export interface OwnPrepared<R> {
  /** The hash of the definition each arm runs by; none where the runner cannot say. */
  readonly hashes: ReadonlyMap<string, Option.Option<string>>
  readonly step: (
    state: unknown,
    command: SentCommand<AnyMachine>,
  ) => Effect.Effect<RunnerAnswer, RunFailed, R>
}

/** A definition the runner cannot run: the pass that refused it, and what of it. */
export interface CannotRun {
  readonly _tag: 'Unsupported'
  readonly refusal: { readonly kind: string; readonly id: string }
}

/** A runner, its fields read. */
interface OwnRunner<R> {
  readonly fidelity: 'full' | 'state-only'
  readonly prepare: (
    machine: AnyMachine,
    arms: ReadonlyArray<TagOf<AnyMachine>>,
    mode: HistoryMode,
  ) => Effect.Effect<OwnPrepared<R>, CannotRun | RunFailed, R>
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

/** What `answer` says. Each part is a copy before the next is read, so reading one cannot change another. */
const ownAnswer = (schema: StateSchema<unknown>, answer: unknown): RunnerAnswer => {
  // cast: each field is held to its own type below
  const given = answer as { readonly [K in '_tag' | 'next' | 'emitted' | 'why']: unknown }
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
    // cast: `ownList` refuses what is no array
    emitted: ownList('emitted', (given.emitted ?? null) as ReadonlyArray<unknown>).value.map(each =>
      snapshotPayloadOnce(each),
    ),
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
        faults: ownList('faults', faults).value.flatMap(({ operation, fault }) =>
          called.has(operation) && FAULTS.includes(fault) ? [{ operation, fault }] : [],
        ),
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

const ownPrepared = <R>(
  machine: AnyMachine,
  arms: ReadonlyArray<TagOf<AnyMachine>>,
  prepared: Prepared<AnyMachine, R>,
): OwnPrepared<R> => {
  // cast: a machine's state Schema decodes its state
  const schema = machine.stateSchema as StateSchema<unknown>
  const called = new Set(
    arms.flatMap(arm => [
      ...foreignNamesOf(
        // cast: each is an arm of the machine's own, whose names do not hang on its types
        machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>,
      ),
    ]),
  )
  const given = prepared.hashes
  const hashes = new Map<string, Option.Option<string>>()
  for (const arm of arms) {
    const hash: Option.Option<Digest<'transition'>> | undefined = given.get(arm)
    hashes.set(arm, hash === undefined ? Option.none() : ownOption(hash))
  }
  return {
    hashes,
    step: (state, command) =>
      // cast: the caller admitted `state` under the Schema of the machine prepared
      prepared.step(state as StateOf<AnyMachine>, command).pipe(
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

/** The limits a verification runs under, each a number. */
export const ownBudget = ({ steps, evaluations }: VerifyBudget): ResolvedBudget =>
  resolveBudget({
    steps: numberOf('budget.steps', steps),
    evaluations: numberOf('budget.evaluations', evaluations),
  })
