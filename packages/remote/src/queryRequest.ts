/** The wire request a planned query sends. */
import { Option, Result, type Schema } from 'effect'
import type { QueryWindow } from './query.js'
import { IDENTITY_SEPARATOR, parseCanonical } from './queryIdentity.js'
import type { RelationRequirement } from './requirement.js'
import { RemoteQueryError, type QueryRequest } from './wire.js'

/**
 * The wire request of a planned query; a `QueryRef` identity carries the query
 * name and the canonical encoded input. A connection requirement built by hand
 * with another identity cannot be run, and fails as a query would.
 */
export const parsedQueryRequest = (query: {
  readonly identity: string
  readonly window: QueryWindow
  readonly select?: RelationRequirement | undefined
}): Result.Result<Schema.Schema.Type<typeof QueryRequest>, RemoteQueryError> => {
  const separator = query.identity.indexOf(IDENTITY_SEPARATOR)
  if (separator < 0) {
    return Result.fail(
      new RemoteQueryError({
        message: `connection "${query.identity}" is not a query's: only a QueryRef identity can be run`,
      }),
    )
  }
  const parsed = parseCanonical(query.identity.slice(separator + 1))
  if (Option.isNone(parsed)) {
    return Result.fail(
      new RemoteQueryError({ message: `connection "${query.identity}" carries no encoded input` }),
    )
  }
  return Result.succeed({
    query: query.identity.slice(0, separator),
    input: parsed.value,
    window: query.window,
    ...(query.select === undefined ? {} : { select: query.select }),
  })
}
