/**
 * An address names an instance (`@doeixd/metakit/address`): a row of a
 * keyed list, an entity, a field of that row. It is a root's declared name,
 * then a path whose keyed segments hold keys, written by the keys' Schemas
 * (`@doeixd/metakit/key`). It changes only when the root is renamed or a key
 * Schema changes, never when a rule, a guard or another field is edited, so
 * it is what stored and cached data is keyed by.
 *
 * ```ts
 * const StockQty = Address.define('inventory', StockKey, 'qty')
 * const at = Address.make(StockQty, ['acme', 'boston', 'p1'])
 * Address.text(at) // '["inventory",{"key":["acme","boston","p1"]},"qty"]'
 * ```
 *
 * An address is not a definition's hash (`Artifact.fingerprint`): that names
 * what a definition does and moves with every edit; neither type is
 * assignable to the other.
 */
import { Equal, Hash, PrimaryKey, Result, Schema } from 'effect'
import type { Brand } from 'effect'
import { canonical } from './hash.js'
import {
  admitted,
  jsonDecoder,
  jsonEncoder,
  normalized,
  segmentCount,
  segmentsDecoder,
  segmentsEncoder,
  SPARE_SEGMENTS,
  takeSegments,
  type Decoder,
  type Json,
  type KeySchema,
} from './keyCodec.js'
import type { KeyTypeCheck } from './keyTypes.js'

/** One step of an address's shape: a field, by its name, or a keyed segment, by its key Schema. */
export type Step = string | KeySchema

/** The keys an address of `Steps` holds, one per keyed segment, in order. */
export type KeysOf<Steps extends ReadonlyArray<Step>> = Steps extends readonly [
  infer First,
  ...infer Rest extends ReadonlyArray<Step>,
]
  ? First extends KeySchema
    ? readonly [First['Type'], ...KeysOf<Rest>]
    : KeysOf<Rest>
  : readonly []

/** Each keyed step of `Steps` checked as a key's type; a field passes. */
type StepsCheck<Steps extends ReadonlyArray<Step>> = {
  readonly [I in keyof Steps]: Steps[I] extends KeySchema
    ? Steps[I] & KeyTypeCheck<Steps[I]['Type']>
    : Steps[I]
}

/**
 * Where addresses of one shape sit: a root's declared name, the one string
 * that names it, and the steps below it. The name is the root's declared
 * name, which a rename declares; it is never read from a decoded value as
 * authority.
 */
export interface Shape<Steps extends ReadonlyArray<Step> = ReadonlyArray<Step>> {
  readonly root: string
  readonly steps: Steps
}

interface Codec {
  readonly json: (key: unknown) => Json
  readonly fromJson: Decoder<unknown, unknown>
  readonly segments: (key: unknown) => ReadonlyArray<string>
  readonly fromSegments: Decoder<unknown, ReadonlyArray<string>>
  readonly width: number
}

// What each key Schema of a shape is written and read by, derived once per Schema.
const codecs = new WeakMap<KeySchema, Codec>()
const codecOf = (schema: KeySchema): Codec => {
  let found = codecs.get(schema)
  if (found === undefined) {
    const key = admitted(schema)
    found = {
      json: jsonEncoder(key),
      fromJson: jsonDecoder(key),
      segments: segmentsEncoder(key),
      fromSegments: segmentsDecoder(key),
      width: segmentCount(key),
    }
    codecs.set(schema, found)
  }
  return found
}

/**
 * The shape of the addresses under `root`: each step a field name or a key
 * Schema. Every key Schema is admitted here, so a Schema that is not one
 * throws `NotAKey` at the definition.
 */
export const define = <const Steps extends ReadonlyArray<Step>>(
  root: string,
  ...steps: Steps & StepsCheck<Steps>
): Shape<Steps> => {
  for (const step of steps) if (typeof step !== 'string') codecOf(step)
  return { root, steps }
}

/** The text of an address, which nothing but `Address.text` makes: no digest or other text is one. */
export type AddressText = string & Brand.Brand<'@doeixd/metakit/address'>

/**
 * An instance's address: Effect's `Equal`, `Hash` and `PrimaryKey` all read
 * its one text, so an Effect `HashMap`, request cache or persistence store
 * keys by it with no adapter.
 */
export class Address<Steps extends ReadonlyArray<Step> = ReadonlyArray<Step>>
  implements Equal.Equal, PrimaryKey.PrimaryKey
{
  constructor(
    readonly shape: Shape<Steps>,
    readonly keys: KeysOf<Steps>,
    /** The address as JSON: the root's name, each field's name and `{ "key": … }` for each key. */
    readonly json: ReadonlyArray<Json>,
    readonly text: AddressText,
  ) {}

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof Address && that.text === this.text
  }

  [Hash.symbol](): number {
    return Hash.string(this.text)
  }

  [PrimaryKey.symbol](): string {
    return this.text
  }

  toJSON(): unknown {
    return this.json
  }
}

const textOf = (json: ReadonlyArray<Json>): AddressText =>
  // cast: `canonical` writes the address's JSON, a key's JSON among it; that text is what `AddressText` names.
  Result.getOrThrow(canonical(json)) as AddressText

const build = <Steps extends ReadonlyArray<Step>>(
  shape: Shape<Steps>,
  keys: KeysOf<Steps>,
  jsonKeys: ReadonlyArray<Json>,
): Address<Steps> => {
  let next = 0
  const json: Array<Json> = [shape.root]
  for (const step of shape.steps)
    json.push(typeof step === 'string' ? step : { key: jsonKeys[next++]! })
  return new Address(shape, keys, json, textOf(json))
}

/** The address under `shape` of `keys`, one per keyed segment. Throws `InvalidKey` for a key its Schema refuses. */
export const make = <Steps extends ReadonlyArray<Step>>(
  shape: Shape<Steps>,
  ...keys: KeysOf<Steps>
): Address<Steps> => {
  let next = 0
  const jsonKeys = shape.steps.flatMap(step =>
    typeof step === 'string' ? [] : [codecOf(step).json(keys[next++])],
  )
  return build(shape, normalized(keys) as KeysOf<Steps>, jsonKeys)
}

/**
 * An address as one text: the canonical JSON of the root's name, then each
 * field's name and `{"key": …}` holding each key's JSON. Two addresses have
 * the same text exactly where they have the same root, steps and keys.
 */
export const text = (address: Address): AddressText => address.text

/**
 * An address as text segments for a URL: the root's name, then each field's
 * name and each key's segments. Read back only against its shape, which says
 * how many segments each step takes.
 */
export const segments = (address: Address): ReadonlyArray<string> => {
  let next = 0
  return [
    address.shape.root,
    ...address.shape.steps.flatMap(step =>
      typeof step === 'string' ? [step] : codecOf(step).segments(address.keys[next++]),
    ),
  ]
}

/** Why a text or segments are not an address of a shape: another root or field (`'shape'`), or a key `Key` refuses. */
export class InvalidAddress extends Schema.TaggedError<InvalidAddress>()('InvalidAddress', {
  reason: Schema.Literals(['malformed', 'shape', 'key']),
  detail: Schema.String,
}) {}

const refuse = (reason: InvalidAddress['reason'], detail: string) =>
  Result.fail(new InvalidAddress({ reason, detail }))

/**
 * The address under `shape` whose text is `input`, and only that text: a
 * text `text` would not write, or one naming another root or field, is
 * refused.
 */
export const decode =
  <Steps extends ReadonlyArray<Step>>(shape: Shape<Steps>) =>
  (input: string): Result.Result<Address<Steps>, InvalidAddress> => {
    let parsed: unknown
    try {
      parsed = JSON.parse(input)
    } catch {
      return refuse('malformed', 'not JSON')
    }
    if (!Array.isArray(parsed) || parsed.length !== shape.steps.length + 1) {
      return refuse('shape', `not an address of ${shape.steps.length} steps`)
    }
    if (parsed[0] !== shape.root) return refuse('shape', `not under the root ${shape.root}`)
    const keys: Array<unknown> = []
    const jsonKeys: Array<Json> = []
    for (let i = 0; i < shape.steps.length; i++) {
      const step = shape.steps[i]!
      const part: unknown = parsed[i + 1]
      if (typeof step === 'string') {
        if (part !== step) return refuse('shape', `step ${i + 1} is not the field ${step}`)
        continue
      }
      if (
        typeof part !== 'object' ||
        part === null ||
        !('key' in part) ||
        Object.keys(part).length !== 1
      ) {
        return refuse('shape', `step ${i + 1} is not a key`)
      }
      const codec = codecOf(step)
      const key = codec.fromJson(part.key)
      if (Result.isFailure(key)) return refuse('key', key.failure.detail)
      keys.push(key.success)
      jsonKeys.push(codec.json(key.success))
    }
    // cast: each key was decoded by its step's Schema, in the order `KeysOf` lists them.
    const address = build(shape, keys as unknown as KeysOf<Steps>, jsonKeys)
    return address.text === input
      ? Result.succeed(address)
      : refuse('malformed', `the address is written ${address.text}`)
  }

/** The address under `shape` whose segments are `input`, refusing another root, field, or count of segments. */
export const decodeSegments =
  <Steps extends ReadonlyArray<Step>>(shape: Shape<Steps>) =>
  (given: ReadonlyArray<string>): Result.Result<Address<Steps>, InvalidAddress> => {
    const width = shape.steps.reduce(
      (sum, step) => sum + (typeof step === 'string' ? 1 : codecOf(step).width),
      1,
    )
    const read = takeSegments(given, width + SPARE_SEGMENTS)
    if (Result.isFailure(read)) return refuse('malformed', read.failure.detail)
    const input = read.success
    if (input[0] !== shape.root) return refuse('shape', `not under the root ${shape.root}`)
    const keys: Array<unknown> = []
    const jsonKeys: Array<Json> = []
    let at = 1
    for (const step of shape.steps) {
      if (typeof step === 'string') {
        if (input[at] !== step) return refuse('shape', `segment ${at} is not the field ${step}`)
        at++
        continue
      }
      const codec = codecOf(step)
      const key = codec.fromSegments(input.slice(at, at + codec.width))
      if (Result.isFailure(key)) return refuse('key', key.failure.detail)
      keys.push(key.success)
      jsonKeys.push(codec.json(key.success))
      at += codec.width
    }
    if (at !== input.length)
      return refuse('shape', `${input.length - at} segments past the address`)
    // cast: each key was decoded by its step's Schema, in the order `KeysOf` lists them.
    return Result.succeed(build(shape, keys as unknown as KeysOf<Steps>, jsonKeys))
  }
