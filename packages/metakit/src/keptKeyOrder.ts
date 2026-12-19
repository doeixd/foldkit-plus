/**
 * The order of a kept stage's row keys: read once from the source list's
 * Schema, the key's one declaration, and carried through each operator to the
 * one after it. A sort orders the rows its clauses tie by it, so no kept value
 * orders a `Key.by` key by its encoded text, whose order is not its parts'.
 */
import { Match } from 'effect'
import { distinctKeyOrder } from './keptDistinct.js'
import type { CollectionOpTop } from './keptMake.js'
import type { KeptSource } from './keptMakePipeline.js'
import { compareCanonicalKey } from './keptMap.js'
import type { StructuredKey } from './keySelection.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'

/** How a stage's keys are ordered: each key as the order reads it (once, when its row enters), and two such keys compared. */
export interface KeyOrder {
  readonly of: (key: unknown) => unknown
  readonly compare: (a: unknown, b: unknown) => number
}

/** Scalar keys as they are: null, booleans, numbers by value, text by code point. */
export const canonicalKeyOrder: KeyOrder = { of: key => key, compare: compareCanonicalKey }

// state: one order per declaration, so two states of one pipeline hold the same order.
const structuredOrders = new WeakMap<StructuredKey, KeyOrder>()

const structuredKeyOrder = (structured: StructuredKey): KeyOrder => {
  const known = structuredOrders.get(structured)
  if (known !== undefined) return known
  const order: KeyOrder = {
    of: key => {
      const decoded = structured.decode(key)
      if (decoded === undefined) {
        throw new Error(
          `[metakit] Kept: the key ${JSON.stringify(key)} is not one the source list's Key.by declaration writes`,
        )
      }
      return decoded
    },
    compare: structured.order,
  }
  structuredOrders.set(structured, order)
  return order
}

/**
 * The order of a source list's keys: `Key.order`, part by part, for a list
 * keyed by `Key.by` (whose rows arrive keyed by their encoded text); scalar
 * order for a list keyed by one field, or a plain array of rows keyed as the
 * host hands them in.
 */
export const sourceKeyOrder = (source: KeptSource): KeyOrder => {
  // cast: `Arr.keyed` annotates its declaration with the key it declares; `arrKeyed`'s
  // reader of it is not imported, since it would carry the whole keyed-list module into `/kept`.
  const structured = (
    source.ast.annotations as
      | { readonly [KEYED_ANNOTATION_KEY]?: { readonly structured?: StructuredKey } }
      | undefined
  )?.[KEYED_ANNOTATION_KEY]?.structured
  return structured === undefined ? canonicalKeyOrder : structuredKeyOrder(structured)
}

/** The order of an operator's output keys, given its input's. */
export const outputKeyOrder = (op: CollectionOpTop, input: KeyOrder): KeyOrder =>
  Match.valueTags(op, {
    Filter: () => input,
    Map: () => input,
    Sort: () => input,
    Group: () => canonicalKeyOrder,
    Distinct: () => distinctKeyOrder,
    Fallback: () => canonicalKeyOrder,
  })
