/**
 * A connection's identity: the facts every read and every cache key shares. They
 * live apart from `Query` because `Query.define` carries the body capability,
 * the code that judges rows on the client; a module that only keys a list by
 * its identity must not reach it.
 */

/**
 * What separates a query's name from its canonical encoded input in a
 * connection identity.
 *
 * NUL, because `JSON.stringify` escapes it inside a string (`\u0000`) and a
 * query name is a TypeScript identifier — so the first occurrence is always the
 * boundary, and a name or an input value cannot forge one. Anything recovering
 * the query from an identity splits here.
 */
export const IDENTITY_SEPARATOR = '\u0000'

/** Stable stringify: object keys sorted, undefined-valued keys dropped, so equal inputs encode equally. */
export const stableStringify = (value: unknown): string => {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .filter(key => record[key] !== undefined)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`
}

/**
 * A connection's identity: the query's name and its input, encoded and
 * canonical. What the client keys a list by, and what a server that runs a
 * query from its request (a live list) names the list as.
 */
export const queryIdentity = (query: string, encodedInput: unknown): string =>
  `${query}${IDENTITY_SEPARATOR}${stableStringify(encodedInput)}`
