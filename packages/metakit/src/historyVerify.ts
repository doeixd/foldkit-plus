/** `History.verify`: reruns a history against any `Runner` with finite budget and taint tracking. */
import { Effect, Match, Option, Result } from 'effect'
import { ownHistoryRunner } from './historyRunnerInput.js'
import { RunFailed } from './historyFault.js'
import { givenForeign } from './historyForeign.js'
import { dispatched } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import { evalNode } from './ops/eval.js'
import { livePlanOf } from './transitionObservePlan.js'
import { applyWrites } from './transitionObserveReplay.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { resolveBudget } from './historyBudget.js'
import { findRedactedPlacesInStart } from './historyFlow.js'
import { checkIdentity, otherDefinitions } from './historyIdentity.js'
import { hosted, ownCopy } from './historyRecord.js'
import type { ArmSnapshotAsts } from './historySnapshot.js'
import type { AuthoredFor } from './historySignature.js'
import {
  type AnyMachine,
  type Decoded,
  type History,
  type Outcome,
  type RawCommand,
  type Runner,
  type SentCommand,
  type StateOf,
  type TagOf,
  type VerifyBudget,
} from './historyTypes.js'
import { heldTo, saidOutcome, sealed, writesOf } from './historyVerified.js'
import type {
  Difference,
  Reached,
  Verification,
  VerificationIdentity,
  PassedOver,
  VerificationRun,
} from './historyVerdict.js'
import { skippedOf } from './historyVerdict.js'
import { equalWhyWire, matchesWhyPattern, type WhyWire } from './historyWire.js'
import { applyRecorded, snapshotCommand, startedHistory, holdsStandIn } from './historyReplay.js'
import {
  armReadsTainted,
  checkWitnessClaim,
  clearTaintForWrites,
  commandHasRedacted,
  compareEmitted,
  compareStates,
  judgedOf,
  type Judged,
  nodeReadsPostTainted,
  nodeReadsTainted,
  passed,
  pathKey,
  writeTargetPaths,
} from './historyWitness.js'

/** Replay the history against the given machine and runner. */
export const verify = <M extends AnyMachine, R = never>(
  machine: M,
  history: History<M> | Decoded<M> | AuthoredFor<M>,
  given: Runner<R>,
  options: { readonly budget?: VerifyBudget } = {},
): Effect.Effect<Verification<M>, never, R> =>
  Effect.gen(function* () {
    const { budget, invalid, exceeded } = resolveBudget(options.budget)
    const emptyDrifted: VerificationIdentity = {
      _tag: 'Drifted',
      state: Option.none(),
      arms: [],
      foreign: [],
    }
    const tainted = new Set<string>()
    let stepsUsed = 0
    let evaluationsUsed = 0
    const notRun = (identity: VerificationIdentity, run: VerificationRun): Verification<M> => ({
      identity,
      run,
      verified: Option.none(),
    })
    let h: Decoded<M>
    try {
      h = startedHistory(history as History<M> | Decoded<M>, machine)
    } catch {
      return notRun(emptyDrifted, { _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
    }
    let currentState: StateOf<M> = h.start
    const someDiff = (...fields: ReadonlyArray<Difference>): Option.Option<Judged> =>
      Option.some({ _tag: 'Differs', fields })

    const meta = heldTo(h)

    if (Option.isSome(invalid)) {
      return notRun(
        Option.isNone(meta.pins) ? { _tag: 'Unpinned' } : emptyDrifted,
        exceeded(invalid.value, 0),
      )
    }

    const {
      implementations: table,
      identities: { value: foreignIdentities },
      under,
    } = yield* givenForeign
    const implementations = Option.getOrUndefined(table)

    const usedArms: Array<TagOf<M>> = []
    for (const entry of h.entries) {
      if (entry.command._tag === 'Sent') usedArms.push(entry.command.arm as TagOf<M>)
    }
    const uniqueArms = [...new Set(usedArms)]

    let identity: VerificationIdentity
    if (Option.isNone(meta.pins)) {
      identity = { _tag: 'Unpinned' }
    } else {
      const checked = yield* checkIdentity(machine, meta.pins.value, uniqueArms, foreignIdentities)
      if (checked._tag === 'Missing') {
        return notRun(emptyDrifted, { _tag: 'Missing', arm: checked.arm, hash: checked.hash })
      }
      identity = checked.identity
    }

    let runner
    try {
      runner = ownHistoryRunner(given)
    } catch {
      return notRun(identity, { _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
    }
    const preparedRes = yield* under(runner.prepare(machine, uniqueArms, h.mode)).pipe(
      Effect.result,
    )
    if (Result.isFailure(preparedRes)) {
      const err = preparedRes.failure
      if (err instanceof RunFailed)
        return notRun(identity, { _tag: 'Failed', entry: 0, reason: err.reason })
      return notRun(identity, err)
    }
    const prepared = preparedRes.success
    const others = yield* otherDefinitions(machine, uniqueArms, prepared.hashes)
    if (others.length > 0) return notRun(identity, { _tag: 'OtherDefinitions', arms: others })
    const armCache = new Map<string, ArmSnapshotAsts>()

    const stateAst = machine.stateSchema.ast

    let compared = 0
    let admittedCount = 0
    const refusedCounts: Record<string, number> = {}
    const passedOver: Array<PassedOver> = []
    const passOver = (entry: PassedOver['entry'], because: PassedOver['because']): void => {
      passedOver.push({ entry, because })
    }
    /** Whether a step was skipped whose writes the history does not say: `currentState` is without them. */
    let behind = false
    const misfit = (): Judged => ({
      _tag: behind ? 'Incomparable' : 'Differs',
      fields: [{ _tag: 'State', place: [] }],
    })

    for (const p of findRedactedPlacesInStart(stateAst, h.start)) tainted.add(pathKey(p))

    let prevState: StateOf<M> = h.start
    let lastAnswer:
      | {
          readonly _tag: 'Admitted'
          readonly next: StateOf<M>
          readonly emitted: ReadonlyArray<Option.Option<unknown>>
        }
      | { readonly _tag: 'Refused'; readonly why: WhyWire }
      | undefined
    let lastCommand: SentCommand<M> | undefined

    const finishRun = (run: VerificationRun): Effect.Effect<Verification<M>, never> =>
      Effect.gen(function* () {
        const base: Verification<M> = { identity, run, verified: Option.none() }
        if (!passed(base)) return base
        const verified = yield* sealed(machine, h, uniqueArms, foreignIdentities, runner.target)
        return { identity, run, verified }
      })

    const evalBool = (
      node: import('./node.js').Node,
      env: unknown,
      entry: 'start' | number,
    ): Result.Result<boolean, VerificationRun> => {
      if (evaluationsUsed >= budget.evaluations) {
        return Result.fail(exceeded('evaluations', entry === 'start' ? 0 : entry))
      }
      evaluationsUsed++
      return Result.mapError(
        hosted(implementations, foreign => evalNode(node, env, foreign) === true),
        ({ faults }) => ({
          _tag: 'Failed',
          entry: entry === 'start' ? 0 : entry,
          reason: 'implementation',
          faults,
        }),
      )
    }

    const checkInvariants = (entry: 'start' | number): Option.Option<VerificationRun> => {
      for (let idx = 0; idx < meta.invariants.length; idx++) {
        const node = meta.invariants[idx]!.node
        if (nodeReadsTainted(node, tainted)) {
          passOver(entry, 'tainted')
          continue
        }
        const res = evalBool(node, currentState, entry)
        if (Result.isFailure(res)) return Option.some(res.failure)
        if (!res.success) {
          return Option.some({
            _tag: 'Differs',
            entry,
            fields: [{ _tag: 'Invariant', index: idx }],
          })
        }
      }
      return Option.none()
    }

    const startInvFail = checkInvariants('start')
    if (Option.isSome(startInvFail)) return yield* finishRun(startInvFail.value)

    for (let i = 0; i < h.entries.length; i++) {
      if (stepsUsed >= budget.steps) {
        return yield* finishRun(exceeded('steps', i))
      }
      stepsUsed++

      const entry = h.entries[i]!
      const cmd = entry.command

      /** The state after an entry that is not run; what is wrong with its writes, where they do not fit. */
      const taintSkippedEntry = (
        arm: Transition<unknown, unknown, unknown, unknown>,
      ): Option.Option<Judged> => {
        const said = saidOutcome(entry)
        const written = Option.flatMap(said, writesOf)
        if (Option.isNone(written)) {
          for (const w of arm.writes) tainted.add(pathKey(w.target))
          behind = behind || (Option.isNone(said) && arm.writes.length > 0)
          return Option.none()
        }
        for (const p of writeTargetPaths(written.value)) tainted.add(pathKey(p))
        try {
          currentState = applyRecorded(machine.stateSchema, currentState, written.value)
          return Option.none()
        } catch {
          return Option.some(misfit())
        }
      }

      let execCmd: SentCommand<M> | RawCommand
      switch (cmd._tag) {
        case 'Rejected':
          passOver(i, 'rejected')
          continue
        case 'Sent': {
          const arm = Object.hasOwn(machine.transitions, cmd.arm)
            ? (machine.transitions[cmd.arm] as Transition<unknown, unknown, unknown, unknown>)
            : undefined
          const isRedCmd = arm !== undefined && commandHasRedacted(arm, cmd)
          const isTaintRead = arm !== undefined && armReadsTainted(arm, tainted)
          if (arm !== undefined && (isRedCmd || isTaintRead)) {
            passOver(i, isRedCmd ? 'redacted' : 'tainted')
            const wrong = taintSkippedEntry(arm)
            if (Option.isSome(wrong)) return yield* finishRun({ ...wrong.value, entry: i })
            continue
          }
          execCmd = cmd
          break
        }
        case 'Raw': {
          if (tainted.size > 0) {
            const target = dispatched(
              machine.transitions,
              cmd.message,
              cmd.supplied === undefined ? undefined : { supplied: cmd.supplied },
              arm => h.mode !== 'client' || isClientArm(arm),
            )
            if (target.ok) {
              const arm = target.arm as Transition<unknown, unknown, unknown, unknown>
              if (armReadsTainted(arm, tainted)) {
                passOver(i, 'tainted')
                const wrong = taintSkippedEntry(arm)
                if (Option.isSome(wrong)) return yield* finishRun({ ...wrong.value, entry: i })
                continue
              }
            }
          }
          execCmd = cmd
          break
        }
        default:
          return cmd satisfies never
      }

      // Both originals still determine expectations, witnesses and the certificate hash.
      let runnerState: StateOf<M>
      let runnerCommand: SentCommand<M> | RawCommand
      try {
        runnerState = Option.getOrThrow(ownCopy<StateOf<M>>(machine.stateSchema, currentState))
        runnerCommand = snapshotCommand(execCmd, machine, armCache).command
      } catch {
        return yield* finishRun({ _tag: 'Failed', entry: i, reason: 'invalid-answer' })
      }
      const stepRes = yield* under(prepared.step(runnerState, runnerCommand)).pipe(Effect.result)
      if (Result.isFailure(stepRes)) {
        const { reason, faults } = stepRes.failure
        return yield* finishRun({
          _tag: 'Failed',
          entry: i,
          reason,
          ...(faults === undefined ? {} : { faults }),
        })
      }

      const normalizedAnswer = stepRes.success
      prevState = currentState
      if (execCmd._tag === 'Sent') lastCommand = execCmd

      /** Whether the record leaves out the content of a secret this entry was compared at. */
      let withheld = false
      const withhold = () => {
        withheld = true
      }
      const unreadState = Option.some<Judged>({
        _tag: 'Incomparable',
        fields: [{ _tag: 'State', place: [] }],
      })
      const compareEmissions = (
        expected: Option.Option<ReadonlyArray<unknown>>,
        actual: ReadonlyArray<Option.Option<unknown>>,
      ): Option.Option<Judged> => {
        if (runner.fidelity !== 'full') return Option.none()
        if (Option.isSome(expected)) return compareEmitted(expected.value, actual, withhold)
        const index = actual.findIndex(Option.isNone)
        return index === -1
          ? Option.none()
          : Option.some({ _tag: 'Incomparable', fields: [{ _tag: 'Emitted', index }] })
      }

      Match.valueTags(normalizedAnswer, {
        Admitted: () => {
          admittedCount++
        },
        Refused: ({ why }) => {
          refusedCounts[why._tag] = (refusedCounts[why._tag] ?? 0) + 1
        },
      })

      /**
       * The state the history says follows. A secret whose content it does not hold stands in it
       * as such: the state Schema would refuse one, and the answer beside it says what was there.
       */
      const recordedNext = (writes: ReadonlyArray<ObservedWrite>): StateOf<M> => {
        if (!holdsStandIn(writes)) {
          return applyRecorded(machine.stateSchema, currentState, writes)
        }
        return applyWrites(currentState, writes, livePlanOf(machine.stateSchema))
      }

      const compareExact = (expectedOutcome: Outcome<M>): Option.Option<Judged> =>
        Match.valueTags(expectedOutcome, {
          Admitted: exp =>
            Match.valueTags(normalizedAnswer, {
              Refused: () =>
                someDiff({ _tag: 'OutcomeKind', expected: 'Admitted', actual: 'Refused' }),
              Admitted: act => {
                let expectedNext: StateOf<M>
                try {
                  expectedNext = recordedNext(exp.writes)
                } catch {
                  return Option.some(misfit())
                }
                const emissions = compareEmissions(Option.some(exp.emitted), act.emitted)
                if (Option.isNone(act.next)) return judgedOf(unreadState, emissions)
                const judged = judgedOf(
                  compareStates(expectedNext, act.next.value, stateAst, withhold),
                  emissions,
                )
                if (Option.isSome(judged)) return judged
                clearTaintForWrites(tainted, exp.writes)
                currentState = act.next.value
                return Option.none()
              },
            }),
          Refused: exp =>
            Match.valueTags(normalizedAnswer, {
              Admitted: () =>
                someDiff({ _tag: 'OutcomeKind', expected: 'Refused', actual: 'Admitted' }),
              Refused: act =>
                runner.fidelity === 'full' && !equalWhyWire(exp.why, act.why)
                  ? someDiff({ _tag: 'Refusal', expected: exp.why, actual: act.why })
                  : Option.none(),
            }),
        })

      if ('expect' in entry) {
        const diff = yield* Match.valueTags(entry.expect, {
          Exact: ({ outcome }) => Effect.succeed(compareExact(outcome)),
          Admitted: ({ predicates, emitted }) =>
            Effect.gen(function* () {
              if (normalizedAnswer._tag !== 'Admitted') {
                return someDiff({ _tag: 'OutcomeKind', expected: 'Admitted', actual: 'Refused' })
              }
              const emissions = compareEmissions(emitted, normalizedAnswer.emitted)
              if (Option.isNone(normalizedAnswer.next)) return judgedOf(unreadState, emissions)
              let postEnv: {
                readonly state: StateOf<M>
                readonly next: StateOf<M>
                readonly input: unknown
                readonly supplied: unknown
              }
              switch (execCmd._tag) {
                case 'Sent':
                  postEnv = {
                    state: currentState,
                    next: normalizedAnswer.next.value,
                    input: execCmd.input,
                    supplied: execCmd.supplied,
                  }
                  break
                case 'Raw':
                  postEnv = {
                    state: currentState,
                    next: normalizedAnswer.next.value,
                    input: undefined,
                    supplied: {},
                  }
                  break
                default:
                  return execCmd satisfies never
              }
              for (let pIdx = 0; pIdx < predicates.length; pIdx++) {
                const pNode = predicates[pIdx]!.node
                if (nodeReadsPostTainted(pNode, tainted)) {
                  passOver(i, 'tainted')
                  continue
                }
                const res = evalBool(pNode, postEnv, i)
                if (Result.isFailure(res)) return yield* Effect.fail(res.failure)
                if (!res.success) return someDiff({ _tag: 'Predicate', index: pIdx })
              }
              if (Option.isSome(emissions)) return emissions
              currentState = normalizedAnswer.next.value
              return Option.none<Judged>()
            }),
          Refused: ({ pattern }) => {
            if (normalizedAnswer._tag !== 'Refused') {
              return Effect.succeed(
                someDiff({ _tag: 'OutcomeKind', expected: 'Refused', actual: 'Admitted' }),
              )
            }
            if (runner.fidelity === 'full' && !matchesWhyPattern(pattern, normalizedAnswer.why)) {
              return Effect.succeed(
                someDiff({ _tag: 'Refusal', expected: pattern, actual: normalizedAnswer.why }),
              )
            }
            return Effect.succeed(Option.none<Judged>())
          },
        }).pipe(Effect.result)

        if (Result.isFailure(diff)) return yield* finishRun(diff.failure)
        if (Option.isSome(diff.success)) {
          return yield* finishRun({ ...diff.success.value, entry: i })
        }

        if (normalizedAnswer._tag === 'Admitted') {
          const invFail = checkInvariants(i)
          if (Option.isSome(invFail)) return yield* finishRun(invFail.value)
        }
      } else {
        const diff = compareExact(entry.outcome as Outcome<M>)
        if (Option.isSome(diff)) {
          return yield* finishRun({ ...diff.value, entry: i })
        }
      }

      lastAnswer = Match.valueTags(normalizedAnswer, {
        Admitted: answer => ({ ...answer, next: currentState }),
        Refused: answer => answer,
      })
      if (withheld) passOver(i, 'withheld')
      else compared++
    }

    const reached: Reached = { admitted: admittedCount, refused: refusedCounts }
    const partialRun = (): VerificationRun => ({
      _tag: 'Partial',
      fidelity: runner.fidelity,
      compared,
      skipped: skippedOf(passedOver),
      passedOver,
      reached,
    })

    if (passedOver.length > 0) return yield* finishRun(partialRun())

    if (Option.isSome(meta.claim)) {
      const claim = meta.claim.value
      if (claim._tag === 'Predicate' && nodeReadsTainted(claim.expr.node, tainted)) {
        passOver(h.entries.length === 0 ? 'start' : h.entries.length - 1, 'tainted')
        return yield* finishRun(partialRun())
      }
      if (h.entries.length === 0 || lastAnswer === undefined) {
        return yield* finishRun({
          _tag: 'Differs',
          entry: 0,
          fields: [{ _tag: 'WitnessClaim', claim: claim._tag }],
        })
      }
      const lastIdx = h.entries.length - 1
      const standsRes = checkWitnessClaim(
        machine,
        claim,
        lastAnswer,
        prevState,
        lastCommand,
        lastIdx,
        evalBool,
      )
      if (Result.isFailure(standsRes)) return yield* finishRun(standsRes.failure)
      if (!standsRes.success) {
        return yield* finishRun({
          _tag: 'Differs',
          entry: lastIdx,
          fields: [{ _tag: 'WitnessClaim', claim: claim._tag }],
        })
      }
    }

    return yield* finishRun({
      _tag: 'Agreed',
      fidelity: runner.fidelity,
      compared,
      reached,
    })
  })
