/**
 * JavaScript lowering kept in `Artifact.EvidenceStore` (`@doeixd/metakit/compile/stored`):
 * `transition`, `machine`, `machineClient` and `expr` lower to printed ES module
 * source once per executable hash and `Target.identity`, returning `StoredModule`
 * (`{ value, key, outputHash, reused, verified }`). Refusals are not kept.
 */
import { jsCompiler, storedWith } from './compileStoredLower.js'

export type { StoredCompileOptions, StoredModule } from './compileStoredLower.js'

const stored = storedWith(jsCompiler)

/** Lower a transition to ES module source, kept under its executable hash (`metakit/transition@6`). */
export const transition = stored.transition
/** Lower a machine (all arms) to ES module source, kept under its executable hash (`metakit/machine@4`). */
export const machine = stored.machine
/** Lower a machine (client-visible arms only) to ES module source, kept under its executable hash (`metakit/machine@4`). */
export const machineClient = stored.machineClient
/** Lower an expression to ES module source, kept under its executable hash (`metakit/expr@4`). */
export const expr = stored.expr
