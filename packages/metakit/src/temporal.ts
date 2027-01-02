/**
 * What a single-step proof cannot cover (`@doeixd/metakit/temporal`).
 *
 * `Prove.transition` shows one step keeps a rule, from any valid state. Two
 * things lie outside it:
 *
 * 1. **What the store must do.** A rule holds across concurrent writers only
 *    if the store runs them as the proof assumes. `requirements` reads which
 *    capability each declared rule needs, and `@doeixd/metakit/store`'s `mount` throws
 *    where a store that cannot give one is asked to hold the rule.
 * 2. **What the order of events must not change.** Two transitions that touch
 *    the same state can be answered in either order. `obligations` names each
 *    such pair as an obligation of kind `walk`, `walk` runs a scenario's steps
 *    in seeded orders and checks a property after every step, and
 *    `undischarged` lists the obligations no passing walk covers.
 */
export {
  obligation,
  obligations,
  requirements,
  type WalkObligation,
} from './temporalObligations.js'
export {
  generator,
  walk,
  walkAsync,
  walkEffect,
  WalkResult,
  type AsyncScenario,
  type AsyncStep,
  type EffectScenario,
  type EffectStep,
  type Scenario,
  type Step,
  type WalkOptions,
} from './temporalWalk.js'
export {
  discharge,
  discharged,
  protocol,
  undischarged,
  type Discharge,
  type OrderCoverage,
  type PairCoverage,
  type Protocol,
} from './temporalDischarge.js'
export {
  evidence,
  PairCheck,
  report,
  type DecidedPair,
  type DischargedObligation,
  type Evidence,
  type ObligationReport,
  type OpenObligation,
  type Scope,
} from './temporalReport.js'
export {
  narrow,
  type ArmAssumption,
  type ArmInputSummary,
  type AssumptionSummary,
  type NarrowSchemas,
} from './temporalInputs.js'
export {
  canonicalStateKey,
  explore,
  ExploreResult,
  reach,
  ReachResult,
  type DeadEnd,
  type EdgeCoverage,
  type ExploreAssumptions,
  type ExploreBounds,
  type ExploreOptions,
  type ExploreStats,
  type PhaseCoverage,
} from './temporalExplore.js'
export { generate, type GeneratedSuite, type GenerateOptions } from './temporalGenerate.js'
export {
  MAX_SHRINK_DEPTH,
  shrink,
  type ShrinkableHistory,
  type ShrinkOptions,
  type ShrinkResult,
} from './temporalShrink.js'
export {
  ArmDiagnosis,
  CandidateFact,
  diagnose,
  type DiagnoseOptions,
  type DiagnosisReport,
  type ProofReportInput,
} from './temporalDiagnose.js'
export { pretty } from './temporalPretty.js'
