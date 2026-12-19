import type { SchemaAST } from 'effect'

export const INTEGER_CHECK_ID = 'effect/schema/isInt'

// Zero-value-import leaf: imported by `./aggregates`, which must stay under its
// bundle ceiling without pulling in `effect/Schema` or `./build`.
/** Whether `check` is Effect's `isInt`, or a group that holds it (`Schema.Int` is such a group). */
export const isIntCheck = (check: SchemaAST.Check<unknown>): boolean =>
  check.annotations?.representation?.id === INTEGER_CHECK_ID ||
  (check._tag === 'FilterGroup' && check.checks.some(isIntCheck))
