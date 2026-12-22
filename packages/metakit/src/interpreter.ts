/**
 * Effect-native Interpreter service and composable middleware layers
 * (`@doeixd/metakit/interpreter`).
 *
 * Provides `Interpreter` as an Effect `Context.Reference` (defaulting to the
 * in-memory evaluator, mirroring `Solver` in `@doeixd/metakit/prove`), so applications
 * supply foreign operations (`Operation.define`), tracing spans, audit
 * observers, or foreign-op allowlists once via Effect `Layer`s instead of
 * threading `{ foreign }` options through every call site.
 */
export {
  Interpreter,
  makeMemoryBackend,
  memoryBackend,
  type InterpreterBackend,
  type InterpreterEvent,
  type InterpreterObserver,
  type MemoryBackendOptions,
  type StepOutput,
} from './interpreterBackend.js'
export {
  layer,
  withAllowlist,
  withForeign,
  withObserver,
  withTracing,
} from './interpreterLayers.js'
export { allow, evalExpr, foreign, judge, residualize, run, runFn, step } from './interpreterRun.js'
export { prepare, type PreparedPlan, type PrepareOptions } from './interpreterPrepare.js'
export { MalformedDefinition, type DefinitionPlace } from './malformed.js'
export { load, MissingAdmission, MissingOperator, type Loadable } from './interpreterLoad.js'
