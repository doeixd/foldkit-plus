/**
 * Persistent pipeline execution (`initPipeline`, `stepPipeline`,
 * `pipelineOutcome`, `evaluatePipeline`) and continuation/resuming
 * (`markUnknown`, `asResumable`, `stepResumable`, `readResumable`,
 * `snapshotPipeline`).
 */
import { Match } from 'effect'
import type { RowDelta } from './keptDelta.js'
import { evaluateFold, foldOutcome, initFold, stepFold, type FoldState } from './keptFolds.js'
import type { KeptPipeline } from './keptMake.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { outputKeyOrder, sourceKeyOrder } from './keptKeyOrder.js'
import {
  evaluateOperatorOver,
  initOperatorOver,
  operatorEntries,
  operatorHeldEntries,
  stepOperator,
  type OperatorState,
  type RecomputeEvent,
} from './keptOperators.js'

/** Persistent state of a `CollectionPipeline` or `FoldPipeline`. */
export interface PipelineState<In, Out> {
  readonly spec: KeptPipeline<In, Out>
  readonly stages: ReadonlyArray<OperatorState<any, any>>
  readonly fold?: FoldState<any, Out> | undefined
  readonly outerEnv?: unknown
}

/** Result of stepping a persistent `PipelineState`. */
export interface PipelineStepResult<In, Out> {
  readonly state: PipelineState<In, Out>
  /** Emitted deltas of the final collection stage (empty for fold pipelines or when stopped in O(1)). */
  readonly deltas: ReadonlyArray<RowDelta<unknown, unknown>>
  /** Operators that fell back to recomputing on this step. */
  readonly recomputed: ReadonlyArray<RecomputeEvent>
}

/** Initialize a persistent `PipelineState` from initial `[key, row]` entries. */
export const initPipeline = <In, Out>(
  spec: KeptPipeline<In, Out>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
): PipelineState<In, Out> => {
  const stages: Array<OperatorState<any, any>> = []
  let currentEntries: ReadonlyArray<readonly [unknown, any]> = entries
  let keyOrder = sourceKeyOrder(spec.source)
  for (const op of spec.operators) {
    const stageState = initOperatorOver(keyOrder, op, currentEntries, outerEnv)
    stages.push(stageState)
    currentEntries = operatorHeldEntries(stageState)
    keyOrder = outputKeyOrder(op, keyOrder)
  }
  return Match.valueTags(spec, {
    FoldPipeline: fp => ({
      spec,
      stages,
      fold: initFold(fp.fold, currentEntries, outerEnv),
      outerEnv,
    }),
    CollectionPipeline: () => ({ spec, stages, outerEnv }),
  })
}

/**
 * Step a persistent `PipelineState` by a batch of `RowDelta`s.
 * Every stage stops immediately in O(1) when its incoming delta batch is empty.
 */
export const stepPipeline = <In, Out>(
  state: PipelineState<In, Out>,
  deltas: ReadonlyArray<RowDelta<In, unknown>>,
): PipelineStepResult<In, Out> => {
  if (deltas.length === 0) return { state, deltas: [], recomputed: [] }
  let currentDeltas: ReadonlyArray<RowDelta<any, unknown>> = deltas
  const nextStages: Array<OperatorState<any, any>> = state.stages.slice()
  const recomputed: Array<RecomputeEvent> = []

  for (let i = 0; i < nextStages.length; i++) {
    if (currentDeltas.length === 0) break
    const stepped = stepOperator(nextStages[i]!, currentDeltas)
    nextStages[i] = stepped.state
    currentDeltas = stepped.deltas
    for (const r of stepped.recomputed) recomputed.push(r)
  }

  let nextFold = state.fold
  if (nextFold !== undefined && currentDeltas.length > 0) {
    nextFold = stepFold(nextFold, currentDeltas)
  }
  const emittedDeltas = Match.valueTags(state.spec, {
    FoldPipeline: () => [] as ReadonlyArray<RowDelta<unknown, unknown>>,
    CollectionPipeline: () => currentDeltas,
  })
  return {
    state: { ...state, stages: nextStages, fold: nextFold },
    deltas: emittedDeltas,
    recomputed,
  }
}

/** Read the current `KeptOutcome` of a persistent `PipelineState`. */
export const pipelineOutcome = <In, Out>(state: PipelineState<In, Out>): KeptOutcome<Out> => {
  let lastEntries: ReadonlyArray<readonly [unknown, unknown]> = []
  for (const stage of state.stages) {
    const outcome = operatorEntries(stage)
    const stopped = Match.valueTags(outcome, {
      Value: ({ value }) => {
        lastEntries = value
        return undefined
      },
      Refused: ({ refusal }) => keptRefused<Out>(refusal),
      Incomplete: ({ reason }) => keptIncomplete<Out>(reason),
    })
    if (stopped !== undefined) return stopped
  }
  if (state.fold !== undefined) return foldOutcome(state.fold)
  return keptValue(lastEntries.map(([, row]) => row) as Out)
}

/** Evaluate a `KeptPipeline` afresh from `entries` (the reference semantics). */
export const evaluatePipeline = <In, Out>(
  spec: KeptPipeline<In, Out>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
): KeptOutcome<Out> => {
  let current: ReadonlyArray<readonly [unknown, any]> = entries
  let keyOrder = sourceKeyOrder(spec.source)
  for (const op of spec.operators) {
    const outcome = evaluateOperatorOver(keyOrder, op, current, outerEnv)
    keyOrder = outputKeyOrder(op, keyOrder)
    const stopped = Match.valueTags(outcome, {
      Value: ({ value }) => {
        current = value
        return undefined
      },
      Refused: ({ refusal }) => keptRefused<Out>(refusal),
      Incomplete: ({ reason }) => keptIncomplete<Out>(reason),
    })
    if (stopped !== undefined) return stopped
  }
  return Match.valueTags(spec, {
    FoldPipeline: fp =>
      evaluateFold(
        fp.fold,
        current.map(([, r]) => r),
        outerEnv,
      ),
    CollectionPipeline: () => keptValue(current.map(([, r]) => r) as Out),
  })
}

/** A kept pipeline that is either live (`Ready`) or marked `Unknown` to rebuild on next read. */
export type ResumablePipeline<In, Out> =
  | { readonly _tag: 'Ready'; readonly state: PipelineState<In, Out> }
  | { readonly _tag: 'Unknown'; readonly spec: KeptPipeline<In, Out>; readonly outerEnv?: unknown }

/** Mark a kept pipeline's auxiliary state as unknown (drop indexes on dehydrate/reconnect). */
export const markUnknown = <In, Out>(
  state: PipelineState<In, Out>,
): ResumablePipeline<In, Out> => ({
  _tag: 'Unknown',
  spec: state.spec,
  outerEnv: state.outerEnv,
})

/** Wrap a live `PipelineState` as a `ResumablePipeline`. */
export const asResumable = <In, Out>(
  state: PipelineState<In, Out>,
): ResumablePipeline<In, Out> => ({ _tag: 'Ready', state })

/** Step a `ResumablePipeline` if `Ready`, or keep it `Unknown` until the first read. */
export const stepResumable = <In, Out>(
  resumable: ResumablePipeline<In, Out>,
  deltas: ReadonlyArray<RowDelta<In, unknown>>,
): ResumablePipeline<In, Out> =>
  Match.valueTags(resumable, {
    Unknown: () => resumable,
    Ready: ({ state }) => asResumable(stepPipeline(state, deltas).state),
  })

/** Read a `ResumablePipeline`, rebuilding persistent indexes from `sourceEntries()` when `Unknown`. */
export const readResumable = <In, Out>(
  resumable: ResumablePipeline<In, Out>,
  sourceEntries: () => ReadonlyArray<readonly [unknown, In]>,
): {
  readonly resumable: ResumablePipeline<In, Out>
  readonly outcome: KeptOutcome<Out>
  readonly rebuilt: boolean
} =>
  Match.valueTags(resumable, {
    Ready: ({ state }) => ({
      resumable,
      outcome: pipelineOutcome(state),
      rebuilt: false,
    }),
    Unknown: ({ spec, outerEnv }) => {
      const state = initPipeline(spec, sourceEntries(), outerEnv)
      return {
        resumable: asResumable(state),
        outcome: pipelineOutcome(state),
        rebuilt: true,
      }
    },
  })

/** Restore a persistent `PipelineState` from serialized source entries. */
export const snapshotPipeline = <In, Out>(
  spec: KeptPipeline<In, Out>,
  sourceEntries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
): PipelineState<In, Out> => initPipeline(spec, sourceEntries, outerEnv)
