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
import { Hash, Result, Schema, SchemaAST } from 'effect'
import type { Equivalence, Order } from 'effect'
import {
  admitted,
  InvalidKey,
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
import {
  type KeySelector,
  sealedKey,
  type Selection,
  type SelectorShape,
  type StructuredKey,
} from './keySelection.js'
import { madeByKeyBy } from './loweredTable.js'
import type { KeyTypeCheck } from './keyTypes.js'
import * as Node from './node.js'
import {
  observeStructured,
  partsOf,
  replayStructured,
  structuredPin,
  termOf,
} from './keyedTerms.js'
import { equivalence as equivalenceOf, order as orderOf } from './ops/traits.js'

export { admit, NotAKey, reasons, Refusal, type Reason } from './keyAdmission.js'
export { InvalidKey, type Decoder, type Json, type KeySchema } from './keyCodec.js'
export type { KeyTypeCheck, KeyTypeRefusal } from './keyTypes.js'
export type { KeySelector, SelectedField } from './keySelection.js'

/** Select a tuple, a struct, or one structured field as an `Arr.keyed` key. */
export const by = <Each, const Chosen extends Selection>(
  select: (each: Each) => Chosen,
): KeySelector<Each, Chosen> => ({
  'Key.by': ast => {
    if (!SchemaAST.isObjects(ast))
      throw new Error('[metakit] Key.by: the row Schema must be a struct')
    const entries = ast.propertySignatures.flatMap(({ name, type }) =>
      typeof name === 'string'
        ? [[name, { field: name, schema: Schema.make<KeySchema>(type) }] as const]
        : [],
    )
    const fields = new Set<unknown>(entries.map(([, field]) => field))
    const part = (value: unknown) => {
      if (!fields.has(value))
        throw new Error('[metakit] Key.by: select fields of the row passed to the selector')
      // cast: only field references of this row are in the set.
      return value as (typeof entries)[number][1]
    }
    const readField = (row: unknown, field: string): unknown =>
      typeof row === 'object' && row !== null && Object.hasOwn(row, field)
        ? Reflect.get(row, field)
        : undefined
    const make = (
      shape: SelectorShape,
      keySchema: KeySchema,
      read: StructuredKey['read'],
    ): StructuredKey => {
      const names =
        'field' in shape
          ? [shape.field]
          : 'tuple' in shape
            ? shape.tuple
            : shape.struct.map(([, field]) => field)
      const seen = new Set<string>()
      for (const field of names) {
        if (seen.has(field)) throw new Error(`[metakit] Key.by: duplicate field "${field}"`)
        seen.add(field)
      }
      const admittedKey = admitted(keySchema)
      const write = textEncoder(admittedKey)
      const readText = textDecoder(admittedKey)
      const id = JSON.stringify(shape)
      const encode = (value: unknown): string | undefined => {
        try {
          return write(value)
        } catch (error) {
          if (!(error instanceof InvalidKey)) throw error
          return undefined
        }
      }
      const structured: StructuredKey = {
        id,
        shape,
        fields: names,
        read,
        rowKey: row => {
          const key = read(row)
          const encoded = encode(key)
          if (encoded !== undefined) return encoded
          const refused = Node.refusedForEquality('keyed', key)
          if (refused !== undefined) return refused
          return Node.illTyped('keyed', 'a key admitted by Key.by', key)
        },
        unchanged: (before, after) =>
          names.every(field => Object.is(readField(before, field), readField(after, field))),
        term: field => termOf(shape, field),
        parts: value => partsOf(shape, value),
        pin: (test, bound, cannotRefuse) => {
          const found = structuredPin(shape, test, bound, cannotRefuse)
          return found === undefined ? undefined : { ...found, field: id }
        },
        observe: (path, node, prior, next, valueOf) =>
          observeStructured(structured, path, node, prior, next, valueOf),
        replay: (list, write) => replayStructured(structured, list, write),
        encode,
        decode: text => {
          if (typeof text !== 'string') return undefined
          const decoded = readText(text)
          return Result.isSuccess(decoded) ? decoded.success : undefined
        },
        // cast: `read` returns this Schema's keys, which `orderForAst` compares part by part.
        order: orderForAst(admittedKey.ast) as (a: unknown, b: unknown) => number,
      }
      madeByKeyBy.add(structured)
      return sealedKey(structured)
    }
    // cast: the selector returns field references, which are inspected here and never evaluated as paths.
    const chosen = select(Object.fromEntries(entries) as Each)
    if (fields.has(chosen)) {
      const { field, schema } = part(chosen)
      if (!SchemaAST.isArrays(schema.ast) && !SchemaAST.isObjects(schema.ast)) {
        throw new Error('[metakit] Key.by: use a direct selector for a scalar key')
      }
      return make({ field }, schema, row => readField(row, field))
    }
    if (Array.isArray(chosen)) {
      const parts = Array.from(chosen, part)
      const tuple = parts.map(({ field }) => field)
      if (tuple.length === 0)
        throw new Error('[metakit] Key.by: the tuple must select at least one field')
      return make({ tuple }, Schema.Tuple(parts.map(({ schema }) => schema)), row =>
        tuple.map(field => readField(row, field)),
      )
    }
    if (chosen === null || typeof chosen !== 'object') part(chosen)
    const parts = Object.entries(chosen).map(([name, path]) => [name, part(path)] as const)
    if (parts.length === 0)
      throw new Error('[metakit] Key.by: the struct must select at least one field')
    const struct = parts.map(([name, { field }]) => [name, field] as const)
    return make(
      { struct },
      Schema.Struct(Object.fromEntries(parts.map(([name, { schema }]) => [name, schema]))),
      row => Object.fromEntries(struct.map(([name, field]) => [name, readField(row, field)])),
    )
  },
})

/** Two keys are the same key exactly where `Eq.is` says they are equal: part by part, `-0` as `0`. */
export const equivalence = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Equivalence.Equivalence<S['Type']> => equivalenceOf(admitted(schema))

const byParts =
  (parts: ReadonlyArray<readonly [PropertyKey, Order.Order<never>]>): Order.Order<never> =>
  (a, b) => {
    for (const [at, compare] of parts) {
      const ordering = compare(
        (a as Readonly<Record<PropertyKey, never>>)[at]!,
        (b as Readonly<Record<PropertyKey, never>>)[at]!,
      )
      if (ordering !== 0) return ordering
    }
    return 0
  }

/** Derive an order for an already-admitted key AST, unwrapping `Suspend` inside unions too (H9). */
const orderForAst = (ast: SchemaAST.AST): Order.Order<never> => {
  if (SchemaAST.isSuspend(ast)) return orderForAst(ast.thunk())
  if (SchemaAST.isObjects(ast)) {
    return byParts(ast.propertySignatures.map(prop => [prop.name, orderForAst(prop.type)] as const))
  }
  if (SchemaAST.isArrays(ast)) {
    return byParts(ast.elements.map((element, i) => [i, orderForAst(element)] as const))
  }
  if (SchemaAST.isUnion(ast) && ast.types.length > 0) {
    // `admitted` guarantees every member of an admitted union shares one acyclic scalar kind.
    return orderForAst(ast.types[0]!)
  }
  // cast: `orderOf` returns an Order matching this scalar leaf AST.
  return orderOf(Schema.make<KeySchema>(ast)) as unknown as Order.Order<never>
}

/**
 * Which of two keys comes first: text by code point, numbers by value, `false`
 * before `true`, and a tuple or a struct by its first part, then the next, in
 * the order the Schema declares them. Zero exactly where `equivalence` holds.
 */
export const order = <S extends KeySchema>(
  schema: S & KeyTypeCheck<S['Type']>,
): Order.Order<S['Type']> =>
  // cast: `orderForAst` builds a comparator matching every part of `admitted(schema)`.
  orderForAst(admitted(schema).ast) as unknown as Order.Order<S['Type']>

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
