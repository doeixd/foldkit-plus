/**
 * The checker's second door, for this package's own readers only (the prover,
 * policies, conformance, `transitionWrites`): the state, its operation table
 * and the step's pieces. No `package.json` entry exports it and no published
 * entry may re-export it (`test/base-boundary.test.ts`), so it may change in
 * any commit. A caller's face is `check.ts`, published as `Abstract`.
 */
export { afterWrites, project, type Unfollowable, type Write } from './afterWrites.js'
// `conformanceSamples.ts` still builds its map in place; it moves to `fieldsOf` and this line goes.
export { collectFields } from './fields.js'
export { abstractOps } from './ops.js'
export type { AbstractOp, PredicateOp, TermOp } from './ops.js'
export { AbstractState } from './state.js'
export { checkTransitionGaps, resultGap } from './stepCheck.js'
export { noCandidate } from './support.js'
export { ordered } from './unordered.js'
