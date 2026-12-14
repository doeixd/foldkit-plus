/**
 * A connection's identity: the facts every read and every cache key shares. They
 * live apart from `Query` because `Query.define` carries the body capability,
 * the code that judges rows on the client; a module that only keys a list by
 * its identity must not reach it.
 */
import { Schema } from 'effect'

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

/** A value the encoding cannot tell from another, so it is refused rather than collapsed. */
export class QueryInputNotEncodable extends Schema.TaggedError<QueryInputNotEncodable>()(
  'QueryInputNotEncodable',
  { message: Schema.String },
) {}

const refuse = (what: string): never => {
  throw new QueryInputNotEncodable({ message: `A query input cannot hold ${what}.` })
}

const write = (value: unknown, ancestors: Set<object>, strict: boolean): string => {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value)
    case 'number':
      // JSON writes NaN, the infinities as `null` and -0 as `0`; each gets its own text.
      return Object.is(value, -0)
        ? '-0'
        : Number.isFinite(value)
          ? JSON.stringify(value)
          : String(value)
    case 'bigint':
      return `${value}n`
    case 'undefined':
      return 'undefined'
    case 'function':
      return strict ? refuse('a function') : 'undefined'
    case 'symbol':
      return strict ? refuse('a symbol') : 'undefined'
    case 'object':
      break
  }
  if (value === null) return 'null'
  if (ancestors.has(value)) return refuse('a cycle')
  if (strict && !Array.isArray(value)) {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null)
      return refuse('an object that is not plain (a Date, a Map, a class instance)')
  }
  ancestors.add(value)
  const text = Array.isArray(value)
    ? `[${value.map(item => write(item, ancestors, strict)).join(',')}]`
    : `{${Object.keys(value)
        .filter(key => (value as Record<string, unknown>)[key] !== undefined)
        .sort()
        .map(
          key =>
            `${JSON.stringify(key)}:${write((value as Record<string, unknown>)[key], ancestors, strict)}`,
        )
        .join(',')}}`
  ancestors.delete(value)
  return text
}

// A live list must have the same name on both ends, and queryRequest parses
// the input back out. Effect's Hash can collide and PrimaryKey leaves the encoding to us.
/**
 * The canonical text of a value: object keys sorted, undefined-valued keys
 * dropped, so equal values encode equally and, for what JSON and its extensions
 * below can hold, distinct values encode distinctly.
 *
 * Ordinary JSON is written exactly as `JSON.stringify` writes it. What JSON
 * cannot hold is written as a bare token no JSON text contains: `NaN`,
 * `Infinity`, `-Infinity`, `-0`, an array element's `undefined` and a bigint's
 * `12n`. A bare top-level `undefined` is `null` (the absent input of a query
 * that takes none, which the wire cannot tell from a null). A text with a bare
 * token is not JSON: `JSON.parse` refuses it.
 *
 * This is also the memo key of structures that hold Schemas and classes, so a
 * function or a symbol is written as `undefined` here; `queryIdentity` is the
 * strict form and refuses them. A cycle throws `QueryInputNotEncodable` in both.
 */
export const stableStringify = (value: unknown): string =>
  value === undefined ? 'null' : write(value, new Set(), false)

const strictText = (value: unknown): string =>
  value === undefined ? 'null' : write(value, new Set(), true)

/**
 * A connection's identity: the query's name and its input, encoded and
 * canonical. What the client keys a list by, and what a server that runs a
 * query from its request (a live list) names the list as.
 *
 * Throws `QueryInputNotEncodable` for an input holding a function, a symbol, a
 * cycle or an object that is not plain: two such inputs could share a text.
 */
export const queryIdentity = (query: string, encodedInput: unknown): string =>
  `${query}${IDENTITY_SEPARATOR}${strictText(encodedInput)}`
