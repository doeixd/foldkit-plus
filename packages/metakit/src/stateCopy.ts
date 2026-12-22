/**
 * The copy a check makes of a state before it reads it: the caller's value
 * is read once, into a value MetaKit made, and that copy is the state a step
 * gives, so code run while it is read (a proxy's trap, a getter) answers
 * once and nothing it does later reaches the copy.
 *
 * The walk (`copyWalk.ts`) is guided by what a Schema says of each place
 * (`Guide`, one per side): a plain object or array is read by its own data
 * properties into a frozen plain copy; a `Set`, `Map`, `Date`, `RegExp`,
 * typed array, `URL` or search parameters is rebuilt from what was read of
 * it (`stateCopyBuiltins.ts`), and an `Option`, a `Schema.Class` instance, a
 * keyed list and a `BigDecimal` by the guide. An accessor, or a declared
 * field held only by inheritance, is refused at its place without running;
 * a value no copy rebuilds is refused, named.
 *
 * A copy is taken as it is later only where MetaKit made it and nothing
 * reaching it can change it (`made`); everything else is read again at every
 * check. The walk and the checks call platform functions only as captured at
 * load (`platform.ts`), arrays read by index: a built-in a trap replaces
 * mid-step reaches neither (`test/check-builtins.test.ts`). It imports
 * nothing of Effect, so both step checks share it.
 */
import { walkWith } from './copyWalk.js'
import { builtinCopy } from './stateCopyBuiltins.js'

// Re-exported so every reader of a step's copy imports one module.
export {
  type Copy,
  copying,
  type Copying,
  fieldOnce,
  type Guide,
  keep,
  NOT_MINE,
  reading,
  type Reads,
  remember,
} from './copyWalk.js'
export {
  isObject,
  isPlainArray,
  isPlainRecord,
  isScalar,
  made,
  ours,
  oursAt,
  positionOf,
  priorAt,
  readOr,
  rebuiltBy,
  settled,
  standsAsGiven,
} from './stateCopyMarks.js'
export { isStop, Stop } from './stateCopyStop.js'

/**
 * A copy of `value` under `guide`, or the `Stop` that refuses it: `earlier`
 * is what the place held before the step, read only where MetaKit made it,
 * so a keyed list copies only the rows it holds that `earlier` did not. A
 * built-in is rebuilt from what was read of it.
 */
export const copyOf = /* @__PURE__ */ walkWith(builtinCopy)
