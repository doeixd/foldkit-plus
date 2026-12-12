/**
 * `@doeixd/metakit/pass`: lowering as a pipeline of small typed passes.
 * `Pass` makes a pass, `Pipeline` composes passes left to right and runs them
 * (`runSync` with no Effect runtime, `runEffect` once a pass is effectful),
 * `Target` describes a language MetaKit lowers to, and
 * `LowerUnsupportedError` is what every target gives back for a part it
 * cannot lower. Build-side: no evaluator, SQL, solver or law harness (those
 * are in `@doeixd/metakit/pass/laws`); the targets themselves are
 * `Compile.jsTarget`, `Sql.sqlTarget` and `Prove.z3Target`.
 */
export * as Pass from './passes/pass.js'
export * as Pipeline from './passes/pipeline.js'
export * as Target from './passes/target.js'
export { LowerUnsupportedError, type PassMeta, type UnsupportedPart } from './passes/error.js'
