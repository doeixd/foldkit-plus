/**
 * Bounded BFS state-space exploration (`Temporal.explore`) and target
 * reachability (`Temporal.reach`), emitting branded `History.Witness<M>` and
 * `History.Generated<M>` values via `@doeixd/metakit/history`'s checked doors.
 */
import { nodeOf } from './term.js'
import { Effect, Option, Schema } from 'effect'
import * as History from './history.js'
import { hasOnlyCoreOps } from './historySchema.js'
import * as Path from './path.js'
import { prepareExploration, reconstructTrace, runBfs, type BfsOutcome } from './temporalBfs.js'
import {
  boundsRecord,
  canonicalStateKey,
  ExploreResult,
  ReachResult,
  type DeadEnd,
  type ExploreOptions,
  type ExploreStats,
  type PreparedExploration,
} from './temporalExploreTypes.js'

export {
  canonicalStateKey,
  ExploreResult,
  ReachResult,
  type DeadEnd,
  type EdgeCoverage,
  type ExploreAssumptions,
  type ExploreBounds,
  type ExploreOptions,
  type ExploreStats,
  type PhaseCoverage,
} from './temporalExploreTypes.js'

export const buildExploreStats = <M extends History.AnyMachine>(
  machine: M,
  prep: PreparedExploration<M>,
  bfs: BfsOutcome<M>,
): Effect.Effect<
  ExploreStats<M>,
  | History.HistorySchemaError
  | History.UnrecordableError
  | History.HistoryEncodeError
  | History.ImplementationError
> =>
  Effect.gen(function* () {
    const deadEnds: Array<DeadEnd<M>> = []
    const bRec = boundsRecord(prep.bounds)
    for (const idx of bfs.deadEndIndices) {
      const { start, commands } = reconstructTrace(bfs.nodes, idx)
      const trace = yield* History.generated(machine, start, commands, {
        mode: prep.mode,
        seed: prep.seed,
        bounds: bRec,
        assumptions: prep.assumptions,
      })
      deadEnds.push({ state: bfs.nodes[idx]!.state, trace })
    }
    const inputs = prep.drawnArms.map(d => d.summary)
    return {
      seed: prep.seed,
      statesVisited: bfs.nodes.length,
      stepsEvaluated: bfs.stepsEvaluated,
      maxDepthReached: bfs.maxDepthReached,
      exhausted: bfs.exhausted,
      exhaustiveInputs: inputs.every(i => i.exhaustive),
      assumptions: prep.assumptions,
      assumptionDetails: prep.assumptionDetails,
      inputs,
      deadEnds,
      phaseCoverage: Option.map(bfs.phaseTracker, t => t.snapshot()),
    }
  })

/**
 * Bounded BFS exploration from `machine.start` (or `from` / `assumptions.start`).
 * Returns `Defect` with the shortest `History.Witness<M>`, `StartDefect` if a
 * caller invariant already fails at depth 0, or `Unknown` with full stats.
 */
export const explore = <M extends History.AnyMachine>(
  machine: M,
  options?: ExploreOptions<M>,
): Effect.Effect<
  ExploreResult<M>,
  | History.HistorySchemaError
  | History.UnrecordableError
  | History.HistoryEncodeError
  | History.ImplementationError
> => {
  const prepEffect = prepareExploration(machine, options, 'Temporal.explore', 'checked')
  return Effect.gen(function* () {
    const prep = yield* prepEffect
    const bfs = yield* runBfs(machine, prep, { stopOnDefect: true })
    const stats = yield* buildExploreStats(machine, prep, bfs)

    if (Option.isSome(bfs.startDefect)) {
      return ExploreResult.StartDefect({
        start: bfs.startDefect.value.start,
        invariantIndex: bfs.startDefect.value.invariantIndex,
        stats,
      })
    }

    if (Option.isSome(bfs.defect)) {
      const { start, commands, claim } = bfs.defect.value
      const reached = Option.exists(
        machine.start,
        mStart =>
          canonicalStateKey(start, bfs.redactedIds) === canonicalStateKey(mStart, bfs.redactedIds),
      )
      const witness = yield* History.witnessTrace(machine, start, commands, claim, {
        mode: prep.mode,
        reached,
      }).pipe(
        Effect.catchTag('WitnessError', err =>
          Effect.fail(new History.HistoryEncodeError({ phase: 'schema', detail: err.message })),
        ),
      )
      return ExploreResult.Defect({ witness, stats })
    }

    return ExploreResult.Unknown({ stats })
  })
}

/**
 * Bounded BFS reachability: finds the shortest `History.Generated<M>` trace
 * reaching a state where `target` evaluates to `true`.
 */
export const reach = <M extends History.AnyMachine>(
  machine: M,
  target: History.StatePredicateBuilder<History.StateOf<M>>,
  options?: Omit<ExploreOptions<M>, 'invariants'>,
): Effect.Effect<
  ReachResult<M>,
  | History.HistorySchemaError
  | History.UnrecordableError
  | History.HistoryEncodeError
  | History.ImplementationError
> => {
  const statePaths = Path.from(machine.stateSchema as Schema.Codec<History.StateOf<M>>)
  const targetExpr = target(statePaths)
  if (!hasOnlyCoreOps(nodeOf(targetExpr))) {
    throw new Error('[metakit] Temporal.reach: target predicate must use core operators only')
  }
  const prepEffect = prepareExploration(machine, options, 'Temporal.reach', 'refused')
  return Effect.gen(function* () {
    const prep = yield* prepEffect
    const bfs = yield* runBfs(machine, prep, { target: targetExpr, stopOnDefect: false })
    const stats = yield* buildExploreStats(machine, prep, bfs)

    if (Option.isSome(bfs.reachedTarget)) {
      const { nodeIndex, state, depth } = bfs.reachedTarget.value
      const { start, commands } = reconstructTrace(bfs.nodes, nodeIndex)
      const history = yield* History.generated(machine, start, commands, {
        mode: prep.mode,
        seed: prep.seed,
        bounds: boundsRecord(prep.bounds),
        assumptions: prep.assumptions,
      })
      return ReachResult.Reached({ history, state, depth, stats })
    }

    return ReachResult.Unreached({ stats })
  })
}
