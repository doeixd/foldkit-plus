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
export {
  compareCanonicalKey,
  compareCodePoint,
  emptyMap,
  mapFromEntries,
  PersistentMap,
} from './keptMap.js'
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
  removedDelta,
  tableFromEntries,
  tableGet,
  updatedDelta,
  type AddedDelta,
  type MovedDelta,
  type RemovedDelta,
  type RowDelta,
  type UpdatedDelta,
} from './keptDelta.js'
export {
  any,
  count,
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
  type FoldOutput,
  type FoldSpec,
  type KeptAnySpec,
  type KeptCountSpec,
  type KeptEverySpec,
  type KeptMaxSpec,
  type KeptMinSpec,
  type KeptOutcome,
  type KeptReduceOptions,
  type KeptReduceSpec,
  type KeptSumSpec,
  type RowTerm,
} from './keptMakeFolds.js'
export {
  distinct,
  fallback,
  filter,
  fromExpr,
  group,
  join,
  map,
  pipe,
  pipeFold,
  sort,
  type CollectionOp,
  type CollectionPipeline,
  type DistinctOp,
  type FallbackOp,
  type FilterOp,
  type FoldPipeline,
  type FromExprOptions,
  type GroupBucket,
  type GroupEntry,
  type GroupOp,
  type JoinedEntry,
  type JoinedFoldEntry,
  type JoinOp,
  type KeptPipeline,
  type KeptSource,
  type MapOp,
  type OrderClause,
  type OrderSpec,
  type RowOf,
  type SortOp,
  type SortOptions,
  type SourceList,
} from './keptMake.js'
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
