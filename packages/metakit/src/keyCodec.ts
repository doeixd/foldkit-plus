/**
 * How a key is written and read, for a Schema already admitted as a key
 * Schema: the three forms of `@doeixd/metakit/key` (JSON, one text, text
 * segments) and their decoders, which accept only what the encoder writes.
 * `Key` and `Address` read these; neither checks a Schema twice.
 */
import { Result, Schema, SchemaAST } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { admit } from './keyAdmission.js'
import { describeRefusal, openTaken, takeWire, type WireLimits } from './wireTake.js'

/** A Schema a key's functions take: one needing no service to decode or encode. */
export type KeySchema = Schema.Top & {
  readonly DecodingServices: never
  readonly EncodingServices: never
}

/** A key written as JSON: text, a number, a boolean, a list or an object of these. */
export type Json =
  | string
  | number
  | boolean
  | ReadonlyArray<Json>
  | { readonly [field: string]: Json }

/**
 * A text, JSON value or list of segments that is not a key's written form:
 * not JSON or not the Schema's number of segments (`'malformed'`), refused by
 * the Schema (`'invalid'`), or a second spelling of a key that is written
 * another way (`'not-canonical'`: `1.0`, an escape the encoder does not use,
 * `-0`, `01`).
 */
export class InvalidKey extends Schema.TaggedError<InvalidKey>()('InvalidKey', {
  reason: Schema.Literals(['malformed', 'invalid', 'not-canonical']),
  detail: Schema.String,
}) {}

/** A key read from its written form, or why that form is no key's. */
export type Decoder<A, I> = (input: I) => Result.Result<A, InvalidKey>

/** `schema`, or the `NotAKey` it is refused with, thrown. */
export const admitted = (schema: KeySchema): KeySchema => {
  const result = admit(schema)
  if (Result.isFailure(result)) throw result.failure
  return schema
}

// -0 is the key 0: the reference compares them equal, so they share one text.
export const normalized = (value: unknown): unknown => {
  if (typeof value === 'number') return value + 0
  if (Array.isArray(value)) return value.map(normalized)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([field, part]) => [field, normalized(part)]),
    )
  }
  return value
}

const invalid = (reason: InvalidKey['reason'], detail: string) => new InvalidKey({ reason, detail })

const strict = { onExcessProperty: 'error' } as const

const textOf = (json: unknown): Result.Result<string, InvalidKey> =>
  // cast: `canonical` reads any value and refuses, as `Unhashable`, what is not JSON.
  Result.mapError(canonical(json as Hashable), unhashable =>
    invalid('not-canonical', `not a key's JSON: ${unhashable.detail}`),
  )

/** The key a decoder read, where writing it again gives what was read; otherwise a second spelling of it. */
const canonicalOnly = <W>(
  read: Result.Result<unknown, InvalidKey>,
  given: W,
  write: (key: unknown) => W,
  same: (written: W, given: W) => boolean,
): Result.Result<unknown, InvalidKey> =>
  Result.flatMap(read, key => {
    const written = write(key)
    return same(written, given)
      ? Result.succeed(key)
      : Result.fail(invalid('not-canonical', `the key is written ${JSON.stringify(written)}`))
  })

export const jsonEncoder = (key: KeySchema): ((value: unknown) => Json) => {
  const encode = Schema.encodeUnknownResult(Schema.toCodecJson(key))
  return value => {
    const encoded = encode(normalized(value), strict)
    if (Result.isFailure(encoded)) throw invalid('invalid', encoded.failure.message)
    // cast: `toCodecJson` writes JSON, and a key Schema admits no value it writes as anything else.
    return encoded.success as Json
  }
}

export const textEncoder = (key: KeySchema): ((value: unknown) => string) => {
  const json = jsonEncoder(key)
  return value => Result.getOrThrow(textOf(json(value)))
}

/** What a value of a key's tree counts for at the way in, and how many levels it nests. */
const sizeOf = (tree: unknown): readonly [values: number, levels: number] => {
  if (typeof tree !== 'object' || tree === null) return [1, 0]
  const own = Array.isArray(tree) ? 1 : 2
  let values = 1
  let levels = 0
  for (const part of Object.values(tree)) {
    const [inside, below] = sizeOf(part)
    values += own - 1 + inside
    levels = Math.max(levels, below)
  }
  return [values, levels + 1]
}

/**
 * A key Schema fixes how many parts its keys have, so it bounds what is read
 * as one: four times its parts and 64 more, four levels past its own. The room
 * is for a near miss (a key wrapped in a list, a row given for its key), which
 * the Schema then refuses by the place that is wrong. Text has no bound of its
 * own: a key's text is as long as its Schema admits.
 */
const keyLimits = (key: KeySchema): WireLimits => {
  const [values, levels] = sizeOf(unflatten(key.ast, [], 0)[0])
  return { maxDepth: levels + 4, maxValues: values * 4 + 64, maxString: Infinity }
}

/** `input` read once as plain data, or the `InvalidKey` it is refused with. */
const taking = (input: unknown, limits: WireLimits): Result.Result<unknown, InvalidKey> => {
  const got = takeWire(input, limits)
  return 'taken' in got
    ? Result.succeed(openTaken(got.taken))
    : Result.fail(invalid('malformed', describeRefusal(got.refusal)))
}

/** How many segments past its count a list is still read, so its refusal says how many it was given. */
export const SPARE_SEGMENTS = 64

/** A list of text segments read once: at most `atMost`, so a longer list is not copied. */
export const takeSegments = (
  input: unknown,
  atMost: number,
): Result.Result<ReadonlyArray<string>, InvalidKey> =>
  Result.flatMap(
    taking(input, { maxDepth: 0, maxValues: atMost + 1, maxString: Infinity }),
    given =>
      Array.isArray(given) && given.every(segment => typeof segment === 'string')
        ? Result.succeed(given)
        : Result.fail(invalid('malformed', 'not a list of text segments')),
  )

export const jsonDecoder = (key: KeySchema): Decoder<unknown, unknown> => {
  const decode = Schema.decodeUnknownResult(Schema.toCodecJson(key))
  const text = textEncoder(key)
  const limits = keyLimits(key)
  return input =>
    Result.flatMap(taking(input, limits), read =>
      Result.flatMap(textOf(read), given =>
        canonicalOnly(
          Result.mapError(decode(read, strict), error => invalid('invalid', error.message)),
          given,
          text,
          (a, b) => a === b,
        ),
      ),
    )
}

export const textDecoder = (key: KeySchema): Decoder<unknown, string> => {
  const fromJson = jsonDecoder(key)
  const text = textEncoder(key)
  return input => {
    let parsed: unknown
    try {
      parsed = JSON.parse(input)
    } catch {
      return Result.fail(invalid('malformed', 'not JSON'))
    }
    return canonicalOnly(fromJson(parsed), input, text, (a, b) => a === b)
  }
}

/** The leaves of a key's string tree in the Schema's declared order: one segment per scalar part. */
const flatten = (ast: SchemaAST.AST, tree: unknown, out: Array<string>): void => {
  if (SchemaAST.isSuspend(ast)) return flatten(ast.thunk(), tree, out)
  if (SchemaAST.isObjects(ast)) {
    for (const prop of ast.propertySignatures) {
      flatten(prop.type, (tree as Readonly<Record<PropertyKey, unknown>>)[prop.name], out)
    }
    return
  }
  if (SchemaAST.isArrays(ast)) {
    ast.elements.forEach((element, i) => flatten(element, (tree as ReadonlyArray<unknown>)[i], out))
    return
  }
  out.push(String(tree))
}

/** The string tree whose leaves are `segments` from `at`, and the index after the last one it read. */
const unflatten = (
  ast: SchemaAST.AST,
  segments: ReadonlyArray<string>,
  at: number,
): readonly [unknown, number] => {
  if (SchemaAST.isSuspend(ast)) return unflatten(ast.thunk(), segments, at)
  if (SchemaAST.isObjects(ast)) {
    const tree: Record<PropertyKey, unknown> = {}
    let next = at
    for (const prop of ast.propertySignatures) {
      const [part, after] = unflatten(prop.type, segments, next)
      Object.defineProperty(tree, prop.name, {
        value: part,
        enumerable: true,
        writable: true,
        configurable: true,
      })
      next = after
    }
    return [tree, next]
  }
  if (SchemaAST.isArrays(ast)) {
    const tree: Array<unknown> = []
    let next = at
    for (const element of ast.elements) {
      const [part, after] = unflatten(element, segments, next)
      tree.push(part)
      next = after
    }
    return [tree, next]
  }
  return [segments[at], at + 1]
}

/** How many text segments every key of `key` has: one per scalar part. */
export const segmentCount = (key: KeySchema): number => unflatten(key.ast, [], 0)[1]

export const segmentsEncoder = (key: KeySchema): ((value: unknown) => ReadonlyArray<string>) => {
  const encode = Schema.encodeUnknownResult(Schema.toCodecStringTree(key))
  return value => {
    const tree = encode(normalized(value), strict)
    if (Result.isFailure(tree)) throw invalid('invalid', tree.failure.message)
    const out: Array<string> = []
    flatten(key.ast, tree.success, out)
    return out
  }
}

export const segmentsDecoder = (key: KeySchema): Decoder<unknown, ReadonlyArray<string>> => {
  const decode = Schema.decodeUnknownResult(Schema.toCodecStringTree(key))
  const segmentsOf = segmentsEncoder(key)
  const atMost = segmentCount(key) + SPARE_SEGMENTS
  return input =>
    Result.flatMap(takeSegments(input, atMost), segments => {
      const [tree, read] = unflatten(key.ast, segments, 0)
      if (read !== segments.length) {
        return Result.fail(
          invalid('malformed', `a key of ${read} segments, given ${segments.length}`),
        )
      }
      return canonicalOnly(
        Result.mapError(decode(tree, strict), error => invalid('invalid', error.message)),
        segments,
        segmentsOf,
        (written, given) => written.every((segment, i) => segment === given[i]),
      )
    })
}
