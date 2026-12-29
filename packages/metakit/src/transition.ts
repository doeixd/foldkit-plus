/**
 * Guarded, single-step state transitions (`Transition<State, Input, Emit, Supplied>`).
 *
 * Pure data: a `when` guard over `{ state, input, supplied }`, a list of
 * writes, each "this path becomes this value", and a list of
 * records it emits (`Transition.emit`), each a tag, fields and a condition:
 * data describing a Command, never running one. `Transition.opaque` declares
 * the footprint of a step written as code.
 *
 * The same `Transition` drives `Transition.step`, child lifting
 * (`Transition.lift`), SQL's guarded `UPDATE`, and static readers.
 *
 * Building a transition is `transitionMake.ts` and running one
 * `transitionRun.ts`; this module only groups them, so building one reaches
 * no reader.
 */
export { can } from './can.js'
export type { InputIssue, InputIssueReason, PublicOutcome, PublicRefusal } from './guardExplain.js'
export { explain, refusal } from './transitionExplain.js'
export { assertLiftablePath, lift } from './transitionLift.js'
export {
  append,
  exclude,
  include,
  insert,
  move,
  patch,
  patchWhere,
  remove,
  removeWhere,
  setAt,
  type Patch,
} from './transitionLists.js'
export type { ElementInput } from './transitionElement.js'
export { opaque } from './transitionOpaque.js'
export { replace, type ReplaceFields } from './transitionReplace.js'
export { Way, wayOf, type WaysByTag } from './transitionWay.js'
export type { WayOfWriting } from './properties.js'
export { checkOf } from './checkOf.js'
export { of as footprint } from './footprint.js'
export { assemble } from './transitionReassemble.js'
export {
  contract,
  isContract,
  type EmitSchemaEntry,
  type TransitionContract,
} from './transitionContract.js'
export type { TaggedEmitSchema } from './transitionEmitTypes.js'
export { type TransitionParts } from './transitionRecorded.js'
export {
  CheckingStages,
  evaluateStep,
  Origin,
  Refused,
  run,
  step,
  Why,
  type CheckingStage,
  type StepResult,
  type SuppliedArgs,
} from './transitionRun.js'
export { isTransition } from './transitionMade.js'
export { declaresSupplied } from './transitionSupplied.js'
export { stepWith } from './transitionStep.js'
export * from './transitionShape.js'
export {
  admits,
  portableCheck,
  Check,
  Rule,
  type CheckOf,
  type PortableCheck,
  type Tested,
} from './valueCheck.js'
export {
  add,
  combine,
  emit,
  isLazy,
  label,
  lazy,
  make,
  readingNodes,
  set,
  writtenPaths,
  type BinaryOver,
  type LazyTransition,
} from './transitionMake.js'
