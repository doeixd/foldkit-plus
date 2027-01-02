import type { SchemaAST } from 'effect'
import { some } from './platform.js'

export const INTEGER_CHECK_ID = 'effect/schema/isInt'
export const FINITE_CHECK_ID = 'effect/schema/isFinite'

// Zero-value-import leaf: imported by `./aggregates`, which must stay under its
// bundle ceiling without pulling in `effect/Schema` or `./build`.
/** Whether `check` is Effect's `isInt`, or a group that holds it (`Schema.Int` is such a group). */
export const isIntCheck = (check: SchemaAST.Check<unknown>): boolean =>
  check.annotations?.representation?.id === INTEGER_CHECK_ID ||
  (check._tag === 'FilterGroup' && some(check.checks, isIntCheck))

/** Whether `check` is Effect's `isFinite`. */
export const isFiniteCheck = (check: SchemaAST.Check<unknown>): boolean =>
  check.annotations?.representation?.id === FINITE_CHECK_ID

/** Whether `check` refuses NaN and an infinity because it is Effect's `isFinite`, or its `isInt`. */
export const holdsFinite = (check: SchemaAST.Check<unknown>): boolean =>
  isFiniteCheck(check) || isIntCheck(check)
