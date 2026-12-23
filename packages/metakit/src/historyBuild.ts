/**
 * Checked reference-stepping constructors (`History.generated`, `History.witnessTrace`,
 * and `History.witness`) that execute commands through the reference evaluator,
 * enforce schema, arm, mode, redaction, and claim invariants, pin used arms and
 * foreign identities, and brand the result as `Generated<M>` or `Witness<M>`.
 */
import { Effect, Match, Option, Result } from 'effect'
import { givenForeign } from './historyForeign.js'
import type { Authentic } from './made.js'
import { checkedState } from './machineStart.js'
import { isClientArm } from './machineTypes.js'
import { isRefusal } from './nodeOps.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { stepObserved } from './transitionObserve.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { setOwnSafe } from './historyEscape.js'
import { isPortableFinite } from './historyFlow.js'
import { computePins, fallbackObservedWrites, hosted } from './historyRecord.js'
import { getMachineCodecs, hasOnlyCoreOps } from './historySchema.js'
import type { ImplementationError } from './historyFault.js'
import {
  brandHistory,
  FORMAT,
  HistoryEncodeError,
  HistorySchemaError,
  UnrecordableError,
  WitnessError,
  type AnyMachine,
  type ExactEntry,
  type Generated,
  type HistoryMode,
  type Outcome,
  type SentCommand,
  type StateOf,
  type TagOf,
  type Witness,
  type WitnessClaim,
} from './historyTypes.js'
import { isStepOneRefusal, sameSegments, whyToWire } from './historyWire.js'
import { answerUnlike } from './historyWitness.js'

/** Input command for building a `Generated` or multi-entry `Witness` history. */
export type StepCommand<M extends AnyMachine> = SentCommand<M>

/** Structural shape of a prover witness report (type-only; never loads the solver). */
export interface ProverWitnessInput<State> {
  readonly before: State
  readonly input: unknown
  readonly supplied?: unknown
}

const validateStart = <M extends AnyMachine>(
  machine: M,
  start: StateOf<M>,
  label: string,
): Effect.Effect<StateOf<M>, HistoryEncodeError> => {
  try {
    return Effect.succeed(checkedState(machine.stateSchema, start, label))
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return Effect.fail(new HistoryEncodeError({ phase: 'schema', detail }))
  }
}

const stepCommands = <M extends AnyMachine>(
  machine: M,
  start: StateOf<M>,
  commands: ReadonlyArray<StepCommand<M>>,
  mode: HistoryMode,
  implementations: Authentic<ForeignImplementations> | undefined,
): Effect.Effect<
  {
    readonly entries: ReadonlyArray<ExactEntry<M>>
    readonly usedArms: ReadonlyArray<string>
    readonly prevState: StateOf<M>
    readonly lastState: StateOf<M>
  },
  UnrecordableError | HistoryEncodeError | ImplementationError
> =>
  Effect.gen(function* () {
    const entries: Array<ExactEntry<M>> = []
    const usedArms: Array<string> = []
    let prevState = start
    let state = start

    for (let i = 0; i < commands.length; i++) {
      const cmd = commands[i]!
      if (!Object.hasOwn(machine.transitions, cmd.arm)) {
        return yield* new HistoryEncodeError({
          phase: 'schema',
          entry: i,
          detail: `unknown arm "${cmd.arm}"`,
        })
      }
      const tr = machine.transitions[cmd.arm] as Transition<StateOf<M>, unknown, unknown, unknown>
      if (mode === 'client' && !isClientArm(tr)) {
        return yield* new HistoryEncodeError({
          phase: 'schema',
          entry: i,
          detail: `client-mode history cannot send non-client arm "${cmd.arm}"`,
        })
      }

      const supplied = (cmd.supplied ?? {}) as Readonly<Record<string, unknown>>
      const command = {
        _tag: 'Sent',
        arm: cmd.arm,
        input: cmd.input,
        supplied,
      } as SentCommand<M>

      const from = state
      const stepped = yield* Effect.fromResult(
        hosted(implementations, foreign =>
          stepObserved(
            tr,
            from,
            cmd.input,
            ...([supplied, { foreign }] as unknown as Parameters<
              typeof stepObserved<StateOf<M>, unknown, unknown, unknown>
            > extends [any, any, any, ...infer Rest]
              ? Rest
              : never),
          ),
        ),
      )

      prevState = state
      usedArms.push(cmd.arm)

      if (Result.isFailure(stepped)) {
        const { why } = stepped.failure
        if (why._tag === 'Unobservable') {
          const fallback = yield* Effect.fromResult(
            hosted(implementations, foreign =>
              runTransitionStep(tr, from, cmd.input, supplied, { foreign }),
            ),
          )
          if (Result.isSuccess(fallback)) {
            const writes = fallbackObservedWrites(tr, state, fallback.success.state)
            const outcome: Outcome<M> = {
              _tag: 'Admitted',
              writes,
              emitted: fallback.success.emitted as ReadonlyArray<any>,
            }
            entries.push({ command, outcome })
            state = fallback.success.state
            continue
          }
          if (isStepOneRefusal(fallback.failure.why)) {
            return yield* new UnrecordableError({ reason: 'unencodable', at: [] })
          }
          const wire = whyToWire(fallback.failure.why, machine.stateSchema.ast)
          if (Result.isFailure(wire)) return yield* wire.failure
          entries.push({ command, outcome: { _tag: 'Refused', why: wire.success } })
          continue
        }
        if (isStepOneRefusal(why)) {
          return yield* new UnrecordableError({ reason: 'unencodable', at: [] })
        }
        const wire = whyToWire(why, machine.stateSchema.ast)
        if (Result.isFailure(wire)) return yield* wire.failure
        entries.push({ command, outcome: { _tag: 'Refused', why: wire.success } })
        continue
      }

      const outcome: Outcome<M> = {
        _tag: 'Admitted',
        writes: stepped.success.writes,
        emitted: stepped.success.emitted as ReadonlyArray<any>,
      }
      entries.push({ command, outcome })
      state = stepped.success.state
    }

    return { entries, usedArms, prevState, lastState: state }
  })

const cloneFiniteBounds = (
  bounds: Readonly<Record<string, number>>,
): Effect.Effect<Readonly<Record<string, number>>, HistoryEncodeError> => {
  const out: Record<string, number> = {}
  for (const key of Object.keys(bounds)) {
    const val = bounds[key]
    if (!isPortableFinite(val)) {
      return Effect.fail(
        new HistoryEncodeError({
          phase: 'schema',
          detail: `bound "${key}" must be a finite portable number`,
        }),
      )
    }
    setOwnSafe(out, key, val)
  }
  return Effect.succeed(Object.freeze(out))
}

const cloneFiniteAssumptions = (
  assumptions: Readonly<Record<string, string | number | boolean>>,
): Effect.Effect<Readonly<Record<string, string | number | boolean>>, HistoryEncodeError> => {
  const out: Record<string, string | number | boolean> = {}
  for (const key of Object.keys(assumptions)) {
    const val = assumptions[key]!
    if (typeof val === 'number' && !isPortableFinite(val)) {
      return Effect.fail(
        new HistoryEncodeError({
          phase: 'schema',
          detail: `assumption "${key}" must be a finite portable number`,
        }),
      )
    }
    setOwnSafe(out, key, val)
  }
  return Effect.succeed(Object.freeze(out))
}

/**
 * Execute `commands` from `start` through the reference evaluator, recording
 * exact `ObservedWrite`s and emitted records, pinning the used arms, and
 * branding the result as `Generated<M>`.
 */
export const generated = <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  commands: ReadonlyArray<StepCommand<M>>,
  meta: {
    readonly mode?: HistoryMode
    readonly seed: number
    readonly bounds: Readonly<Record<string, number>>
    readonly assumptions: Readonly<Record<string, string | number | boolean>>
  },
): Effect.Effect<
  Generated<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError | ImplementationError
> =>
  Effect.gen(function* () {
    yield* Effect.fromResult(getMachineCodecs(machine))
    if (!isPortableFinite(meta.seed)) {
      return yield* new HistoryEncodeError({
        phase: 'schema',
        detail: 'generated history seed must be a finite portable number',
      })
    }
    const bounds = yield* cloneFiniteBounds(meta.bounds)
    const assumptions = yield* cloneFiniteAssumptions(meta.assumptions)
    const checkedStart = yield* validateStart(machine, start, 'History.generated start')
    const mode = meta.mode ?? 'host'
    const { implementations: table, identities: foreignIdentities } = yield* givenForeign
    const implementations = Option.getOrUndefined(table)

    const { entries, usedArms } = yield* stepCommands(
      machine,
      checkedStart,
      commands,
      mode,
      implementations,
    )
    const pins = yield* computePins(machine, usedArms, foreignIdentities.value)

    return brandHistory({
      _tag: 'Generated' as const,
      format: FORMAT,
      mode,
      pins,
      seed: meta.seed,
      bounds,
      assumptions,
      start: checkedStart,
      entries,
    })
  })

/**
 * Execute `commands` (must be non-empty) from `start` through the reference
 * evaluator, confirm that `claim` stands on the final entry, pin the used
 * arms, and brand the result as `Witness<M>`.
 */
export const witnessTrace = <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  commands: ReadonlyArray<StepCommand<M>>,
  claim: WitnessClaim<M>,
  options?: { readonly mode?: HistoryMode; readonly reached?: boolean },
): Effect.Effect<
  Witness<M>,
  WitnessError | HistorySchemaError | UnrecordableError | HistoryEncodeError | ImplementationError
> =>
  Effect.gen(function* () {
    if (commands.length === 0) {
      return yield* new WitnessError({ reason: 'no-witness', arm: '<empty>' })
    }
    yield* Effect.fromResult(getMachineCodecs(machine))
    if (claim._tag === 'Predicate' && !hasOnlyCoreOps(claim.expr.node)) {
      return yield* new HistoryEncodeError({
        phase: 'expr',
        detail: 'witness Predicate claim may use core operators only',
      })
    }
    const checkedStart = yield* validateStart(machine, start, 'History.witnessTrace start')
    const mode = options?.mode ?? 'host'
    const reached = options?.reached ?? false

    const { implementations: table, identities: foreignIdentities } = yield* givenForeign
    const implementations = Option.getOrUndefined(table)

    const { entries, usedArms, prevState, lastState } = yield* stepCommands(
      machine,
      checkedStart,
      commands,
      mode,
      implementations,
    )
    const lastEntry = entries[entries.length - 1]!
    const lastTag = lastEntry.command.arm
    const lastTr = machine.transitions[lastTag] as Transition<StateOf<M>, unknown, unknown, unknown>

    if (reached) {
      const matchesStart = Option.exists(machine.start, machineStart =>
        Option.isNone(answerUnlike(checkedStart, machineStart)),
      )
      if (!matchesStart) {
        return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: lastTag })
      }
    }

    // A refusal stands for the claim only where the terms gave it.
    const stands = yield* Effect.fromResult(
      hosted(implementations, foreign =>
        Match.valueTags(lastEntry.outcome, {
          Refused: ({ why }) =>
            claim._tag === 'StateInvariant' &&
            why._tag === 'Invalid' &&
            why.origin._tag === claim.origin &&
            sameSegments(why.at, claim.at),
          Admitted: () =>
            Match.valueTags(claim, {
              StateInvariant: () => false,
              Ensures: ({ arm: claimArm }) => {
                if (claimArm !== lastTag || Option.isNone(lastTr.ensures)) return false
                const val = evalNode(
                  lastTr.ensures.value.node,
                  {
                    state: prevState,
                    next: lastState,
                    input: lastEntry.command.input,
                    supplied: lastEntry.command.supplied,
                  },
                  foreign,
                )
                return val === false || val === null || isRefusal(val)
              },
              Predicate: ({ expr }) => {
                const val = evalNode(expr.node, lastState, foreign)
                return val === false || val === null || isRefusal(val)
              },
            }),
        }),
      ),
    )
    if (!stands) {
      return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: lastTag })
    }

    const pins = yield* computePins(machine, usedArms, foreignIdentities.value)

    return brandHistory({
      _tag: 'Witness' as const,
      format: FORMAT,
      mode,
      pins,
      claim,
      reached,
      start: checkedStart,
      entries,
    })
  })

/** Build a branded `Witness<M>` from a prover counterexample, confirming it breaks `claim`. */
export const witness = <M extends AnyMachine>(
  machine: M,
  arm: M['transitions'][TagOf<M>],
  input: ProverWitnessInput<StateOf<M>>,
  claim: WitnessClaim<M>,
  options?: { readonly mode?: HistoryMode; readonly reached?: boolean },
): Effect.Effect<Witness<M>, WitnessError | ImplementationError> =>
  Effect.gen(function* () {
    let tag: TagOf<M> | undefined
    for (const [k, candidate] of Object.entries(machine.transitions)) {
      if (candidate === arm) {
        tag = k as TagOf<M>
        break
      }
    }
    if (tag === undefined) {
      return yield* new WitnessError({ reason: 'no-witness', arm: '<unknown>' })
    }
    const command = {
      _tag: 'Sent',
      arm: tag,
      input: input.input,
      supplied: (input.supplied ?? {}) as Readonly<Record<string, unknown>>,
    } as SentCommand<M>
    return yield* witnessTrace(machine, input.before, [command], claim, options).pipe(
      Effect.mapError(err =>
        Match.valueTags(err, {
          WitnessError: (e): WitnessError | ImplementationError => e,
          ImplementationError: e => e,
          HistoryEncodeError: e =>
            new WitnessError({
              reason: e.phase === 'hash' ? 'unhashable' : 'claim-did-not-stand',
              arm: tag,
            }),
          HistorySchemaError: () => new WitnessError({ reason: 'claim-did-not-stand', arm: tag }),
          UnrecordableError: () => new WitnessError({ reason: 'claim-did-not-stand', arm: tag }),
        }),
      ),
    )
  })
