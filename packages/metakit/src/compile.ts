/**
 * `@doeixd/metakit/compile`: a definition passed to a function and given back
 * as plain code. `Compile.transition(t)`, `Compile.machine(m)` and
 * `Compile.expr(e)` each return a plain function, and `Compile.source` prints
 * the ES module that is that function on a page: the guard, the writes and
 * the emitted records as ordinary code over plain objects, importing
 * `@doeixd/metakit/lowered` and no Effect, Schema or evaluator. A part no
 * plain code is written for throws a `LowerUnsupportedError`
 * (`@doeixd/metakit/pass`); `jsTarget` is this lowering as a `Target`.
 */
export type { Held, PlainOption } from './compileHeld.js'
export {
  expr,
  isCompiled,
  machine,
  machineClient,
  source,
  transition,
  type CompileOptions,
  type CompiledStepArgs,
  type CompiledStepOptions,
  type Evaluation,
  type MachineStep,
  type Step,
} from './compileStep.js'
export {
  migration,
  type CompiledMigration,
  type MigrationStepOutcome,
  type MigrationSuppliedArg,
} from './compileMigration.js'
export * as Front from './passes/frontDefinition.js'
export { jsTarget } from './compileJsPipeline.js'
export type { Answer, Outcome, Refusal, Why } from './lowered.js'
