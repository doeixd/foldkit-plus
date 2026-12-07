/**
 * `@doeixd/metakit/compile`: a definition passed to a function and given back
 * as plain code. `Compile.transition(t)`, `Compile.machine(m)` and
 * `Compile.expr(e)` each return a plain function, and `Compile.source` prints
 * the ES module that is that function on a page: the guard, the writes and
 * the emitted records as ordinary code over plain objects, importing
 * `@doeixd/metakit/lowered` and no Effect, Schema or evaluator.
 */
export type { Held, PlainOption } from './compileHeld.js'
export {
  expr,
  isCompiled,
  machine,
  machineClient,
  source,
  transition,
  type CompiledStepArgs,
  type CompiledStepOptions,
  type Evaluation,
  type MachineStep,
  type Step,
} from './compileStep.js'
export { Unlowerable } from './compileScope.js'
export type { Answer, Outcome, Refusal, Why } from './lowered.js'
