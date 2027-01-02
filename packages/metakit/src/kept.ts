/**
 * Kept collections and incremental folds (`@doeixd/metakit/kept`).
 *
 * Persistent O(log n) order-statistic indexes, typed `RowDelta` values and
 * laws, incremental operators (`filter`, `map`, `sort` with top-k and
 * completeness, `group`, `distinct`, `join` over a `Relation`, `fallback`), incremental
 * folds (`sum`, `count`, `min`, `max`, `every`, `any`, custom `reduce`) held
 * to the kernel's `ops/folds.ts` reference, pipelines (`pipe`, `pipeFold`,
 * `fromExpr`), continuation/resume helpers, and algebraic classification.
 */
export { compareCanonicalKey, emptyMap, mapFromEntries, PersistentMap } from './keptMap.js'
export { byCodePoint as compareCodePoint } from './textOrder.js'
export {
  emptyOrderIndex,
  OrderIndex,
  orderIndexFromEntries,
  type OrderEntry,
  type OrderRemoveResult,
  type OrderUpsertResult,
} from './keptOrderTree.js'
export {
  addedDelta,
  applyDelta,
  applyDeltas,
  composeDeltas,
  composeKeyDeltas,
  deltasFromObserved,
  diffTables,
  movedDelta,
  removedChange,
  removedDelta,
  updatedChange,
  updatedDelta,
  type AddedDelta,
  type MovedDelta,
  type RemovedChange,
  type RemovedDelta,
  type RowChange,
  type RowDelta,
  type UpdatedChange,
  type UpdatedDelta,
} from './keptDelta.js'
export { tableFromEntries, tableGet } from './keptTable.js'
export {
  any,
  count,
  countDistinct,
  every,
  fromAggregate,
  isIntegerNode,
  keptIncomplete,
  keptRefused,
  keptValue,
  max,
  min,
  reduce,
  rowExpr,
  sum,
  the,
  type FoldOver,
  type FoldSpec,
  type FoldSpecTop,
  type KeptAnySpec,
  type KeptCountDistinctSpec,
  type KeptCountSpec,
  type KeptEverySpec,
  type KeptMaxSpec,
  type KeptMinSpec,
  type KeptOutcome,
  type KeptReduceOptions,
  type KeptReduceSpec,
  type KeptSumSpec,
  type KeptTheSpec,
  type RowTerm,
} from './keptMakeFolds.js'
export {
  distinct,
  fallback,
  filter,
  group,
  join,
  map,
  sort,
  type CollectionOp,
  type CollectionOpTop,
  type DistinctOp,
  type FallbackOp,
  type FilterOp,
  type GroupBucket,
  type GroupEntry,
  type GroupOp,
  type JoinedEntry,
  type JoinedFoldEntry,
  type JoinOp,
  type JoinOpTop,
  type MapOp,
  type OrderClause,
  type OrderSpec,
  type SortOp,
  type SortOptions,
} from './keptMake.js'
export { fromExpr, type FromExprOptions } from './keptFromExpr.js'
export {
  parts,
  pipe,
  pipeFold,
  type CollectionPipeline,
  type FoldPipeline,
  type KeptPipeline,
  type KeptSource,
  type Parts,
  type PipelineTop,
  type RowOf,
  type SourceList,
  type Top,
} from './keptMakePipeline.js'
export {
  KeptTypeId,
  type ChildOf,
  type InOf,
  type JoinVariance,
  type KeptVariance,
  type OutOf,
} from './keptVariance.js'
export { evaluateFold, foldOutcome, initFold, stepFold, type FoldState } from './keptFolds.js'
export {
  evaluateOperator,
  initOperator,
  operatorEntries,
  operatorOutcome,
  stepOperator,
  type OperatorState,
  type OperatorStepResult,
  type RecomputeEvent,
} from './keptOperators.js'
export { evaluateJoin, initJoin, joinEntries, type JoinState } from './keptJoinState.js'
export { stepJoin, type JoinStepResult } from './keptJoin.js'
export {
  asResumable,
  evaluatePipeline,
  initPipeline,
  markUnknown,
  pipelineOutcome,
  readResumable,
  snapshotPipeline,
  stepPipeline,
  stepResumable,
  type PipelineState,
  type PipelineStepResult,
  type ResumablePipeline,
} from './keptPipeline.js'
export {
  Classification,
  classifyFold,
  classifyOperation,
  classifyOperator,
  formatRescanLog,
  rescanReport,
  type ClassifyOptions,
  type RescanReportEntry,
} from './keptClassify.js'
