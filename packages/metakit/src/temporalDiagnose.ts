/**
 * Prover counterexample replay and inductiveness diagnosis (`Temporal.diagnose`).
 *
 * Reads `Prove.MachineProofReport` structurally (zero `/prove` or solver
 * import, Rule 10), separates reachable `Defect`s from `NotInductive`
 * counterexamples and `Unreplayed` solver models (Rule 24), and synthesizes
 * sampled `CandidateFact`s from reached states with two-layer redaction
 * exclusion.
 */
import { Data, Effect, Match, Option, Result, Schema } from 'effect'
import type { Authentic } from './made.js'
import { covers } from './abstract/readers.js'
import { heldOption } from './heldOption.js'
import * as History from './history.js'
import { getMachineCodecs } from './historySchema.js'
import { isRefusal } from './nodeOps.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { step as runStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import {
  hostedSearch,
  prepareExploration,
  reconstructTrace,
  runBfs,
  type BfsOutcome,
} from './temporalBfs.js'
import { CandidateFact, synthesizeCandidates } from './temporalDiagnoseFacts.js'
import { buildExploreStats } from './temporalExplore.js'
import {
  canonicalStateKey,
  type ExploreOptions,
  type ExploreStats,
  type HostedExploration,
} from './temporalExploreTypes.js'

export { CandidateFact } from './temporalDiagnoseFacts.js'

/** Structural view of `Prove.MachineProofReport` (no import of `prove*` or `z3-solver`). */
export interface ProofReportInput<Tag extends string = string> {
  readonly entries: ReadonlyArray<{
    readonly tag: Tag
    readonly status: 'proved' | 'refuted' | 'undecided'
    readonly witness: Option.Option<{
      readonly before: unknown
      readonly input: unknown
      readonly supplied?: unknown
      readonly after: unknown
      readonly violated: ReadonlyArray<string>
      readonly claim?:
        | History.WitnessClaim<History.AnyMachine>
        | Option.Option<History.WitnessClaim<History.AnyMachine>>
    }>
  }>
}

/** Classification of a single refuted arm from `Prove.machine`. */
export type ArmDiagnosis<M extends History.AnyMachine> = Data.TaggedEnum<{
  /** Full reachable `Witness<M>` from `machine.start` (`reached: true`). */
  readonly Defect: { readonly arm: History.TagOf<M>; readonly witness: History.Witness<M> }
  /** 1-step `Witness<M>` starting at unreached `before` (`reached: false`) + candidate facts. */
  readonly NotInductive: {
    readonly arm: History.TagOf<M>
    readonly witness: History.Witness<M>
    readonly before: History.StateOf<M>
    readonly candidates: ReadonlyArray<CandidateFact<History.StateOf<M>>>
  }
  /** Counterexample failed to reproduce at the reference (Rule 24: not a witness). */
  readonly Unreplayed: { readonly arm: History.TagOf<M>; readonly reason: string }
}>

interface ArmDiagnosisDefinition extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: ArmDiagnosis<
    this['A'] extends History.AnyMachine ? this['A'] : History.AnyMachine
  >
}

export const ArmDiagnosis = /* @__PURE__ */ Data.taggedEnum<ArmDiagnosisDefinition>()

/** Result of `Temporal.diagnose`. */
export interface DiagnosisReport<M extends History.AnyMachine> {
  readonly arms: ReadonlyArray<ArmDiagnosis<M>>
  readonly stats: ExploreStats<M>
  /**
   * Formats the report using the redacting codec (never raw `JSON.stringify(before)`),
   * and distinguishes `"unreachable (exhaustive walk)"` from
   * `"not reached within bounds"`.
   */
  readonly format: () => string
}

/** Options for `Temporal.diagnose`. */
export interface DiagnoseOptions<M extends History.AnyMachine> extends ExploreOptions<M> {
  readonly maxObservedValues?: number
  readonly maxObservedPairs?: number
  readonly maxPathDepth?: number
  readonly maxFields?: number
}

const checkIntBound = (name: string, value: number, min: number): number => {
  if (!Number.isInteger(value) || value < min) {
    throw new Error(
      `[metakit] Temporal.diagnose: ${name} must be an integer >= ${min}, got ${String(value)}`,
    )
  }
  return value
}

const deriveClaim = <M extends History.AnyMachine>(
  machine: M,
  tag: History.TagOf<M>,
  tr: Transition<History.StateOf<M>, unknown, unknown, unknown>,
  before: History.StateOf<M>,
  input: unknown,
  supplied: Readonly<Record<string, unknown>>,
  invariants: ReadonlyArray<History.StatePredicate<M>>,
  foreignImpls: Authentic<ForeignImplementations>,
): Option.Option<History.WitnessClaim<M>> => {
  const readerOpts = { foreign: foreignImpls }
  const res = runStep(
    tr,
    before,
    input,
    ...([supplied, readerOpts] as unknown as Parameters<
      typeof runStep<History.StateOf<M>, unknown, unknown, unknown>
    > extends [any, any, any, ...infer Rest]
      ? Rest
      : never),
  )

  if (Result.isFailure(res)) {
    const { why } = res.failure
    if (why._tag === 'Invalid') {
      const wire = History.whyToWire(why, machine.stateSchema.ast)
      if (Result.isSuccess(wire) && wire.success._tag === 'Invalid') {
        return Option.some({
          _tag: 'StateInvariant',
          at: wire.success.at,
          origin: wire.success.origin._tag,
        })
      }
    }
    return Option.none()
  }

  const nextState = res.success.state
  if (Option.isSome(tr.ensures)) {
    const val = evalNode(
      tr.ensures.value.node,
      { state: before, next: nextState, input, supplied },
      foreignImpls,
    )
    if (val === false || val === null || isRefusal(val)) {
      return Option.some({ _tag: 'Ensures', arm: tag })
    }
  }

  for (const inv of invariants) {
    const val = evalNode(inv.node, nextState, foreignImpls)
    if (val === false || val === null || isRefusal(val)) {
      return Option.some({ _tag: 'Predicate', expr: inv })
    }
  }

  return Option.none()
}

const unwrapClaim = <M extends History.AnyMachine>(
  raw:
    | History.WitnessClaim<History.AnyMachine>
    | Option.Option<History.WitnessClaim<History.AnyMachine>>
    | undefined,
): Option.Option<History.WitnessClaim<M>> => {
  if (raw === undefined) return Option.none()
  // cast: a claim, or an Option of one, is a claim of this machine by the caller's own type
  return Option.getOrElse(heldOption(raw), () => Option.some(raw)) as Option.Option<
    History.WitnessClaim<M>
  >
}

const findReachableDefectForArm = <M extends History.AnyMachine>(
  machine: M,
  tag: History.TagOf<M>,
  tr: Transition<History.StateOf<M>, unknown, unknown, unknown>,
  prep: HostedExploration<M>,
  bfs: BfsOutcome<M>,
): Option.Option<{
  readonly start: History.StateOf<M>
  readonly commands: ReadonlyArray<History.SentCommand<M>>
  readonly claim: History.WitnessClaim<M>
}> => {
  const armIdx = prep.activeArms.findIndex(([t]) => t === tag)
  if (armIdx === -1) return Option.none()
  const candidates = prep.drawnArms[armIdx]!.candidates

  for (let nodeIndex = 0; nodeIndex < bfs.nodes.length; nodeIndex++) {
    const node = bfs.nodes[nodeIndex]!
    for (const cand of candidates) {
      const claim = deriveClaim(
        machine,
        tag,
        tr,
        node.state,
        cand.input,
        cand.supplied,
        prep.invariants,
        prep.foreignImpls,
      )
      if (Option.isSome(claim)) {
        const base = reconstructTrace(bfs.nodes, nodeIndex)
        const cmd = {
          _tag: 'Sent',
          arm: tag,
          input: cand.input,
          supplied: cand.supplied,
        } as History.SentCommand<M>
        return Option.some({
          start: base.start,
          commands: [...base.commands, cmd],
          claim: claim.value,
        })
      }
    }
  }
  return Option.none()
}

/**
 * Diagnose refuted arms from a `Prove.MachineProofReport` by running a bounded
 * BFS from `machine.start` (or `from` / `assumptions.start`), classifying each
 * refuted arm as a reachable `Defect`, a `NotInductive` 1-step witness with
 * sampled `CandidateFact`s, or `Unreplayed`.
 */
export const diagnose = <M extends History.AnyMachine>(
  machine: M,
  proof: ProofReportInput<History.TagOf<M>>,
  options?: DiagnoseOptions<M>,
): Effect.Effect<
  DiagnosisReport<M>,
  | History.HistorySchemaError
  | History.UnrecordableError
  | History.HistoryEncodeError
  | History.ImplementationError
> => {
  const maxObservedValues = checkIntBound('maxObservedValues', options?.maxObservedValues ?? 16, 1)
  const maxObservedPairs = checkIntBound('maxObservedPairs', options?.maxObservedPairs ?? 64, 0)
  const maxPathDepth = checkIntBound('maxPathDepth', options?.maxPathDepth ?? 8, 1)
  const maxFields = checkIntBound('maxFields', options?.maxFields ?? 64, 1)

  const prepEffect = prepareExploration(machine, options, 'Temporal.diagnose', 'checked')
  return Effect.gen(function* () {
    const prep = yield* prepEffect
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const bfs = yield* runBfs(machine, prep, { stopOnDefect: false })
    const stats = yield* buildExploreStats(machine, prep, bfs)

    const nodeIndexByKey = new Map<string, number>()
    const reachedStates: Array<History.StateOf<M>> = []
    for (let i = 0; i < bfs.nodes.length; i++) {
      const st = bfs.nodes[i]!.state
      reachedStates.push(st)
      const key = canonicalStateKey(st, bfs.redactedIds)
      if (!nodeIndexByKey.has(key)) nodeIndexByKey.set(key, i)
    }

    const isMachineStart = (st: History.StateOf<M>): boolean =>
      Option.exists(
        machine.start,
        mStart =>
          canonicalStateKey(st, bfs.redactedIds) === canonicalStateKey(mStart, bfs.redactedIds),
      )

    // A witness is replayed only where it is a value the prover's answer is about.
    const isValidState = covers(machine.stateSchema)
    const arms: Array<ArmDiagnosis<M>> = []

    for (const entry of proof.entries) {
      if (entry.status !== 'refuted') continue
      const tag = entry.tag
      if (!Object.hasOwn(machine.transitions, tag)) {
        arms.push(ArmDiagnosis.Unreplayed({ arm: tag, reason: `unknown arm "${tag}"` }))
        continue
      }
      const tr = machine.transitions[tag] as Transition<
        History.StateOf<M>,
        unknown,
        unknown,
        unknown
      >

      const claimAt = (
        w: Option.Option.Value<typeof entry.witness>,
        before: History.StateOf<M>,
        supplied: Readonly<Record<string, unknown>>,
      ) =>
        Option.match(unwrapClaim<M>(w.claim), {
          onSome: claim => Effect.succeed(Option.some(claim)),
          onNone: () =>
            hostedSearch(prep, checked =>
              deriveClaim(
                machine,
                tag,
                tr,
                before,
                w.input,
                supplied,
                checked.invariants,
                checked.foreignImpls,
              ),
            ),
        })

      // 1. Check if the solver's exact `before` state was reached and fails on this arm.
      let defectWitness: Option.Option<History.Witness<M>> = Option.none()
      if (Option.isSome(entry.witness)) {
        const w = entry.witness.value
        const beforeKey = canonicalStateKey(w.before, bfs.redactedIds)
        const hitIdx = nodeIndexByKey.get(beforeKey)
        if (hitIdx !== undefined && isValidState(w.before)) {
          const before = w.before as History.StateOf<M>
          const supplied = (w.supplied ?? {}) as Readonly<Record<string, unknown>>
          const claimOpt = yield* claimAt(w, before, supplied)
          if (Option.isSome(claimOpt)) {
            const base = reconstructTrace(bfs.nodes, hitIdx)
            const cmd = {
              _tag: 'Sent',
              arm: tag,
              input: w.input,
              supplied,
            } as History.SentCommand<M>
            const reached = isMachineStart(base.start)
            defectWitness = yield* History.witnessTrace(
              machine,
              base.start,
              [...base.commands, cmd],
              claimOpt.value,
              { mode: prep.mode, reached },
            ).pipe(
              Effect.map(Option.some),
              Effect.catchTag('WitnessError', () =>
                Effect.succeed(Option.none<History.Witness<M>>()),
              ),
              Effect.catchTag('UnrecordableError', () =>
                Effect.succeed(Option.none<History.Witness<M>>()),
              ),
              Effect.catchTag('HistoryEncodeError', () =>
                Effect.succeed(Option.none<History.Witness<M>>()),
              ),
            )
          }
        }
      }

      // 2. Otherwise check whether any reached state triggers a defect on this arm.
      if (Option.isNone(defectWitness)) {
        const hit = yield* hostedSearch(prep, checked =>
          findReachableDefectForArm(machine, tag, tr, checked, bfs),
        )
        if (Option.isSome(hit)) {
          const reached = isMachineStart(hit.value.start)
          defectWitness = yield* History.witnessTrace(
            machine,
            hit.value.start,
            hit.value.commands,
            hit.value.claim,
            { mode: prep.mode, reached },
          ).pipe(
            Effect.map(Option.some),
            Effect.catchTag('WitnessError', () =>
              Effect.succeed(Option.none<History.Witness<M>>()),
            ),
            Effect.catchTag('UnrecordableError', () =>
              Effect.succeed(Option.none<History.Witness<M>>()),
            ),
            Effect.catchTag('HistoryEncodeError', () =>
              Effect.succeed(Option.none<History.Witness<M>>()),
            ),
          )
        }
      }

      if (Option.isSome(defectWitness)) {
        arms.push(ArmDiagnosis.Defect({ arm: tag, witness: defectWitness.value }))
        continue
      }

      // 3. Not reached as a defect: attempt 1-step replay at `before` for NotInductive vs Unreplayed.
      if (Option.isNone(entry.witness)) {
        arms.push(ArmDiagnosis.Unreplayed({ arm: tag, reason: 'prover reported no witness' }))
        continue
      }

      const w = entry.witness.value
      if (!isValidState(w.before)) {
        arms.push(
          ArmDiagnosis.Unreplayed({
            arm: tag,
            reason: 'counterexample before state does not satisfy stateSchema',
          }),
        )
        continue
      }
      const before = w.before as History.StateOf<M>
      const supplied = (w.supplied ?? {}) as Readonly<Record<string, unknown>>
      const claimOpt = yield* claimAt(w, before, supplied)

      if (Option.isNone(claimOpt)) {
        arms.push(
          ArmDiagnosis.Unreplayed({
            arm: tag,
            reason:
              'counterexample did not violate state invariant, ensures, or predicate at reference',
          }),
        )
        continue
      }

      const cmd = { _tag: 'Sent', arm: tag, input: w.input, supplied } as History.SentCommand<M>
      const oneStep = yield* History.witnessTrace(machine, before, [cmd], claimOpt.value, {
        mode: prep.mode,
        reached: false,
      }).pipe(
        Effect.map(wit => Result.succeed(wit)),
        Effect.catchTag('WitnessError', err => Effect.succeed(Result.fail(err.message))),
        Effect.catchTag('UnrecordableError', err => Effect.succeed(Result.fail(err.message))),
        Effect.catchTag('HistoryEncodeError', err => Effect.succeed(Result.fail(err.message))),
      )

      if (Result.isFailure(oneStep)) {
        arms.push(ArmDiagnosis.Unreplayed({ arm: tag, reason: oneStep.failure }))
        continue
      }

      const candidates = synthesizeCandidates(machine.stateSchema, reachedStates, before, {
        maxObservedValues,
        maxObservedPairs,
        maxPathDepth,
        maxFields,
      })
      arms.push(
        ArmDiagnosis.NotInductive({
          arm: tag,
          witness: oneStep.success,
          before,
          candidates,
        }),
      )
    }

    const encodeRedactedState = Schema.encodeSync(codecs.stateCodec)
    const reachabilityNote =
      stats.exhausted && stats.exhaustiveInputs
        ? 'unreachable (exhaustive walk)'
        : 'not reached within bounds'

    const format = (): string => {
      if (arms.length === 0) return 'No refuted arms to diagnose.'
      const sections = arms.map(diag =>
        Match.valueTags(diag, {
          Defect: ({ arm, witness }) =>
            `DEFECT ${arm}: reachable in ${witness.entries.length} step(s) (reached=${String(witness.reached)})`,
          NotInductive: ({ arm, before, candidates }) => {
            const lines = [
              `NOT INDUCTIVE ${arm}: counterexample state ${reachabilityNote}`,
              `  before: ${JSON.stringify(encodeRedactedState(before))}`,
            ]
            if (candidates.length === 0) {
              lines.push('  candidates: none')
            } else {
              lines.push(`  candidates (sampled evidence, ${stats.statesVisited} state(s)):`)
              for (const c of candidates) {
                lines.push(`  - ${c.summary}`)
              }
            }
            return lines.join('\n')
          },
          Unreplayed: ({ arm, reason }) => `UNREPLAYED ${arm}: ${reason}`,
        }),
      )
      return sections.join('\n')
    }

    return { arms, stats, format }
  })
}
