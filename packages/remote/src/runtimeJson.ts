/**
 * Values JSON cannot hold, as JSON, and back: the runtime fields of a Remote Model (the entity
 * store, the ledgers) and the values of a row wherever one crosses (the wire, a saved cache, a
 * resumed page, a stored write).
 *
 * A row holds what its fields' Schemas encode to, which may be a `Date` or a `bigint`, and a Model
 * holds a `Set` in every entity entry. Each such value is written as a tagged object and read back
 * as what it was; plain data passes through unchanged. What is read comes from outside, so a tag
 * that says nothing readable is a refusal of the Schema, never a throw or a guess.
 */
import { Effect, Option, Result, Schema, SchemaIssue, SchemaTransformation } from 'effect'
import { Base64 } from 'effect/encoding'
import { isEffectOption, isEffectRedacted } from '@doeixd/metakit/build'
import { put } from './record.js'

/** The key a tagged value carries. An object that has it as its own key is wrapped too. */
const TAG = '~remote'

/** What nests deeper is refused: walking it would run out of stack. */
const MAX_DEPTH = 512

/** Longer than any database's integer; reading a longer one takes time that grows with its square. */
const MAX_DIGITS = 4096

type Frozen = Schema.Json
type Path = ReadonlyArray<string>

/** Why a value does not cross. Thrown inside a walk, and an issue of the Schema outside it. */
class Uncrossable extends Error {}

const refuse = (what: string, path: Path, why = ''): never => {
  throw new Uncrossable(`${what} at ${path.length === 0 ? 'the top' : path.join('.')}${why}`)
}

const deeper = (path: Path, key: string): Path =>
  path.length >= MAX_DEPTH ? refuse('a value nested too deeply', path.slice(0, 3)) : [...path, key]

const tagged = (kind: string, value?: Frozen): Frozen =>
  value === undefined ? { [TAG]: kind } : { [TAG]: kind, v: value }

const isPlain = (value: object): boolean => {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const freeze = (value: unknown, path: Path): Frozen => {
  const at = (key: string) => deeper(path, key)
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : tagged('number', String(value))
  if (value === undefined) return tagged('undefined')
  if (typeof value === 'bigint') {
    const digits = String(value)
    return digits.length > MAX_DIGITS
      ? refuse('a bigint too long to send', path)
      : tagged('bigint', digits)
  }
  if (value instanceof Date)
    return Number.isNaN(value.getTime())
      ? refuse('an invalid Date', path)
      : tagged('date', value.getTime())
  // A view writes its own bytes, not the buffer's it looks into.
  if (value instanceof Uint8Array) return tagged('bytes', Base64.encode(value))
  if (isEffectRedacted(value)) return refuse('a secret (Schema.Redacted)', path)
  if (isEffectOption(value))
    return Option.isSome(value) ? tagged('some', freeze(value.value, at('value'))) : tagged('none')
  if (value instanceof Set)
    return tagged(
      'set',
      Array.from(value, (each, index) => freeze(each, at(String(index)))),
    )
  if (value instanceof Map)
    return tagged(
      'map',
      Array.from(value, ([key, each], index) => [
        freeze(key, at(`${index}.key`)),
        freeze(each, at(`${index}.value`)),
      ]),
    )
  if (Array.isArray(value)) return value.map((each, index) => freeze(each, at(String(index))))
  if (typeof value === 'object' && isPlain(value)) {
    const record: Record<string, Frozen> = {}
    for (const [key, each] of Object.entries(value)) put(record, key, freeze(each, at(key)))
    return Object.hasOwn(record, TAG) ? tagged('object', record) : record
  }
  return refuse(
    `a ${typeof value === 'object' ? 'non-plain object' : typeof value}`,
    path,
    ', which has no JSON form',
  )
}

/**
 * Reads tagged JSON back. What it is given is JSON: the Schemas that read through it say so.
 */
const revive = (value: unknown, path: Path): unknown => {
  const at = (key: string) => deeper(path, key)
  if (Array.isArray(value)) return value.map((each, index) => revive(each, at(String(index))))
  if (value === null || typeof value !== 'object' || !isPlain(value)) return value
  const entries = (record: object): Record<string, unknown> => {
    const read: Record<string, unknown> = {}
    for (const [key, each] of Object.entries(record)) put(read, key, revive(each, at(key)))
    return read
  }
  if (!Object.hasOwn(value, TAG)) return entries(value)
  const { [TAG]: kind, v: inner } = value as { readonly [TAG]: unknown; readonly v?: unknown }
  const list = (): ReadonlyArray<unknown> =>
    Array.isArray(inner) ? inner : refuse('a malformed list', path)
  switch (kind) {
    case 'undefined':
      return undefined
    case 'number':
      return inner === 'NaN' || inner === 'Infinity' || inner === '-Infinity'
        ? Number(inner)
        : refuse('a malformed number', path)
    case 'bigint':
      return typeof inner === 'string' && inner.length <= MAX_DIGITS && /^-?\d+$/.test(inner)
        ? BigInt(inner)
        : refuse('a malformed bigint', path)
    case 'date': {
      const date = typeof inner === 'number' ? new Date(inner) : undefined
      return date === undefined || Number.isNaN(date.getTime())
        ? refuse('a malformed Date', path)
        : date
    }
    case 'bytes':
      return typeof inner === 'string'
        ? Result.getOrElse(Base64.decode(inner), () => refuse('malformed bytes', path))
        : refuse('malformed bytes', path)
    case 'some':
      return Option.some(revive(inner, at('value')))
    case 'none':
      return Option.none()
    case 'set':
      return new Set(list().map((each, index) => revive(each, at(String(index)))))
    case 'map':
      return new Map(
        list().map((pair, index): readonly [unknown, unknown] =>
          Array.isArray(pair) && pair.length === 2
            ? [revive(pair[0], at(`${index}.key`)), revive(pair[1], at(`${index}.value`))]
            : refuse('a malformed entry', at(String(index))),
        ),
      )
    case 'object':
      return typeof inner === 'object' && inner !== null && isPlain(inner)
        ? entries(inner)
        : refuse('a malformed object', path)
    default:
      return refuse('a value of an unknown kind', path)
  }
}

const walked = <A>(walk: () => A): Effect.Effect<A, SchemaIssue.Issue> => {
  try {
    return Effect.succeed(walk())
  } catch (error) {
    if (!(error instanceof Uncrossable)) throw error
    return Effect.fail(new SchemaIssue.InvalidValue({ message: error.message }))
  }
}

const isJson = Schema.is(Schema.Json)

/**
 * `value` as `JSON.stringify` writes it where it holds `undefined`: a key without its value is left
 * out, and an item of a list is null. Nothing else is changed; what is not JSON is refused.
 */
const withoutUndefined = (value: unknown, path: Path): Frozen => {
  if (value === null || typeof value !== 'object')
    return isJson(value) ? value : refuse('a value JSON does not write', path)
  const each = (held: unknown, key: string) => withoutUndefined(held, deeper(path, key))
  if (Array.isArray(value))
    return value.map((item, index) => (item === undefined ? null : each(item, String(index))))
  if (!isPlain(value)) return refuse('an instance', path)
  const record: Record<string, Frozen> = {}
  for (const [key, held] of Object.entries(value))
    if (held !== undefined) put(record, key, each(held, key))
  return record
}

/** JSON as code holds it before it is text: a key may be there as `undefined`, which text leaves out. */
const SentJson = Schema.declare(
  (value: unknown): value is Frozen =>
    isJson(value) || Result.isSuccess(Result.try(() => withoutUndefined(value, []))),
  {
    expected: 'JSON value',
    toCodecJson: () => undefined,
    representation: { id: 'effect/schema/Json', payload: null },
  },
)

/**
 * What Remote carries and only a descriptor's codec can read (a mutation's input, its answer, its
 * refusal): the JSON that codec wrote, `unknown` in code until the codec reads it back. A client or
 * a server in the same page may hand it on as it is, so a key left as `undefined` is taken.
 */
export const carriedJson = SentJson.pipe(
  Schema.decodeTo(
    Schema.Unknown,
    SchemaTransformation.transformEffect<unknown, Frozen>({
      decode: Effect.succeed,
      encode: value =>
        isJson(value) ? Effect.succeed(value) : walked(() => withoutUndefined(value, [])),
    }),
  ),
)

/**
 * A runtime value as the Model schema carries it: `unknown` in code, and tagged JSON once encoded.
 */
export const runtimeJson = Schema.Json.pipe(
  Schema.decodeTo(
    Schema.Unknown,
    SchemaTransformation.transformEffect<unknown, Frozen>({
      decode: stored => walked(() => revive(stored, [])),
      encode: value => walked(() => freeze(value, [])),
    }),
  ),
)

const Values = Schema.Record(Schema.String, Schema.Unknown)
type Values = typeof Values.Type

const eachOf = <A>(values: Values, form: (value: unknown, path: Path) => A): Record<string, A> => {
  const out: Record<string, A> = {}
  for (const [field, value] of Object.entries(values)) put(out, field, form(value, [field]))
  return out
}

/** A row's values by field, each as its field's Schema encodes it; JSON wherever the row crosses. */
export const rowValues = Schema.JsonObject.pipe(
  Schema.decodeTo(
    Values,
    SchemaTransformation.transformEffect({
      decode: (stored): Effect.Effect<Values, SchemaIssue.Issue> =>
        walked(() => eachOf(stored, revive)),
      encode: (values: Values) => walked(() => eachOf(values, freeze)),
    }),
  ),
)

export const encodeRowValues = Schema.encodeUnknownSync(rowValues)
export const decodeRowValues = Schema.decodeUnknownSync(rowValues)
