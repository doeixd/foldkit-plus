/**
 * Framework-independent declarative state machine (`@doeixd/metakit/machine`) built
 * over `Transition`s: one declaration drives `Machine.dispatch` (and
 * `Machine.update`, a TEA runtime's `update`, or a Sync journal) and each
 * arm's footprint (`Graph.footprints(machine)`); `intent` and
 * `affordances` ask what a partial state allows (UI and agents).
 *
 * Opaque transitions (for arbitrary JS) can coexist beside declarative
 * `Transition`s without breaking types.
 *
 * Building a machine is `machineMake.ts`; this module only groups it with
 * the readers of one, so building a machine reaches no reader.
 */
export { affordances, intent, type Intent } from './can.js'
export {
  attach,
  compose,
  lazyChild,
  lift,
  make,
  type Composed,
  type LazyChild,
  type LazyMachineLike,
  type Lifted,
  type SharedTags,
} from './machineMake.js'
export {
  dispatch,
  dispatchClient,
  update,
  type DispatchOptions,
  type WireDispatchArgs,
} from './machineRun.js'
export {
  answers,
  messages,
  type MessageCase,
  type Messages,
  type MessageServicesOf,
} from './machineMessages.js'
export { records, type Records } from './machineRecords.js'
export { isMachine } from './machineMade.js'
export { startsOf } from './machineStart.js'
export { each, type EachLifted } from './machineEach.js'
export type { KeyedInput } from './machineEachInput.js'
export { states } from './machineMakeStates.js'
export type {
  AnswerRef,
  AnswersEnv,
  AnswerStateRef,
  AnswerTagsOf,
  ArmKind,
  ArmOrigin,
  ArmSpec,
  ChildValue,
  StatesMachine,
  EachPlace,
  ShapeMember,
  StateAnswers,
  StateShape,
  States,
  StateEntry,
  Leaving,
  Member,
  StateFields,
  StateOf,
  StateRef,
  StateRefs,
  StatesEnv,
  StatesSpec,
  StateValue,
  StepPaths,
} from './machineMakeStateTypes.js'
export {
  phases,
  type Alternative,
  type Alternatives,
  type Entry,
  type From,
  type Held,
  type Otherwise,
  type Phase,
  type PhaseEdge,
  type PhaseEdges,
  type PhaseEnv,
  type PhaseField,
  type PhaseName,
  type PhaseRefs,
  type Phases,
  type PhaseTransition,
} from './machinePhases.js'
export { Taken } from './machinePhaseTypes.js'
export {
  diagram,
  phaseTable,
  reachability,
  type PhaseNameOf,
  type PhaseRow,
  type PhaseTable,
  type Reachability,
} from './machinePhaseGraph.js'
export {
  internal,
  type AnswerArm,
  type AnswerTransitions,
  type ArmOf,
  type Arms,
  type ClientTransitions,
  type EmitOf,
  type InputOf,
  type InputServicesOf,
  type InternalArm,
  type Machine,
  type MessageOf,
  type Placement,
  type SuppliedOf,
  type WireMessageOf,
} from './machineTypes.js'
export { applyObserved, ObservedKey, ObservedWrite, stepObserved } from './transitionObserve.js'
