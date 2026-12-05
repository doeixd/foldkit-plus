/**
 * A key is a value of a Schema (`@doeixd/metakit/key`): what names one row
 * of a list, one instance of an entity, one entry of a cache. Everything a
 * key can do is a function of its Schema, derived here and never written by
 * hand: whether the Schema is a key Schema at all (`admit`), when two keys
 * are the same (`equivalence`), which comes first (`order`), a number for a
 * hash table (`hash`), and the key written three ways from one rule: as JSON
 * (`encodeJson`), as one text (`encode`), and as text segments for a URL
 * (`encodeSegments`), each with its decoder, which accepts only what the
 * encoder writes.
 *
 * ```ts
 * const Stock = Schema.Tuple([Text.wellFormed, Schema.Int])
 * Key.encode(Stock)(['acme', 7]) // '["acme",7]'
 * ```
 *
 * Each function throws `NotAKey` where it is derived if the Schema is not a
 * key Schema, and a Schema TypeScript can already see is not one (a part
 * that may be null, a bigint, a list of any length) is a type error there.
 */
import { Hash } from 'effect'
import type { Equivalence, Order } from 'effect'
import {
  admitted,
  jsonDecoder,
  jsonEncoder,
  segmentCount as countOf,
  segmentsDecoder,
  segmentsEncoder,
  textDecoder,
  textEncoder,
  type Decoder,
  type Json,
  type KeySchema,
} from './keyCodec.js'
import type { KeyTypeCheck } from './keyTypes.js'
import { equivalence as equivalenceOf, order as orderOf } from './ops/traits.js'

export { admit, NotAKey, reasons, Refusal, type Reason } from './keyAdmission.js'
export { InvalidKey, type Decoder, type Json, type KeySchema } from './keyCodec.js'
export type { KeyTypeCheck, KeyTypeRefusal } from './keyTypes.js'

/** Two keys are the same key exactly where `Eq.is` says they are equal: part by part, `-0` as `0`. */
export const equivalence = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Equivalence.Equivalence<S['Type']> => equivalenceOf(admitted(schema))

/**
 * Which of two keys comes first: text by code point, numbers by value, `false`
 * before `true`, and a tuple or a struct by its first part, then the next, in
 * the order the Schema declares them. Zero exactly where `equivalence` holds.
 */
export const order = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Order.Order<S['Type']> => orderOf(admitted(schema))

/**
 * A number for a hash table that follows equality: equal keys hash equally,
 * as Effect's `Hash.hash` also does on them. Unequal keys may collide, so a
 * table compares on a collision.
 */
export const hash = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): ((key: S['Type']) => number) => {
  const text = textEncoder(admitted(schema))
  return key => Hash.string(text(key))
}

/**
 * A key as JSON: the Schema's JSON encoding (`Schema.toCodecJson`), `-0`
 * written as `0`. Two keys have equal JSON exactly where they are equal.
 * Throws `InvalidKey` for a value the Schema refuses.
 */
export const encodeJson = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): ((key: S['Type']) => Json) => jsonEncoder(admitted(schema))

/** The key whose JSON is `json`, refusing a value the Schema refuses (an extra field included) and `-0`. */
export const decodeJson = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Decoder<S['Type'], unknown> => jsonDecoder(admitted(schema))

/**
 * A key as one text: the canonical JSON of `encodeJson` (`docs/semantics.md`,
 * "Content hashes": object keys sorted by code unit, nothing spaced). The same
 * key gives the same bytes in every process and build. Throws `InvalidKey`
 * for a value the Schema refuses.
 */
export const encode = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): ((key: S['Type']) => string) => textEncoder(admitted(schema))

/**
 * The key whose one text is `text`, and only that text: a text `encode`
 * would not write (spaced, an escape it does not use, `1.0`, `-0`, fields out
 * of order) is refused as `'not-canonical'`, never read as the key another
 * text also names.
 */
export const decode = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Decoder<S['Type'], string> => textDecoder(admitted(schema))

/**
 * A key as text segments, one per scalar part in the order the Schema
 * declares them (`Schema.toCodecStringTree`), for a URL's path: a part is
 * never printed into another, so a `/` inside one moves no boundary. Throws
 * `InvalidKey` for a value the Schema refuses.
 */
export const encodeSegments = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): ((key: S['Type']) => ReadonlyArray<string>) => segmentsEncoder(admitted(schema))

/** The key whose segments are `segments`, and only those: `01` or `1e3` for `1`, or one segment too many, is refused. */
export const decodeSegments = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Decoder<S['Type'], ReadonlyArray<string>> => segmentsDecoder(admitted(schema))

/** How many text segments every key of `schema` has: one per scalar part, which the Schema fixes. */
export const segmentCount = <S extends KeySchema>(schema: S & KeyTypeCheck<S['Type']>): number =>
  countOf(admitted(schema))
