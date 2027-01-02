/**
 * The checker's second door, for this package's own readers only (the prover,
 * policies, conformance, `transitionWrites`): the state, its operation table
 * and the step's pieces. No `package.json` entry exports it and no published
 * entry may re-export it (`test/base-boundary.test.ts`), so it may change in
 * any commit. A caller's face is `check.ts`, published as `Abstract`.
 */
export {
  afterWrites,
  isDistinctSetExpr,
  isSetSchema,
  nextAfter,
  parentNotNull,
  parentValueAt,
  project,
  type Write,
} from './afterWrites.js'
export {
  declaredUnder,
  INSIDE_UNREAD,
  replaceReads,
  type Declared,
  type Unfollowable,
} from './replacedReads.js'
export { covers, declaredCheck } from './domain.js'
export { absentForms, formsAsDeclared, takesAbsence, type Absent } from './fields.js'
export { membersWithin } from './fitsTypes.js'
export { abstractOps } from './ops.js'
export type { AbstractOp, PredicateOp, TermOp } from './ops.js'
export { checkImplies } from './implies.js'
export { invariantUnder } from './invariant.js'
export { observeTransitionStep, outside, type ObservedStep } from './replay.js'
export { AbstractState } from './state.js'
export { checkTransitionGaps, ResultFit, resultFit, rulesUnder } from './stepCheck.js'
export { isRecordWrite, readRecordWrite, structsOf, type RecordReader } from './recordFits.js'
export { heldRead, noCandidate, rerooted, withinTime } from './support.js'
export { ordered } from './unordered.js'
