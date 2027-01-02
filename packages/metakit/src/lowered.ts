/**
 * What a lowered step calls on a page (`@doeixd/metakit/lowered`): each
 * operator a lowering knows as a plain function, the reads and writes of a
 * state held as plain objects and arrays, and the table a keyed list is held
 * in, which a page builds with `keyed('id', rows)` and `Keyed` is too.
 * Nothing here imports Effect or any module of MetaKit but these, the table
 * the one answer to whether text is portable (`portable.ts`) and the marker of a key left out (`absent.ts`), so a page that runs a step `Compile` wrote holds these functions and
 * nothing else; a bundler keeps the ones the step names.
 *
 * Every function gives evaluation's answer for the operator it is named
 * after: a value, null, or a thrown `Refusal` with evaluation's reason, place
 * and words. `test/lower.test.ts` holds the two to one answer.
 */
export {
  ABSENT,
  all,
  at,
  Blocked,
  branch,
  isOption,
  optionPayload,
  read,
  readTerm,
  toOption,
  unmatched,
  type Answer,
  type Origin,
  type Outcome,
  type Segment,
  type Why,
} from './loweredBase.js'
export { readLogical } from './loweredLogical.js'
export { choosing } from './loweredChoice.js'
export { movedFields } from './loweredFields.js'
export { heldAgain, moved, movedWhole, present, readAgain, readPlaced } from './loweredPlaced.js'
export { ill, Refusal } from './loweredRefusal.js'
export { sets } from './loweredSets.js'
export { declared, nulRefusal, optionSet, subject, unwrapOption } from './loweredScreen.js'
export {
  add,
  among,
  and,
  append,
  append as appendKeyed,
  concat,
  contains,
  endsWith,
  equals,
  gt,
  gte,
  is,
  isIn,
  isNull,
  len,
  lowerAscii,
  lt,
  lte,
  mul,
  neg,
  not,
  or,
  record,
  startsWith,
  sub,
  textGt,
  textGte,
  textLt,
  textLte,
  trim,
  upperAscii,
} from './loweredOps.js'
export {
  any,
  count,
  every,
  find,
  holdFieldKeyed,
  holdKeyed,
  keep,
  keyed,
  keyedRows,
  keyOf,
  patch,
  pinned,
  remove,
  replace,
  rowOf,
  rows,
} from './loweredRows.js'
export { rekeyed } from './loweredEdit.js'
export {
  hold,
  payloadParts,
  type FieldPlan,
  type Plan,
  type PrintedPlan,
  type UnkeyedPlan,
} from './loweredHold.js'
export { carry } from './loweredCarry.js'
export { indexedByField } from './loweredTable.js'
export { isTable, type KeyedTable } from './keyedTable.js'
// The built-ins a step's own code calls, captured at load: written code names no global.
export {
  append as push,
  hasOwn,
  isArray,
  isFiniteNumber,
  isSafeInteger,
  matches,
} from './platform.js'
export { hasNul } from './portable.js'
export { reads, type EnvReads } from './loweredCopy.js'
export { beginAdmission } from './stateCopy.js'
export {
  admitsOption,
  copied,
  copiedRoot,
  decoded,
  keptRow,
  startedRow,
  taken,
  written,
  writtenRoot,
} from './loweredWritten.js'
export {
  answerRefused,
  blocked,
  eachGuard,
  guardRefused,
  keepsTag,
  pin,
  put,
  refused,
  stepMachine,
  unguarded,
  variant,
} from './loweredStep.js'
