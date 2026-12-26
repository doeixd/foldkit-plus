/**
 * The prover's second door, for this package's own readers only (conformance):
 * the one-goal refutation and the replay of a witness. No `package.json` entry
 * exports it and no published entry may re-export it
 * (`test/base-boundary.test.ts`), so it may change in any commit. A caller's
 * face is `prove.ts`, published as `Prove`.
 */
export { unionFits, writtenFits } from './fits.js'
export { frontPipelines, fronted } from './frontPipelines.js'
export { readName, unsupported } from './lower.js'
export { positionSegments, shapeOf, type Shape } from './shape.js'
export { refute } from './refute.js'
export type { Proof } from './solve.js'
export {
  copyFits,
  proveTransition,
  recordFits,
  refuseUnfollowable,
  writePreconditionGoals,
} from './transition.js'
export { at, holdsOf, witnessReport } from './witness.js'
export { heldAt } from './placeRead.js'
