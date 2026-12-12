/**
 * The prover's second door, for this package's own readers only (conformance):
 * the one-goal refutation and the replay of a witness. No `package.json` entry
 * exports it and no published entry may re-export it
 * (`test/base-boundary.test.ts`), so it may change in any commit. A caller's
 * face is `prove.ts`, published as `Prove`.
 */
export { refute } from './solve.js'
export { holdsOf } from './witness.js'
