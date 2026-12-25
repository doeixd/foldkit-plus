/** A Schema's checks with every group opened: the filters a reader of checks compares. */
import type { SchemaAST } from 'effect'
import { append } from './platform.js'

const open = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  out: Array<SchemaAST.Check<unknown>>,
): void => {
  for (let at = 0; at < checks.length; at++) {
    const check = checks[at]!
    switch (check._tag) {
      case 'FilterGroup':
        open(check.checks, out)
        break
      case 'Filter':
        append(out, check)
        break
      default:
        check satisfies never
    }
  }
}

export const flatChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> => {
  const out: Array<SchemaAST.Check<unknown>> = []
  if (checks !== undefined) open(checks, out)
  return out
}
