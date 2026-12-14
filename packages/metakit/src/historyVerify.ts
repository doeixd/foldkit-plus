/**
 * `History.verify`: reruns a `History<M>` or `Decoded<M>` against any `Runner`,
 * keeping identity (pins) apart from execution (`Agreed`, `Partial`, `Differs`,
 * `Unsupported`, `Missing`, `Exceeded`, `Failed`), enforcing a required finite
 * budget, tracking taint from redacted `start` places and skipped entries, and
 * minting a branded `Verified<M>` certificate only when `passed` holds.
 */
import { Effect, Match, Option, Result } from 'effect'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { transitionParts } from './transitionHash.js'
import { applyObserved } from './transitionObserve.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import type { Transition } from './transitionShape.js'
import { hashAny } from './historyCodec.js'
import { findRedactedPlacesInStart } from './historyFlow.js'
import { buildHistoryValueCodec } from './historyRedact.js'
import { collectForeignOps } from './historyRecord.js'
import {
  brandVerified,
  Foreign,
  type AnyMachine,
  type Decoded,
  type Difference,
  type History,
  type Outcome,
  type Reached,
  type Runner,
  type SentCommand,
  type StateOf,
  type TagOf,
  type Verification,
  type VerificationIdentity,
  type VerificationRun,
  type VerifyBudget,
} from './historyTypes.js'
import { equalWhyWire, matchesWhyPattern, stopWhyWire, type WhyWire } from './historyWire.js'
import {
  armReadsTainted,
  checkIdentity,
  clearTaintForWrites,
  commandHasRedacted,
  encodeForCompare,
  findDiffPlaces,
  passed,
  pathKey,
  sameInMemoryRedacted,
  snapshotHistory,
  writeTargetPaths,
} from './historyWitness.js'

/**
 * Verify a `History<M>` or `Decoded<M>` against `machine` using `runner` under
 * a required, finite `budget`.
 */
export const verify = <M extends AnyMachine, R = never>(
  machine: M,
  history: History<M> | Decoded<M>,
  runner: Runner<R>,
  options: { readonly budget: VerifyBudget },
): Effect.Effect<Verification<M>, never, R> =>
  Effect.gen(function* () {
    const { budget } = options
    const h = snapshotHistory(history)

    if (
      !Number.isFinite(budget.steps) ||
      budget.steps < 0 ||
      !Number.isFinite(budget.evaluations) ||
      budget.evaluations < 0
    ) {
      return {
        identity:
          h._tag === 'Authored'
            ? { _tag: 'Unpinned' }
            : { _tag: 'Drifted', state: Option.none(), arms: [], foreign: [] },
        run: { _tag: 'Exceeded', budget: 'steps', entry: 0 },
        verified: Option.none(),
      }
    }

    const foreignSvc = yield* Effect.serviceOption(Foreign)
    const foreignIdentities: Readonly<Record<string, Option.Option<string>>> = Option.match(
      foreignSvc,
      { onNone: () => ({}), onSome: s => s.identities },
    )
    const foreignImpls: ForeignImplementations | undefined = Option.match(foreignSvc, {
      onNone: () => undefined,
      onSome: s => s.implementations,
    })

    const usedArms: Array<TagOf<M>> = []
    for (const entry of h.entries) {
      if (entry.command._tag === 'Sent') usedArms.push(entry.command.arm as TagOf<M>)
    }
    const uniqueArms = [...new Set(usedArms)]

    let identity: VerificationIdentity
    if (h._tag === 'Authored') {
      identity = { _tag: 'Unpinned' }
    } else {
      const checked = yield* checkIdentity(machine, h.pins, uniqueArms, foreignIdentities)
      if (checked._tag === 'Missing') {
        return {
          identity: { _tag: 'Drifted', state: Option.none(), arms: [], foreign: [] },
          run: { _tag: 'Missing', arm: checked.arm, hash: checked.hash },
          verified: Option.none(),
        }
      }
      identity = checked.identity
    }

    const preparedRes = yield* runner.prepare(machine, uniqueArms, h.mode).pipe(Effect.result)
    if (Result.isFailure(preparedRes)) {
      const err = preparedRes.failure
      return {
        identity,
        run: {
          _tag: 'Unsupported',
          refusal: { kind: err.pass.id, id: err.parts[0].at[0] ?? err.target },
        },
        verified: Option.none(),
      }
    }
    const prepared = preparedRes.success

    const stateCodecRes = buildHistoryValueCodec(machine.stateSchema, 'state')
    const stateCodec = Result.isSuccess(stateCodecRes) ? stateCodecRes.success : undefined
    const stateAst = machine.stateSchema.ast

    let stepsUsed = 0
    let evaluationsUsed = 0
    let compared = 0
    let admittedCount = 0
    const refusedCounts: Record<string, number> = {}
    const skipped = { rejected: 0, redacted: 0, tainted: 0 }

    const tainted = new Set<string>(findRedactedPlacesInStart(stateAst, h.start).map(pathKey))

    let currentState: StateOf<M> = h.start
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

    const finishRun = (run: VerificationRun): Effect.Effect<Verification<M>, never> =>
      Effect.gen(function* () {
        const base: Verification<M> = { identity, run, verified: Option.none() }
        if (!passed(base)) return base
        const requiredForeign = new Set<string>()
        for (const tag of uniqueArms) {
          const arm = machine.transitions[tag] as
            | Transition<unknown, unknown, unknown, unknown>
            | undefined
          if (arm === undefined) continue
          for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
            collectForeignOps(part.node, requiredForeign)
          }
        }
        const resolvedForeign: Record<string, string> = {}
        for (const opName of [...requiredForeign].sort()) {
          const idOpt = foreignIdentities[opName]
          if (idOpt === undefined || Option.isNone(idOpt)) return base
          resolvedForeign[opName] = idOpt.value
        }
        const hashed = yield* hashAny(machine, h).pipe(Effect.result)
        if (Result.isFailure(hashed)) return base
        return {
          identity,
          run,
          verified: Option.some(
            brandVerified<M>({
              history: h,
              hash: hashed.success,
              target: runner.target,
              foreignIdentities: resolvedForeign,
            }),
          ),
        }
      })

    const evalBool = (
      node: import('./node.js').Node,
      env: unknown,
      entry: 'start' | number,
    ): Result.Result<boolean, VerificationRun> => {
      if (evaluationsUsed >= budget.evaluations) {
        return Result.fail({
          _tag: 'Exceeded',
          budget: 'evaluations',
          entry: entry === 'start' ? 0 : entry,
        })
      }
      evaluationsUsed++
      const val = evalNode(node, env, foreignImpls)
      return Result.succeed(val === true)
    }

    if (h._tag === 'Authored') {
      for (let invIdx = 0; invIdx < h.invariants.length; invIdx++) {
        const res = evalBool(h.invariants[invIdx]!.node, currentState, 'start')
        if (Result.isFailure(res)) return yield* finishRun(res.failure)
        if (!res.success) {
          return yield* finishRun({
            _tag: 'Differs',
            entry: 'start',
            fields: [{ _tag: 'Invariant', index: invIdx }],
          })
        }
      }
    }

    const totalSkipped = () => skipped.rejected + skipped.redacted + skipped.tainted

    for (let i = 0; i < h.entries.length; i++) {
      if (stepsUsed >= budget.steps) {
        return yield* finishRun({ _tag: 'Exceeded', budget: 'steps', entry: i })
      }
      stepsUsed++

      const entry = h.entries[i]!
      const cmd = entry.command

      if (cmd._tag === 'Rejected') {
        skipped.rejected++
        continue
      }

      const taintSkippedEntry = (
        arm: Transition<unknown, unknown, unknown, unknown> | undefined,
      ): void => {
        const outcome =
          'outcome' in entry
            ? entry.outcome
            : entry.expect._tag === 'Exact'
              ? entry.expect.outcome
              : undefined
        if (outcome !== undefined && outcome._tag === 'Admitted') {
          for (const p of writeTargetPaths(outcome.writes)) {
            tainted.add(pathKey(p))
          }
          try {
            currentState = applyObserved(currentState, outcome.writes, {
              schema: machine.stateSchema,
            })
          } catch {
            // Tainted fold failure leaves current state tainted.
          }
        } else if (arm !== undefined) {
          for (const w of arm.writes) tainted.add(pathKey(w.target))
        }
      }

      if (cmd._tag === 'Sent') {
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
      } else if (cmd._tag === 'Raw' && tainted.size > 0) {
        const msg = cmd.message
        if (
          isPlainRecord(msg) &&
          typeof msg._tag === 'string' &&
          Object.hasOwn(machine.transitions, msg._tag)
        ) {
          const arm = machine.transitions[msg._tag] as Transition<
            unknown,
            unknown,
            unknown,
            unknown
          >
          if (armReadsTainted(arm, tainted)) {
            skipped.tainted++
            taintSkippedEntry(arm)
            continue
          }
        }
      }

      const stepRes = yield* prepared.step(currentState, cmd).pipe(Effect.result)
      if (Result.isFailure(stepRes)) {
        return yield* finishRun({ _tag: 'Failed', entry: i, reason: stepRes.failure.reason })
      }

      const answer = stepRes.success
      const normalizedAnswer =
        answer._tag === 'Refused'
          ? { _tag: 'Refused' as const, why: stopWhyWire(answer.why, stateAst) }
          : answer

      prevState = currentState
      lastAnswer = normalizedAnswer
      if (cmd._tag === 'Sent') lastCommand = cmd

      if (normalizedAnswer._tag === 'Admitted') {
        admittedCount++
      } else {
        const k = normalizedAnswer.why._tag
        refusedCounts[k] = (refusedCounts[k] ?? 0) + 1
      }

      const compareExact = (
        expectedOutcome: Outcome<M>,
      ): Option.Option<ReadonlyArray<Difference>> => {
        if (expectedOutcome._tag !== normalizedAnswer._tag) {
          return Option.some([
            { _tag: 'OutcomeKind', expected: expectedOutcome._tag, actual: normalizedAnswer._tag },
          ])
        }
        if (expectedOutcome._tag === 'Admitted' && normalizedAnswer._tag === 'Admitted') {
          let expectedNext: StateOf<M>
          try {
            expectedNext = applyObserved(currentState, expectedOutcome.writes, {
              schema: machine.stateSchema,
            })
          } catch {
            return Option.some([{ _tag: 'State', place: [] }])
          }
          const expWire = encodeForCompare(stateCodec, expectedNext)
          const actWire = encodeForCompare(stateCodec, normalizedAnswer.next)
          if (expWire !== actWire || !sameInMemoryRedacted(expectedNext, normalizedAnswer.next)) {
            const places = findDiffPlaces(expectedNext, normalizedAnswer.next, stateAst)
            return Option.some(places.map(place => ({ _tag: 'State' as const, place })))
          }
          if (runner.fidelity === 'full') {
            if (expectedOutcome.emitted.length !== normalizedAnswer.emitted.length) {
              return Option.some([
                {
                  _tag: 'Emitted',
                  index: Math.min(expectedOutcome.emitted.length, normalizedAnswer.emitted.length),
                },
              ])
            }
            for (let eIdx = 0; eIdx < expectedOutcome.emitted.length; eIdx++) {
              if (
                encodeForCompare(undefined, expectedOutcome.emitted[eIdx]) !==
                encodeForCompare(undefined, normalizedAnswer.emitted[eIdx])
              ) {
                return Option.some([{ _tag: 'Emitted', index: eIdx }])
              }
            }
          }
          clearTaintForWrites(tainted, expectedOutcome.writes)
          currentState = normalizedAnswer.next
          return Option.none()
        }
        if (expectedOutcome._tag === 'Refused' && normalizedAnswer._tag === 'Refused') {
          if (
            runner.fidelity === 'full' &&
            !equalWhyWire(expectedOutcome.why, normalizedAnswer.why)
          ) {
            return Option.some([
              { _tag: 'Refusal', expected: expectedOutcome.why, actual: normalizedAnswer.why },
            ])
          }
          return Option.none()
        }
        return Option.none()
      }

      if (h._tag === 'Authored') {
        const authoredEntry = h.entries[i]!
        const diff = yield* Match.valueTags(authoredEntry.expect, {
          Exact: ({ outcome }) => Effect.succeed(compareExact(outcome)),
          Admitted: ({ predicates, emitted }) =>
            Effect.gen(function* () {
              if (normalizedAnswer._tag !== 'Admitted') {
                return Option.some<ReadonlyArray<Difference>>([
                  { _tag: 'OutcomeKind', expected: 'Admitted', actual: 'Refused' },
                ])
              }
              const postEnv = {
                state: currentState,
                next: normalizedAnswer.next,
                input: cmd._tag === 'Sent' ? cmd.input : undefined,
                supplied: cmd._tag === 'Sent' ? cmd.supplied : {},
              }
              for (let pIdx = 0; pIdx < predicates.length; pIdx++) {
                const res = evalBool(predicates[pIdx]!.node, postEnv, i)
                if (Result.isFailure(res)) return yield* Effect.fail(res.failure)
                if (!res.success) {
                  return Option.some<ReadonlyArray<Difference>>([
                    { _tag: 'Predicate', index: pIdx },
                  ])
                }
              }
              if (runner.fidelity === 'full' && Option.isSome(emitted)) {
                const expList = emitted.value
                if (expList.length !== normalizedAnswer.emitted.length) {
                  return Option.some<ReadonlyArray<Difference>>([
                    {
                      _tag: 'Emitted',
                      index: Math.min(expList.length, normalizedAnswer.emitted.length),
                    },
                  ])
                }
                for (let eIdx = 0; eIdx < expList.length; eIdx++) {
                  if (
                    encodeForCompare(undefined, expList[eIdx]) !==
                    encodeForCompare(undefined, normalizedAnswer.emitted[eIdx])
                  ) {
                    return Option.some<ReadonlyArray<Difference>>([
                      { _tag: 'Emitted', index: eIdx },
                    ])
                  }
                }
              }
              currentState = normalizedAnswer.next
              return Option.none<ReadonlyArray<Difference>>()
            }),
          Refused: ({ pattern }) => {
            if (normalizedAnswer._tag !== 'Refused') {
              return Effect.succeed(
                Option.some<ReadonlyArray<Difference>>([
                  { _tag: 'OutcomeKind', expected: 'Refused', actual: 'Admitted' },
                ]),
              )
            }
            if (runner.fidelity === 'full' && !matchesWhyPattern(pattern, normalizedAnswer.why)) {
              return Effect.succeed(
                Option.some<ReadonlyArray<Difference>>([
                  { _tag: 'Refusal', expected: pattern, actual: normalizedAnswer.why },
                ]),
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
          for (let invIdx = 0; invIdx < h.invariants.length; invIdx++) {
            const res = evalBool(h.invariants[invIdx]!.node, currentState, i)
            if (Result.isFailure(res)) return yield* finishRun(res.failure)
            if (!res.success) {
              return yield* finishRun({
                _tag: 'Differs',
                entry: i,
                fields: [{ _tag: 'Invariant', index: invIdx }],
              })
            }
          }
        }
      } else {
        const diff = compareExact((entry as { readonly outcome: Outcome<M> }).outcome)
        if (Option.isSome(diff)) {
          return yield* finishRun({ _tag: 'Differs', entry: i, fields: diff.value })
        }
      }

      compared++
    }

    const reached: Reached = { admitted: admittedCount, refused: refusedCounts }

    if (totalSkipped() > 0) {
      return yield* finishRun({
        _tag: 'Partial',
        fidelity: runner.fidelity,
        compared,
        skipped,
        reached,
      })
    }

    if (h._tag === 'Witness') {
      if (h.entries.length === 0 || lastAnswer === undefined) {
        return yield* finishRun({
          _tag: 'Differs',
          entry: 0,
          fields: [{ _tag: 'WitnessClaim', claim: h.claim._tag }],
        })
      }
      const lastIdx = h.entries.length - 1
      const standsRes = yield* Match.valueTags(h.claim, {
        StateInvariant: ({ at, origin }) =>
          Effect.succeed(
            Result.succeed(
              lastAnswer!._tag === 'Refused' &&
                lastAnswer!.why._tag === 'Invalid' &&
                lastAnswer!.why.origin._tag === origin &&
                JSON.stringify(lastAnswer!.why.at) === JSON.stringify(at),
            ),
          ),
        Ensures: ({ arm }) => {
          if (
            lastAnswer!._tag !== 'Admitted' ||
            lastCommand === undefined ||
            lastCommand.arm !== arm
          ) {
            return Effect.succeed(Result.succeed(false))
          }
          const tr = Object.hasOwn(machine.transitions, arm)
            ? (machine.transitions[arm] as Transition<unknown, unknown, unknown, unknown>)
            : undefined
          if (tr === undefined || Option.isNone(tr.ensures)) {
            return Effect.succeed(Result.succeed(false))
          }
          const env = {
            state: prevState,
            next: lastAnswer!.next,
            input: lastCommand.input,
            supplied: lastCommand.supplied,
          }
          const checked = evalBool(tr.ensures.value.node, env, lastIdx)
          return Effect.succeed(Result.map(checked, ok => !ok))
        },
        Predicate: ({ expr }) => {
          if (lastAnswer!._tag !== 'Admitted') return Effect.succeed(Result.succeed(false))
          const checked = evalBool(expr.node, lastAnswer!.next, lastIdx)
          return Effect.succeed(Result.map(checked, ok => !ok))
        },
      })
      if (Result.isFailure(standsRes)) return yield* finishRun(standsRes.failure)
      if (!standsRes.success) {
        return yield* finishRun({
          _tag: 'Differs',
          entry: lastIdx,
          fields: [{ _tag: 'WitnessClaim', claim: h.claim._tag }],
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
