/**
 * MetaKit — an `Env`-indexed calculus of inspectable expressions and
 * single-step transitions over Effect `Schema`.
 *
 * Built on a closed set of 51 primitive operators (`Node.CoreOpId`): `Bool`,
 * `Eq`, `Null`, `Ord`, `Num`, `Str` and `Arr`, with derived helpers (`min`,
 * `max`, `abs`, `clamp`, `between`, `isNotNull`, `implies`) that need no
 * tier implementation of their own, and one node kind, `Rows`, that asks a
 * question of each element of a list (`Arr.any`, `Arr.sum`, …).
 */
export * as Node from './node.js'
export * as Verdict from './verdict.js'
export * as Path from './path.js'
export type { EnvOf, Expr as Expression, PathAccessor, SchemaOf } from './path.js'
export * as Expr from './expr.js'
export * as Transition from './transition.js'
export type { NoSupplied, Transition as TransitionDef } from './transition.js'
export * as Bool from './ops/bool.js'
export * as Eq from './ops/eq.js'
export * as Null from './ops/null.js'
export * as Opt from './ops/opt.js'
export * as Ord from './ops/ord.js'
export * as Num from './ops/num.js'
export * as Time from './ops/time.js'
export * as Str from './ops/str.js'
export * as Arr from './ops/arr.js'
export * as For from './ops/for.js'
export * as Rec from './ops/rec.js'
export * as Sets from './ops/set.js'
// The folds a `Rows` node holds (`Node.Fold`), each with its own reading, and
// `folds`, each by id, for a reader that rebuilds a node from its id (a decoder).
export {
  anyFold,
  countFold,
  everyFold,
  findFold,
  folds,
  keepFold,
  maxFold,
  minFold,
  patchFold,
  reduceFold,
  sumFold,
} from './ops/folds.js'
export { foldPropertiesOf } from './foldPropertiesOf.js'
export { reduceProperties } from './ops/reduceProperties.js'
export {
  foldProperties,
  type Direction,
  type Domain,
  type FoldProperties,
  type OpProperties,
  type Side,
} from './properties.js'
export { opProperties } from './opProperties.js'
// From its own module, so a page reading it loads no other table.
export {
  addWrites,
  combineWrites,
  setWrites,
  writeProperties,
  type CommuteCondition,
  type IdempotentCondition,
  type WayOfWriting,
  type WriteProperties,
} from './ops/ways.js'
