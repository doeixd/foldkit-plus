/** A Schema's checks with every group opened: the filters a reader of checks compares. */
import type { SchemaAST } from 'effect'

export const flatChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check => {
    switch (check._tag) {
      case 'FilterGroup':
        return flatChecks(check.checks)
      case 'Filter':
        return [check]
      default:
        return check satisfies never
    }
  })
