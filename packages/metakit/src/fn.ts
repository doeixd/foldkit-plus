/**
 * `@doeixd/metakit/fn`: pure, Schema-typed, callable MetaKit functions with Design-by-Contract
 * preconditions (`where`), return Schemas (`returns`), and postconditions (`ensures`).
 *
 * Calling a `Fn` inside an expression substitutes its argument ASTs directly into
 * `body` (zero new `CoreOpId`s), so SQL, Drizzle, Tier 2 `residualize`, Tier 3 Zone,
 * and Tier 4 Z3 all see straight through it. `Prove.fn` verifies `where => returns && ensures`
 * once in Z3.
 */
export { guard, guardOf, type Guard } from './fnGuard.js'
export {
  FnContractError,
  GuardSubject,
  ProjectedFrom,
  Unstated,
  UnstatedGuard,
  type ArgInputs,
  type DeferredArgs,
  type EnsuresEnv,
  type EnsuresPaths,
  type Fn,
  type FnObligation,
  type FnSpec,
  type MergedArgEnv,
  type ParamPaths,
  type ParamSchemas,
  type ParamValues,
  type ReturnCarrier,
  type KeepsDeclared,
  type ReturnsDeclared,
} from './fnTypes.js'
export { DEFAULT_MAX_EXPANSION_NODES } from './fnSubstitute.js'
export { compose, map, partial } from './fnBuild.js'
export { make, params } from './fnSpec.js'
export { run, runChecked } from './fnRun.js'
export {
  and,
  constant,
  contramap,
  identity,
  ifElse,
  implies,
  iterate,
  not,
  or,
} from './fnCombinators.js'
