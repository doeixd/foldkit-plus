/** A Schema's checks with every group opened: the filters a reader of checks compares. */
import { Match, type SchemaAST } from 'effect'

export const flatChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check =>
    Match.valueTags(check, {
      FilterGroup: group => flatChecks(group.checks),
      Filter: filter => [filter],
    }),
  )
