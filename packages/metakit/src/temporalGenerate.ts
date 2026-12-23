/**
 * Seeded scenario generation (`Temporal.generate`): combines BFS edge-covering
 * traces with budgeted seeded random walks mixing admitted and refused steps,
 * emitting branded `History.Generated<M>` values.
 */
import { Effect, Match, Option, Result } from 'effect'
import * as History from './history.js'
import type { PhaseNameOf } from './machinePhaseGraph.js'
import { step as runStep } from './transitionRun.js'
import { hostedSearch, prepareExploration, runBfs } from './temporalBfs.js'
import { boundsRecord, type ExploreOptions, type PhaseCoverage } from './temporalExploreTypes.js'
import { generator } from './temporalWalk.js'

/** Options for `Temporal.generate`: the explore options except `invariants`, which only `Temporal.explore` checks. */
export interface GenerateOptions<M extends History.AnyMachine> extends Omit<
  ExploreOptions<M>,
  'invariants'
> {
  /** Number of seeded random-walk scenarios in addition to edge-covering traces (non-negative int). Default: 12. */
  readonly scenarios?: number
  /** Maximum entries per generated scenario (non-negative int). Default: 16. */
  readonly maxLength?: number
  /** Target fraction of refused steps alongside admitted steps (finite in [0, 1]). Default: 0.3. */
  readonly refusedRatio?: number
}

/** Output of `Temporal.generate`: branded generated histories and aggregate coverage. */
export interface GeneratedSuite<M extends History.AnyMachine> {
  readonly histories: ReadonlyArray<History.Generated<M>>
  readonly reached: History.Reached
  readonly phaseCoverage: Option.Option<
    PhaseCoverage<History.StateOf<M>, PhaseNameOf<History.TransitionsOf<M>>, History.TagOf<M>>
  >
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly seed: number
}

const tallyHistory = <M extends History.AnyMachine>(
  history: History.Generated<M>,
  counts: { admitted: number; refused: Record<string, number> },
): void => {
  for (const entry of history.entries) {
    Match.valueTags(entry.outcome, {
      Admitted: () => {
        counts.admitted++
      },
      Refused: ({ why }) => {
        const k = why._tag
        counts.refused[k] = (counts.refused[k] ?? 0) + 1
      },
    })
  }
}

/**
 * Generate a suite of branded `History.Generated<M>` scenarios covering the
 * machine's reachable phase edges plus seeded random walks mixing admitted and
 * refused steps, strictly bounded by `bounds.maxSteps`.
 */
export const generate = <M extends History.AnyMachine>(
  machine: M,
  options?: GenerateOptions<M>,
): Effect.Effect<
  GeneratedSuite<M>,
  | History.HistorySchemaError
  | History.UnrecordableError
  | History.HistoryEncodeError
  | History.ImplementationError
> => {
  const scenarios = options?.scenarios ?? 12
  if (!Number.isInteger(scenarios) || scenarios < 0) {
    throw new Error(
      `[metakit] Temporal.generate: scenarios must be a non-negative integer, got ${String(scenarios)}`,
    )
  }
  const maxLength = options?.maxLength ?? 16
  if (!Number.isInteger(maxLength) || maxLength < 0) {
    throw new Error(
      `[metakit] Temporal.generate: maxLength must be a non-negative integer, got ${String(maxLength)}`,
    )
  }
  const refusedRatio = options?.refusedRatio ?? 0.3
  if (!Number.isFinite(refusedRatio) || refusedRatio < 0 || refusedRatio > 1) {
    throw new Error(
      `[metakit] Temporal.generate: refusedRatio must be finite in [0, 1], got ${String(refusedRatio)}`,
    )
  }

  const prepEffect = prepareExploration(machine, options, 'Temporal.generate', 'refused')
  return Effect.gen(function* () {
    const prep = yield* prepEffect
    const bfs = yield* runBfs(machine, prep, { collectEdgeTraces: true, stopOnDefect: false })
    const bRec = boundsRecord(prep.bounds)
    const histories: Array<History.Generated<M>> = []
    const counts = { admitted: 0, refused: {} as Record<string, number> }

    for (const trace of bfs.edgeTraces) {
      const h = yield* History.generated(machine, trace.start, trace.commands, {
        mode: prep.mode,
        seed: prep.seed,
        bounds: bRec,
        assumptions: prep.assumptions,
      })
      tallyHistory(h, counts)
      histories.push(h)
    }

    const armPool = prep.activeArms
      .map((armPair, idx) => ({
        tag: armPair[0],
        tr: armPair[1],
        candidates: prep.drawnArms[idx]!.candidates,
      }))
      .filter(a => a.candidates.length > 0)

    let remainingSteps = Math.max(0, prep.bounds.maxSteps - bfs.stepsEvaluated)
    const next = generator(prep.seed ^ 0x9e3779b9)

    if (armPool.length > 0 && maxLength > 0) {
      for (let s = 0; s < scenarios && remainingSteps > 0; s++) {
        const start = prep.starts[Math.floor(next() * prep.starts.length)]!
        const commands = yield* hostedSearch(prep, checked => {
          const readerOpts = { foreign: checked.foreignImpls }
          let state = start
          const walk: Array<History.SentCommand<M>> = []

          for (let stepIdx = 0; stepIdx < maxLength && remainingSteps > 0; stepIdx++) {
            const wantRefused = next() < refusedRatio
            const probes = Math.min(remainingSteps, Math.max(armPool.length, 6))
            let chosen:
              | {
                  readonly cmd: History.SentCommand<M>
                  readonly nextState: History.StateOf<M>
                  readonly admitted: boolean
                }
              | undefined

            for (let p = 0; p < probes && remainingSteps > 0; p++) {
              const pick = armPool[Math.floor(next() * armPool.length)]!
              const cand = pick.candidates[Math.floor(next() * pick.candidates.length)]!
              remainingSteps--
              const res = runStep(
                pick.tr,
                state,
                cand.input,
                ...([cand.supplied, readerOpts] as unknown as Parameters<
                  typeof runStep<History.StateOf<M>, unknown, unknown, unknown>
                > extends [any, any, any, ...infer Rest]
                  ? Rest
                  : never),
              )
              const cmd = {
                _tag: 'Sent',
                arm: pick.tag,
                input: cand.input,
                supplied: cand.supplied,
              } as History.SentCommand<M>

              if (Result.isSuccess(res)) {
                const candidateChoice = { cmd, nextState: res.success.state, admitted: true }
                if (!wantRefused) {
                  chosen = candidateChoice
                  break
                }
                if (chosen === undefined) chosen = candidateChoice
              } else if (!History.isStepOneRefusal(res.failure.why)) {
                const candidateChoice = { cmd, nextState: state, admitted: false }
                if (wantRefused) {
                  chosen = candidateChoice
                  break
                }
                if (chosen === undefined) chosen = candidateChoice
              }
            }

            if (chosen === undefined) break
            if (chosen.admitted && Option.isSome(bfs.phaseTracker)) {
              bfs.phaseTracker.value.record(state, chosen.cmd.arm, chosen.nextState)
            }
            walk.push(chosen.cmd)
            state = chosen.nextState
          }
          return walk
        })

        if (commands.length > 0) {
          const h = yield* History.generated(machine, start, commands, {
            mode: prep.mode,
            seed: prep.seed,
            bounds: bRec,
            assumptions: prep.assumptions,
          })
          tallyHistory(h, counts)
          histories.push(h)
        }
      }
    }

    return {
      histories,
      reached: { admitted: counts.admitted, refused: Object.freeze(counts.refused) },
      phaseCoverage: Option.map(bfs.phaseTracker, t => t.snapshot()),
      assumptions: prep.assumptions,
      seed: prep.seed,
    }
  })
}
