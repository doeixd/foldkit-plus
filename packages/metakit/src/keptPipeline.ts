/**
 * Persistent pipeline execution (`initPipeline`, `stepPipeline`,
 * `pipelineOutcome`, `evaluatePipeline`) and continuation/resuming
 * (`markUnknown`, `asResumable`, `stepResumable`, `readResumable`,
 * `snapshotPipeline`).
 */
import {
  enteringBefore,
  enteringDeltas,
  enteringEntries,
  enteringSource,
  unread,
} from './keptIngress.js'
import { takeEntries } from './keptMap.js'
import { Match, Option } from 'effect'
import type { RowDelta } from './keptDelta.js'
import {
  evaluateFoldIn,
  foldOutcome,
  initFoldOver,
  stepFoldIn,
  type FoldState,
} from './keptFolds.js'
import { mappedInto, chainOf, type KeptPipeline } from './keptMakePipeline.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { outputKeyOrder, sourceKeyOrder } from './keptKeyOrder.js'
import {
  evaluateOperatorOver,
  initOperatorOver,
  operatorEntries,
  operatorHeldEntries,
  stepOperatorIn,
  type OperatorState,
  type RecomputeEvent,
} from './keptOperators.js'

/** Persistent state of a `CollectionPipeline` or `FoldPipeline`. */
export interface PipelineState<In, Out> {
  readonly spec: KeptPipeline<In, Out>
  /** Each stage's state, over the rows that pass between stages (`chainOf`). */
  readonly stages: ReadonlyArray<OperatorState<unknown, unknown>>
  readonly fold?: FoldState<unknown, Out> | undefined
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
  const chain = chainOf(spec)
  const stages: Array<OperatorState<unknown, unknown>> = []
  let currentEntries: ReadonlyArray<readonly [unknown, unknown]> = enteringEntries(
    enteringSource(spec.source),
    takeEntries(entries),
  )
  let keyOrder = sourceKeyOrder(spec.source)
  for (const [index, op] of chain.operators.entries()) {
    const into = mappedInto(op, chain.operators[index + 1] ?? Option.getOrUndefined(chain.fold))
    const stageState = initOperatorOver(keyOrder, op, currentEntries, outerEnv, into)
    stages.push(stageState)
    currentEntries = operatorHeldEntries(stageState)
    keyOrder = outputKeyOrder(op, keyOrder)
  }
  return Option.match(chain.fold, {
    onSome: fold => ({
      spec,
      stages,
      fold: initFoldOver(fold, currentEntries, outerEnv),
      outerEnv,
    }),
    onNone: () => ({ spec, stages, outerEnv }),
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
  const enter = enteringSource(state.spec.source)
  let currentDeltas: ReadonlyArray<RowDelta<unknown, unknown>> = enteringDeltas(
    enter,
    deltas,
    // Only a fold with no stage before it is handed the caller's rows.
    state.stages.length === 0 && state.fold !== undefined
      ? enteringBefore(state.fold.spec, enter)
      : unread,
  )
  const nextStages: Array<OperatorState<unknown, unknown>> = state.stages.slice()
  const recomputed: Array<RecomputeEvent> = []

  for (let i = 0; i < nextStages.length; i++) {
    if (currentDeltas.length === 0) break
    const stepped = stepOperatorIn(nextStages[i]!, currentDeltas)
    nextStages[i] = stepped.state
    currentDeltas = stepped.deltas
    for (const r of stepped.recomputed) recomputed.push(r)
  }

  let nextFold = state.fold
  if (nextFold !== undefined && currentDeltas.length > 0) {
    nextFold = stepFoldIn(nextFold, currentDeltas)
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
  const chain = chainOf(spec)
  let current: ReadonlyArray<readonly [unknown, unknown]> = enteringEntries(
    enteringSource(spec.source),
    takeEntries(entries),
  )
  let keyOrder = sourceKeyOrder(spec.source)
  for (const [index, op] of chain.operators.entries()) {
    const into = mappedInto(op, chain.operators[index + 1] ?? Option.getOrUndefined(chain.fold))
    const outcome = evaluateOperatorOver(keyOrder, op, current, outerEnv, into)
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
  const rows = current.map(([, r]) => r)
  return Option.match(chain.fold, {
    onSome: fold => evaluateFoldIn(fold, rows, outerEnv),
    // cast: a collection pipeline's value is its last stage's rows, checked by `pipe`.
    onNone: () => keptValue(rows as Out),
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
