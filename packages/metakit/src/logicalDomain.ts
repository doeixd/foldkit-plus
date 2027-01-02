/**
 * MetaKit's logical value domain and Schema-free ingress boundary (Row 296,
 * Decisions 3 & 4).
 *
 * Every value entering a term without a Schema (a Schema-free `Path`, an
 * `Opaque` result, or a foreign operation with no declared `ForeignOp.result`
 * Schema) passes through `toLogicalValue`:
 * - `undefined` -> `null`, `-0` -> `0`;
 * - strings and plain-record keys become well-formed text (`wellFormed`,
 *   imported from `portable.ts` with no second copy);
 * - genuine Effect `Option`s unwrap to their logical value or `null`, while
 *   plain `{ _tag: 'Some', value }` records stay plain records;
 * - `Set` and `HashSet` become their canonical sorted deduplicated list of
 *   logical members;
 * - `Keyed` / `HeldList` values are preserved (normalizing rows if needed);
 * - allowed atomic Effect data types (`Date`, `RegExp`, `DateTime.Utc`,
 *   `Duration`, `BigDecimal`) are preserved;
 * - a record's related rows (`foldMade.ts`) stay under their relation's
 *   symbol, read as any other value it holds;
 * - non-enumerable own properties, other symbol keys, accessors, sparse or extended
 *   arrays, colliding well-formed record keys, cycles, throwing traps, and all
 *   other class instances (`Map`, `DateTime.Zoned`, custom classes, functions)
 *   are refused by name (`unsupported`).
 *
 * Every reflection call goes through `platform.ts`'s load-captured built-ins
 * so a hostile caller or proxy cannot hijack or trigger getters.
 */
import { orderFields } from './nodeOrder.js'
import { type LogicalIngressOptions, logicalReader } from './logicalWalk.js'
import { isTable, unorderedList, UNORDERED_MEMBER } from './loweredTable.js'
import { illTyped, isRefusal, Refusal } from './nodeOps.js'
import { descriptorOf, hasOwn, isFiniteNumber, ownNames } from './platform.js'
import { SAME_TEXT } from './termText.js'
import {
  holdsLoneSurrogate,
  type KeyRefusals,
  mayStandForAnother,
  scalarKey,
  wellFormed,
} from './portable.js'

// Re-export the single canonical well-formed text normalization (never duplicate).
export { holdsLoneSurrogate, wellFormed, wellFormed as wellFormedText }

export type KeyPart = ReturnType<typeof scalarKey<never>>

// These operators screen the operand for equality first. Only the caller knows
// the operation and position to name if the result is not a scalar.
const screened: KeyRefusals<undefined> = {
  text: wellFormed,
  nan: () => undefined,
  notScalar: () => undefined,
}

const expected = {
  'group key': 'a scalar group key',
  'join key': 'a scalar join key',
  'distinct value': 'a scalar, or a record or tuple of scalars',
  'a value': 'a string, number, or boolean',
}

/** What a literal gives a term: itself, or of a keyed list, held as its place stores it, the rows as they are read. */
export const literalGives = (held: unknown): unknown =>
  isTable(held) ? toLogicalValue(held, 'lit', { allowNonFinite: true }) : held

/** Only a use that needs an order asks this of a list. */
export const orderRefusal = (at: string, list: unknown): Refusal | undefined =>
  unorderedList(list)
    ? new Refusal({ reason: 'unsupported', at, detail: UNORDERED_MEMBER })
    : undefined

/** A scalar is its own map key once normalized. Each operation decides what a null key means. */
export const valueKey = (
  raw: unknown,
  at: string,
  part: keyof typeof expected,
): KeyPart | Refusal => {
  const unordered = orderRefusal(at, raw)
  if (unordered) return unordered
  const key = scalarKey(raw, screened)
  if (typeof raw === 'number' && !isFiniteNumber(raw))
    return new Refusal({ reason: 'non-finite', at, detail: `${part} is ${raw}` })
  return key === undefined ? illTyped(at, expected[part], raw) : key
}

// Held whole: a bundler keeps a call whose result is taken apart, on every page.
const reader = /* @__PURE__ */ logicalReader(
  isRefusal,
  (reason, at, detail) => new Refusal({ reason, at, detail }),
  orderFields,
)

/** `value` in the logical domain, or the refusal of what it holds outside it (`logicalWalk.ts`). */
export const toLogicalValue = (
  value: unknown,
  at: string,
  options?: LogicalIngressOptions,
): unknown => reader.toLogicalValue(value, at, options)

/**
 * Read a single own enumerable data property from a plain record using
 * well-formed key identity (Row 296 H3):
 * - ignores inherited and non-enumerable own properties (returning `null`);
 * - refuses an own enumerable accessor without running it (`unsupported`);
 * - matches `fieldName` after `wellFormed` normalization, refusing as
 *   `unsupported` if multiple own enumerable keys collapse to `wellFormed(fieldName)`.
 */
export const readOwnEnumerableField = (
  record: Readonly<Record<string, unknown>>,
  fieldName: string,
  at: string,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly refusal: Refusal } => {
  try {
    const targetKey = wellFormed(fieldName)
    // Fast path: when the normalized key contains no U+FFFD, no lone-surrogate key can normalize to it.
    if (!mayStandForAnother(targetKey)) {
      const desc = descriptorOf(record, targetKey)
      if (desc === undefined || !desc.enumerable) return { ok: true, value: null }
      if (!hasOwn(desc, 'value')) {
        return { ok: false, refusal: reader.accessor(at) }
      }
      return { ok: true, value: desc.value }
    }
    const keys = ownNames(record)
    let matched = false
    let foundValue: unknown = null
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      if (wellFormed(key) !== targetKey) continue
      const desc = descriptorOf(record, key)
      if (desc === undefined || !desc.enumerable) continue
      if (!hasOwn(desc, 'value')) {
        return { ok: false, refusal: reader.accessor(at) }
      }
      if (matched) {
        return {
          ok: false,
          refusal: reader.unsupported(at, SAME_TEXT),
        }
      }
      matched = true
      foundValue = desc.value
    }
    return { ok: true, value: foundValue }
  } catch {
    return { ok: false, refusal: reader.unsupported(at, 'a value whose reading throws') }
  }
}
