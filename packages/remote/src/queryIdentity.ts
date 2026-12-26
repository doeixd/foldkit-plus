/**
 * A connection's identity: the facts every read and every cache key shares. They
 * live apart from `Query` because `Query.define` carries the body capability,
 * the code that judges rows on the client; a module that only keys a list by
 * its identity must not reach it.
 */
import { Option, Schema } from 'effect'

/**
 * What separates a query's name from its canonical encoded input in a
 * connection identity.
 *
 * NUL, because `JSON.stringify` escapes it inside a string (`\u0000`) and
 * `queryIdentity` refuses any query name containing it — so the first
 * occurrence is always the boundary, and a name or an input value cannot forge
 * one. Anything recovering the query from an identity splits here.
 */
export const IDENTITY_SEPARATOR = '\u0000'

/** Maximum nesting depth for canonical serialization and parsing. */
const MAX_DEPTH = 256

/** Maximum visited values and array slots during strict serialization and parsing. */
const MAX_NODES = 16_384

/** Maximum output length in UTF-16 code units during strict serialization and parsing. */
const MAX_OUTPUT_CHARS = 1_048_576

/** Maximum decimal digits accepted for a BigInt literal during canonical parsing. */
const MAX_BIGINT_DIGITS = 1_024

/** A value the encoding cannot tell from another, so it is refused rather than collapsed. */
export class QueryInputNotEncodable extends Schema.TaggedError<QueryInputNotEncodable>()(
  'QueryInputNotEncodable',
  { message: Schema.String },
) {}

const refuse = (what: string): never => {
  throw new QueryInputNotEncodable({ message: `A query input cannot hold ${what}.` })
}

type Budget = { nodes: number; chars: number }

// Only the strict encoding is budgeted: it encodes a query's input, which a
// server takes off the wire. `stableStringify` keys the process's own values
// (a page's whole ask, a persisted store), whose size the process owns.
let activeBudget: Budget | undefined

const chargeNodes = (delta: number): void => {
  if (activeBudget === undefined) return
  activeBudget.nodes += delta
  if (activeBudget.nodes > MAX_NODES) refuse('a value larger than the encoding limit')
}

const chargeChars = (delta: number): void => {
  if (activeBudget === undefined) return
  activeBudget.chars += delta
  if (activeBudget.chars > MAX_OUTPUT_CHARS) refuse('a value larger than the encoding limit')
}

const encode = (value: unknown, strict: boolean): string => {
  const previous = activeBudget
  activeBudget = strict ? { nodes: 0, chars: 0 } : undefined
  try {
    return write(value, new Set(), strict, 0)
  } finally {
    activeBudget = previous
  }
}

const writePrimitive = (value: unknown, strict: boolean): string => {
  switch (typeof value) {
    case 'string':
      if (activeBudget !== undefined && value.length > MAX_OUTPUT_CHARS)
        return refuse('a value larger than the encoding limit')
      return JSON.stringify(value)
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
    default:
      return 'null'
  }
}

const write = (value: unknown, ancestors: Set<object>, strict: boolean, depth: number): string => {
  if (depth > MAX_DEPTH) return refuse('a value deeper than the nesting limit')
  chargeNodes(1)
  if (typeof value !== 'object' || value === null) {
    const text = writePrimitive(value, strict)
    chargeChars(text.length)
    return text
  }
  if (ancestors.has(value)) return refuse('a cycle')
  if (strict && Object.getOwnPropertySymbols(value).length > 0) return refuse('a symbol key')
  if (Array.isArray(value)) {
    if (strict && Object.getPrototypeOf(value) !== Array.prototype)
      return refuse('an object that is not plain (an Array subclass)')
    chargeNodes(value.length)
    ancestors.add(value)
    const parts: string[] = []
    let ownIndices = 0
    for (let i = 0; i < value.length; i++) {
      if (Object.hasOwn(value, i)) {
        ownIndices++
        parts.push(write(value[i], ancestors, strict, depth + 1))
      } else {
        parts.push('hole')
      }
    }
    ancestors.delete(value)
    if (strict && Object.keys(value).length !== ownIndices)
      return refuse('an array with extra properties')
    if (strict && Object.getOwnPropertyNames(value).length !== Object.keys(value).length + 1)
      return refuse('a non-enumerable property')
    const holes = value.length - ownIndices
    chargeChars(holes * 4 + (parts.length > 0 ? parts.length + 1 : 2))
    return `[${parts.join(',')}]`
  }
  if (strict) {
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null)
      return refuse('an object that is not plain (a Date, a Map, a class instance)')
  }
  const keys = Object.keys(value).sort()
  if (strict && Object.getOwnPropertyNames(value).length !== keys.length)
    return refuse('a non-enumerable property')
  chargeNodes(keys.length)
  ancestors.add(value)
  const parts: string[] = []
  for (const key of keys) {
    const field = (value as Record<string, unknown>)[key]
    if (field !== undefined) {
      const before = activeBudget?.chars ?? 0
      parts.push(`${JSON.stringify(key)}:${write(field, ancestors, strict, depth + 1)}`)
      const written = activeBudget !== undefined ? activeBudget.chars - before : 0
      chargeChars(parts[parts.length - 1]!.length - written)
    }
  }
  ancestors.delete(value)
  chargeChars(parts.length > 0 ? parts.length + 1 : 2)
  return `{${parts.join(',')}}`
}

// A live list must have the same name on both ends, and queryRequest parses
// the input back out. Effect's Hash can collide and PrimaryKey leaves the encoding to us.
/**
 * The canonical text of a plain JSON-like value: object keys sorted,
 * undefined-valued keys dropped, so equal values encode equally and, for what
 * JSON and its extensions below can hold, distinct values encode distinctly.
 *
 * Ordinary JSON is written exactly as `JSON.stringify` writes it. What JSON
 * cannot hold is written as a bare token no JSON text contains: `NaN`,
 * `Infinity`, `-Infinity`, `-0`, an array element's `undefined`, a sparse array
 * slot's `hole` and a bigint's `12n`. A bare top-level `undefined` is `null`
 * (the absent input of a query that takes none, which the wire cannot tell from
 * a null). A text with a bare token is not JSON: `JSON.parse` refuses it; use
 * `parseCanonical` to recover the value.
 *
 * Intended for plain JSON-like values and internal memo keys of structures that
 * hold Schemas and classes: functions and symbols write as `undefined`, symbol
 * keys and non-enumerable properties are omitted, and non-plain objects with no
 * enumerable own keys (`Date`, `Map`, `Set`, `RegExp`, Effect `Option`, class
 * instances) collapse to `'{}'`. Do not use this for cache keys over arbitrary
 * values — use `queryIdentity` or `strictStringify` instead. A cycle or
 * excessive depth throws `QueryInputNotEncodable`. It has no size limit: it
 * keys values the process built (a page's whole ask, a persisted store), and a
 * value off the wire has already been held to the request's byte limit.
 */
export const stableStringify = (value: unknown): string =>
  value === undefined ? 'null' : encode(value, false)

/**
 * Strict canonical text: refuses functions, symbols, symbol keys,
 * non-enumerable own properties, cycles, non-plain objects, excessive depth,
 * and inputs exceeding the node or output-size limits that `parseCanonical`
 * also holds an identity to.
 */
export const strictStringify = (value: unknown): string =>
  value === undefined ? 'null' : encode(value, true)

/**
 * A connection's identity: the query's name and its input, encoded and
 * canonical. What the client keys a list by, and what a server that runs a
 * query from its request (a live list) names the list as.
 *
 * Throws `QueryInputNotEncodable` for a query name holding `IDENTITY_SEPARATOR`
 * or an input holding a function, a symbol, a symbol key, a non-enumerable own
 * property, a cycle, excessive depth, an object that is not plain, or a value
 * exceeding the node or output-size limits: two such inputs could share a text
 * or exhaust memory.
 */
export const queryIdentity = (query: string, encodedInput: unknown): string => {
  if (query.includes(IDENTITY_SEPARATOR)) {
    throw new QueryInputNotEncodable({
      message: 'A query name cannot hold the identity separator.',
    })
  }
  return `${query}${IDENTITY_SEPARATOR}${strictStringify(encodedInput)}`
}

const HOLE = Symbol('hole')
const BIGINT_RE = /-?(?:0|[1-9]\d*)n/y
const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  })
}

/**
 * Parses canonical text produced by `strictStringify` / `queryIdentity`,
 * including non-JSON bare tokens (`NaN`, `Infinity`, `-Infinity`, `-0`,
 * `undefined`, `hole`, and bigints like `12n`). Returns `Option.none()` for
 * malformed, oversized, or excessively nested text.
 */
export const parseCanonical = (text: string): Option.Option<unknown> => {
  if (text.length > MAX_OUTPUT_CHARS) return Option.none()
  let pos = 0
  let nodes = 0

  const fail = (): never => {
    throw undefined
  }

  const readString = (): string => {
    const start = pos
    pos++
    while (pos < text.length) {
      const ch = text[pos++]
      if (ch === '\\') {
        if (pos >= text.length) fail()
        pos++
      } else if (ch === '"') {
        return JSON.parse(text.slice(start, pos)) as string
      }
    }
    return fail()
  }

  const readValue = (depth: number, allowHole: boolean): unknown => {
    if (depth > MAX_DEPTH || pos >= text.length || ++nodes > MAX_NODES) return fail()
    const ch = text[pos]
    if (ch === '"') return readString()
    if (ch === '{') {
      pos++
      const out: Record<string, unknown> = {}
      if (text[pos] === '}') {
        pos++
        return out
      }
      while (true) {
        if (text[pos] !== '"') return fail()
        const key = readString()
        if (text[pos] !== ':') return fail()
        pos++
        setOwn(out, key, readValue(depth + 1, false))
        if (text[pos] === ',') {
          pos++
          continue
        }
        if (text[pos] === '}') {
          pos++
          return out
        }
        return fail()
      }
    }
    if (ch === '[') {
      pos++
      const out: unknown[] = []
      if (text[pos] === ']') {
        pos++
        return out
      }
      let index = 0
      while (true) {
        const item = readValue(depth + 1, true)
        if (item !== HOLE) out[index] = item
        index++
        if (text[pos] === ',') {
          pos++
          continue
        }
        if (text[pos] === ']') {
          pos++
          out.length = index
          return out
        }
        return fail()
      }
    }
    if (text.startsWith('true', pos)) {
      pos += 4
      return true
    }
    if (text.startsWith('false', pos)) {
      pos += 5
      return false
    }
    if (text.startsWith('null', pos)) {
      pos += 4
      return null
    }
    if (text.startsWith('undefined', pos)) {
      pos += 9
      return undefined
    }
    if (text.startsWith('NaN', pos)) {
      pos += 3
      return NaN
    }
    if (text.startsWith('Infinity', pos)) {
      pos += 8
      return Infinity
    }
    if (text.startsWith('-Infinity', pos)) {
      pos += 9
      return -Infinity
    }
    if (allowHole && text.startsWith('hole', pos)) {
      pos += 4
      return HOLE
    }
    BIGINT_RE.lastIndex = pos
    const bigintMatch = BIGINT_RE.exec(text)
    if (bigintMatch !== null) {
      const raw = bigintMatch[0]
      const digitsLen = raw.length - (raw.startsWith('-') ? 2 : 1)
      if (digitsLen > MAX_BIGINT_DIGITS) return fail()
      pos += raw.length
      return BigInt(raw.slice(0, -1))
    }
    NUMBER_RE.lastIndex = pos
    const numberMatch = NUMBER_RE.exec(text)
    if (numberMatch !== null) {
      pos += numberMatch[0].length
      return Number(numberMatch[0])
    }
    return fail()
  }

  try {
    const value = readValue(0, false)
    if (pos !== text.length) return Option.none()
    return Option.some(value)
  } catch {
    return Option.none()
  }
}
