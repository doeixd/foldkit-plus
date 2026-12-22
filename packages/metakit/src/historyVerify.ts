/** `History.verify`: reruns a history against any `Runner` with finite budget and taint tracking. */
import { Effect, Match, Option, Result } from 'effect'
import { dispatched } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { applyObserved } from './transitionObserve.js'
import type { Transition } from './transitionShape.js'
import { resolveBudget } from './historyBudget.js'
import { hashAny } from './historyEncode.js'
import { findRedactedPlacesInStart } from './historyFlow.js'
import { buildHistoryValueCodec } from './historyRedact.js'
import { containsMutableBuiltin, resolveRequiredForeign } from './historyRecord.js'
import type { AuthoredFor } from './historySignature.js'
import {
  brandVerified,
  Foreign,
  type AnyMachine,
  type Decoded,
  type Difference,
  type History,
  type Outcome,
  type Pins,
  type RawCommand,
  type Reached,
  type RejectedOutcome,
  type Runner,
  type SentCommand,
  type StateOf,
  type StatePredicate,
  type TagOf,
  type Verification,
  type VerificationIdentity,
  type VerificationRun,
  type VerifyBudget,
  type WitnessClaim,
} from './historyTypes.js'
import { equalWhyWire, matchesWhyPattern, stopWhyWire, type WhyWire } from './historyWire.js'
import { snapshotHistory, startedHistory } from './historyReplay.js'
import {
  armReadsTainted,
  checkIdentity,
  checkWitnessClaim,
  clearTaintForWrites,
  commandHasRedacted,
  compareEmitted,
  encodeForCompare,
  findDiffPlaces,
  nodeReadsPostTainted,
  nodeReadsTainted,
  passed,
  pathKey,
  sameInMemoryRedacted,
  writeTargetPaths,
} from './historyWitness.js'

/** Internal `verifySegment` result with final state, taint, and budget usage. */
interface SegmentVerification<M extends AnyMachine> {
  readonly verification: Verification<M>
  readonly finalState: StateOf<M>
  readonly finalTaint: ReadonlySet<string>
  readonly stepsUsed: number
  readonly evaluationsUsed: number
}

/** Internal: verify one segment with optional inherited taint and budget accounting. */
export const verifySegment = <M extends AnyMachine, R = never>(
  machine: M,
  history: History<M> | Decoded<M> | AuthoredFor<M>,
  runner: Runner<R>,
  options: { readonly budget?: VerifyBudget; readonly initialTaint?: ReadonlySet<string> },
): Effect.Effect<SegmentVerification<M>, never, R> =>
  Effect.gen(function* () {
    const { budget, invalid, exceeded } = resolveBudget(options.budget)
    const emptyDrifted: VerificationIdentity = {
      _tag: 'Drifted',
      state: Option.none(),
      arms: [],
      foreign: [],
    }
    const tainted = new Set<string>(options.initialTaint)
    let stepsUsed = 0
    let evaluationsUsed = 0
    let currentState = undefined as unknown as StateOf<M>
    const pack = (verification: Verification<M>): SegmentVerification<M> => ({
      verification,
      finalState: currentState,
      finalTaint: tainted,
      stepsUsed,
      evaluationsUsed,
    })
    const failPack = (id: VerificationIdentity, run: VerificationRun): SegmentVerification<M> =>
      pack({ identity: id, run, verified: Option.none() })
    let h: Decoded<M>
    try {
      h = startedHistory(history as History<M> | Decoded<M>, machine)
    } catch {
      return failPack(emptyDrifted, { _tag: 'Failed', entry: 0, reason: 'invalid-answer' })
    }
    currentState = h.start
    const someDiff = (...d: ReadonlyArray<Difference>): Option.Option<ReadonlyArray<Difference>> =>
      Option.some(d)

    const noInvariants: ReadonlyArray<StatePredicate<M>> = []
    const noClaim = Option.none<WitnessClaim<M>>()
    const meta = Match.valueTags(h, {
      Authored: x => ({
        pins: Option.none<Pins>(),
        invariants: x.invariants as ReadonlyArray<StatePredicate<M>>,
        claim: noClaim,
      }),
      Recorded: x => ({ pins: Option.some(x.pins), invariants: noInvariants, claim: noClaim }),
      Generated: x => ({ pins: Option.some(x.pins), invariants: noInvariants, claim: noClaim }),
      Witness: x => ({
        pins: Option.some(x.pins),
        invariants: noInvariants,
        claim: Option.some(x.claim),
      }),
    })

    if (Option.isSome(invalid)) {
      return failPack(
        Option.isNone(meta.pins) ? { _tag: 'Unpinned' } : emptyDrifted,
        exceeded(invalid.value, 0),
      )
    }

    const foreignSvc = yield* Effect.serviceOption(Foreign)
    const foreignIdentities = Option.match(foreignSvc, {
      onNone: (): Readonly<Record<string, Option.Option<string>>> => ({}),
      onSome: s => s.identities,
    })
    const foreignImpls = Option.match(foreignSvc, {
      onNone: (): ForeignImplementations | undefined => undefined,
      onSome: s => s.implementations,
    })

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
        return failPack(emptyDrifted, { _tag: 'Missing', arm: checked.arm, hash: checked.hash })
      }
      identity = checked.identity
    }

    const preparedRes = yield* runner.prepare(machine, uniqueArms, h.mode).pipe(Effect.result)
    if (Result.isFailure(preparedRes)) {
      const err = preparedRes.failure
      return failPack(identity, {
        _tag: 'Unsupported',
        refusal: { kind: err.pass.id, id: err.parts[0].at[0] ?? err.target },
      })
    }
    const prepared = preparedRes.success

    const stateCodecRes = buildHistoryValueCodec(machine.stateSchema, 'state')
    const stateCodec = Result.isSuccess(stateCodecRes) ? stateCodecRes.success : undefined
    const stateAst = machine.stateSchema.ast

    let compared = 0
    let admittedCount = 0
    const refusedCounts: Record<string, number> = {}
    const skipped = { rejected: 0, redacted: 0, tainted: 0 }

    for (const p of findRedactedPlacesInStart(stateAst, h.start)) tainted.add(pathKey(p))

    let prevState: StateOf<M> = h.start
    let lastAnswer:
      | {
          readonly _tag: 'Admitted'
          readonly next: StateOf<M>
          readonly emitted: ReadonlyArray<unknown>
        }
      | { readonly _tag: 'Refused'; readonly why: WhyWire }
      | undefined
    let lastCommand: SentCommand<M> | undefined

    const finishRun = (run: VerificationRun): Effect.Effect<SegmentVerification<M>, never> =>
      Effect.gen(function* () {
        const base: Verification<M> = { identity, run, verified: Option.none() }
        if (!passed(base)) return pack(base)
        const resolved = resolveRequiredForeign(machine, uniqueArms, foreignIdentities)
        if (Option.isNone(resolved)) return pack(base)
        const hashed = yield* hashAny(machine, h).pipe(Effect.result)
        if (Result.isFailure(hashed)) return pack(base)
        const hasMutable = containsMutableBuiltin(h)
        return pack({
          identity,
          run,
          verified: Option.some(
            brandVerified<M>(
              {
                history: h,
                hash: hashed.success,
                target: runner.target,
                foreignIdentities: resolved.value,
              },
              hasMutable ? sealed => snapshotHistory(sealed, machine) : undefined,
            ),
          ),
        })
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
      return Result.succeed(evalNode(node, env, foreignImpls) === true)
    }

    const checkInvariants = (entry: 'start' | number): Option.Option<VerificationRun> => {
      for (let idx = 0; idx < meta.invariants.length; idx++) {
        const node = meta.invariants[idx]!.node
        if (nodeReadsTainted(node, tainted)) {
          skipped.tainted++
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
    const totalSkipped = () => skipped.rejected + skipped.redacted + skipped.tainted

    for (let i = 0; i < h.entries.length; i++) {
      if (stepsUsed >= budget.steps) {
        return yield* finishRun(exceeded('steps', i))
      }
      stepsUsed++

      const entry = h.entries[i]!
      const cmd = entry.command

      const taintSkippedEntry = (
        arm: Transition<unknown, unknown, unknown, unknown> | undefined,
      ): void => {
        const outcomeOpt: Option.Option<Outcome<M> | RejectedOutcome> =
          'outcome' in entry
            ? Option.some(entry.outcome)
            : Match.valueTags(entry.expect, {
                Exact: ({ outcome }) => Option.some(outcome),
                Admitted: () => Option.none(),
                Refused: () => Option.none(),
              })
        const applied = Option.match(outcomeOpt, {
          onNone: () => false,
          onSome: outcome =>
            Match.valueTags(outcome, {
              Admitted: ({ writes }) => {
                for (const p of writeTargetPaths(writes)) tainted.add(pathKey(p))
                try {
                  currentState = applyObserved(currentState, writes, {
                    schema: machine.stateSchema,
                  })
                } catch {
                  // Tainted fold failure leaves current state tainted.
                }
                return true
              },
              Refused: () => false,
            }),
        })
        if (!applied && arm !== undefined) {
          for (const w of arm.writes) tainted.add(pathKey(w.target))
        }
      }

      let execCmd: SentCommand<M> | RawCommand
      switch (cmd._tag) {
        case 'Rejected':
          skipped.rejected++
          continue
        case 'Sent': {
          const arm = Object.hasOwn(machine.transitions, cmd.arm)
            ? (machine.transitions[cmd.arm] as Transition<unknown, unknown, unknown, unknown>)
            : undefined
          const isRedCmd = arm !== undefined && commandHasRedacted(arm, cmd)
          const isTaintRead = arm !== undefined && armReadsTainted(arm, tainted)
          if (isRedCmd || isTaintRead) {
            if (isRedCmd) skipped.redacted++
            else skipped.tainted++
            taintSkippedEntry(arm)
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
                skipped.tainted++
                taintSkippedEntry(arm)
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

      const stepRes = yield* prepared.step(currentState, execCmd).pipe(Effect.result)
      if (Result.isFailure(stepRes)) {
        return yield* finishRun({ _tag: 'Failed', entry: i, reason: stepRes.failure.reason })
      }

      const normalizedAnswer = Match.valueTags(stepRes.success, {
        Admitted: a => a,
        Refused: ({ why }) => ({ _tag: 'Refused' as const, why: stopWhyWire(why, stateAst) }),
      })

      prevState = currentState
      lastAnswer = normalizedAnswer
      if (execCmd._tag === 'Sent') lastCommand = execCmd

      Match.valueTags(normalizedAnswer, {
        Admitted: () => {
          admittedCount++
        },
        Refused: ({ why }) => {
          refusedCounts[why._tag] = (refusedCounts[why._tag] ?? 0) + 1
        },
      })

      const compareExact = (
        expectedOutcome: Outcome<M>,
      ): Option.Option<ReadonlyArray<Difference>> =>
        Match.valueTags(expectedOutcome, {
          Admitted: exp =>
            Match.valueTags(normalizedAnswer, {
              Refused: () =>
                someDiff({ _tag: 'OutcomeKind', expected: 'Admitted', actual: 'Refused' }),
              Admitted: act => {
                let expectedNext: StateOf<M>
                try {
                  expectedNext = applyObserved(currentState, exp.writes, {
                    schema: machine.stateSchema,
                  })
                } catch {
                  return someDiff({ _tag: 'State', place: [] })
                }
                const expWire = encodeForCompare(stateCodec, expectedNext)
                const actWire = encodeForCompare(stateCodec, act.next)
                if (expWire !== actWire || !sameInMemoryRedacted(expectedNext, act.next)) {
                  const places = findDiffPlaces(expectedNext, act.next, stateAst)
                  return Option.some(places.map(place => ({ _tag: 'State' as const, place })))
                }
                if (runner.fidelity === 'full') {
                  const emitDiff = compareEmitted(exp.emitted, act.emitted)
                  if (Option.isSome(emitDiff)) return emitDiff
                }
                clearTaintForWrites(tainted, exp.writes)
                currentState = act.next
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
                    next: normalizedAnswer.next,
                    input: execCmd.input,
                    supplied: execCmd.supplied,
                  }
                  break
                case 'Raw':
                  postEnv = {
                    state: currentState,
                    next: normalizedAnswer.next,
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
                  skipped.tainted++
                  continue
                }
                const res = evalBool(pNode, postEnv, i)
                if (Result.isFailure(res)) return yield* Effect.fail(res.failure)
                if (!res.success) return someDiff({ _tag: 'Predicate', index: pIdx })
              }
              if (runner.fidelity === 'full' && Option.isSome(emitted)) {
                const emitDiff = compareEmitted(emitted.value, normalizedAnswer.emitted)
                if (Option.isSome(emitDiff)) return emitDiff
              }
              currentState = normalizedAnswer.next
              return Option.none<ReadonlyArray<Difference>>()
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
            return Effect.succeed(Option.none<ReadonlyArray<Difference>>())
          },
        }).pipe(Effect.result)

        if (Result.isFailure(diff)) return yield* finishRun(diff.failure)
        if (Option.isSome(diff.success)) {
          return yield* finishRun({ _tag: 'Differs', entry: i, fields: diff.success.value })
        }

        if (normalizedAnswer._tag === 'Admitted') {
          const invFail = checkInvariants(i)
          if (Option.isSome(invFail)) return yield* finishRun(invFail.value)
        }
      } else {
        const diff = compareExact(entry.outcome as Outcome<M>)
        if (Option.isSome(diff)) {
          return yield* finishRun({ _tag: 'Differs', entry: i, fields: diff.value })
        }
      }

      compared++
    }

    const reached: Reached = { admitted: admittedCount, refused: refusedCounts }
    const partialRun = (): VerificationRun => ({
      _tag: 'Partial',
      fidelity: runner.fidelity,
      compared,
      skipped,
      reached,
    })

    if (totalSkipped() > 0) return yield* finishRun(partialRun())

    if (Option.isSome(meta.claim)) {
      const claim = meta.claim.value
      if (claim._tag === 'Predicate' && nodeReadsTainted(claim.expr.node, tainted)) {
        skipped.tainted++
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

/** Verify a `History<M>`, `Decoded<M>`, or `AuthoredFor<M>` against `machine`. */
export const verify = <M extends AnyMachine, R = never>(
  machine: M,
  history: History<M> | Decoded<M> | AuthoredFor<M>,
  runner: Runner<R>,
  options: { readonly budget?: VerifyBudget } = {},
): Effect.Effect<Verification<M>, never, R> =>
  Effect.map(verifySegment(machine, history, runner, options), r => r.verification)
