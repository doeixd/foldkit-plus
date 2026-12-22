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
 * - non-enumerable own properties, symbol keys, accessors, sparse or extended
 *   arrays, colliding well-formed record keys, cycles, throwing traps, and all
 *   other class instances (`Map`, `DateTime.Zoned`, custom classes, functions)
 *   are refused by name (`unsupported`).
 *
 * Every reflection call goes through `platform.ts`'s load-captured built-ins
 * so a hostile caller or proxy cannot hijack or trigger getters.
 */
import { effectOption } from './loweredOption.js'
import { isTable } from './loweredTable.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { canonicalizeSet } from './nodeOrder.js'
import {
  append,
  apply,
  arrayProto,
  asText,
  create,
  dateTime,
  descriptorOf,
  hasOwn,
  isArray,
  isFiniteNumber,
  marks,
  matches,
  objectProto,
  ownKeys,
  ownNames,
  protoOf,
  put,
  regExpText,
  same,
  setItems,
  setProto,
} from './platform.js'
import { holdsLoneSurrogate, wellFormed } from './portable.js'

// Re-export the single canonical well-formed text normalization (never duplicate).
export { holdsLoneSurrogate, wellFormed, wellFormed as wellFormedText }

const HELD_LIST_ID: unique symbol = Symbol.for('@doeixd/metakit/HeldList') // global: matches nodeOps.HeldListId across module copies without crossing the kernel boundary

/** What a data property holds; undefined where there is no property, or an accessor, which no reader runs. */
const heldBy = (descriptor: PropertyDescriptor | undefined): unknown =>
  descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined

// Zero-import Effect 4.2 TypeId checks: importing HashSet/DateTime/Duration/BigDecimal from 'effect'
// pulls ~35 KB (including HashMap) into every MetaKit bundle through ops/eval.ts.
const isEffectBrand = (value: object, proto: object | null, typeId: string): boolean => {
  if (proto === null || proto === objectProto || proto === arrayProto) return false
  return descriptorOnChain(value, typeId) !== undefined
}

const isEffectHashSet = (value: object, proto: object | null): value is Iterable<unknown> =>
  isEffectBrand(value, proto, '~effect/HashSet') &&
  typeof heldBy(descriptorOnChain(value, Symbol.iterator)) === 'function'

const dateProto: object = /* @__PURE__ */ (() => Date.prototype)() // at load
const regExpProto: object = /* @__PURE__ */ (() => RegExp.prototype)() // at load

const SAME_TEXT = 'a record with distinct keys that normalize to the same well-formed text'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const unsupported = (at: string, detail: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail })

const accessor = (at: string): Refusal =>
  unsupported(at, 'an accessor property, which no reader runs')

/** Look up a property descriptor along the prototype chain without invoking getters or traps beyond descriptors. */
const descriptorOnChain = (value: object, key: PropertyKey): PropertyDescriptor | undefined => {
  for (let at: object | null = value; at !== null; at = protoOf(at)) {
    const desc = descriptorOf(at, key)
    if (desc !== undefined) return desc
  }
  return undefined
}

/** True iff `value` has any own accessor property (getter/setter). */
const hasOwnAccessor = (value: object): boolean => {
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const desc = descriptorOf(value, keys[at]!)
    if (desc !== undefined && !hasOwn(desc, 'value')) return true
  }
  return false
}

const isHeldListValue = (value: object): boolean => isTable(value) || hasOwn(value, HELD_LIST_ID)

const ctorLabel = (value: object): string => {
  const proto: object | null = protoOf(value)
  if (proto === null) return 'null-prototype object'
  const ctor = heldBy(descriptorOf(proto, 'constructor'))
  const name = typeof ctor === 'function' ? heldBy(descriptorOf(ctor, 'name')) : undefined
  return typeof name === 'string' && name.length > 0 ? name : 'Object'
}

interface LogicalIngressOptions {
  /** Allow `NaN` / `±Infinity` to pass through for operator-level screening (default false). */
  readonly allowNonFinite?: boolean
}

/** A value that is no object, as the domain holds it. */
const scalar = (value: unknown, at: string, options: LogicalIngressOptions): unknown => {
  switch (typeof value) {
    case 'boolean':
      return value
    case 'string':
      return wellFormed(value)
    case 'number':
      if (!isFiniteNumber(value)) {
        return options.allowNonFinite
          ? value
          : new Refusal({ reason: 'non-finite', at, detail: `gave ${asText(value)}` })
      }
      return same(value, -0) ? 0 : value
    default:
      return value === undefined || value === null
        ? null
        : unsupported(at, `a ${typeof value} is outside the logical domain`)
  }
}

/** How a value held inside another is read: the same conversion, under the same ancestors. */
type Read = (value: unknown) => unknown

/** `items` each read: `items` itself where none changed, or the first refusal. */
const membersOf = (items: ReadonlyArray<unknown>, read: Read): ReadonlyArray<unknown> | Refusal => {
  const out: Array<unknown> = []
  let changed = false
  for (let at = 0; at < items.length; at++) {
    const next = read(items[at])
    if (isRefusal(next)) return next
    if (!same(next, items[at])) changed = true
    put(out, at, next)
  }
  return changed ? out : items
}

/** The canonical sorted deduplicated list of a set's `items`, each read. */
const setOf = (items: ReadonlyArray<unknown>, read: Read): unknown => {
  const members = membersOf(items, read)
  return isRefusal(members) ? members : canonicalizeSet(members)
}

/**
 * A plain array or record with each own enumerable data property read:
 * `value` itself where nothing changed. A hole, a symbol, a property an array
 * holds beside its elements, a non-enumerable property, an accessor and two
 * keys of one well-formed text are refused by name.
 */
const plainOf = (value: object, proto: object | null, at: string, read: Read): unknown => {
  const list = isArray(value)
  const length = list ? value.length : 0
  for (let index = 0; index < length; index++) {
    if (!hasOwn(value, index)) {
      return unsupported(at, 'a sparse array is outside the logical domain')
    }
  }
  const what = list ? 'an array' : 'a record'
  const out: object = list ? [] : proto === null ? create(null) : {}
  const keys = ownKeys(value)
  let changed = false
  for (let k = 0; k < keys.length; k++) {
    const key = keys[k]!
    if (list && key === 'length') continue
    if (typeof key === 'symbol') {
      return unsupported(at, `${what} with a symbol-keyed own property`)
    }
    if (list && !(matches(ARRAY_INDEX, key) && +key < length)) {
      return unsupported(at, 'an array with an extra own property')
    }
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined || !descriptor.enumerable) {
      return unsupported(at, `${what} with a non-enumerable own ${list ? 'element' : 'property'}`)
    }
    if (!hasOwn(descriptor, 'value')) return accessor(at)
    const name = wellFormed(key)
    if (hasOwn(out, name)) {
      return unsupported(at, SAME_TEXT)
    }
    const next = read(descriptor.value)
    if (isRefusal(next)) return next
    if (name !== key || !same(next, descriptor.value)) changed = true
    put(out, name, next)
  }
  return changed ? out : value
}

/** A held list with its rows read: itself where none changed, else rebuilt from them, or their plain list where it does not rebuild. */
const heldListOf = (value: object, at: string, read: Read): unknown => {
  const toArray = heldBy(descriptorOnChain(value, 'toArray'))
  if (typeof toArray !== 'function') {
    return unsupported(at, 'a held list with no readable toArray')
  }
  const rows: unknown = apply(toArray, value, [])
  if (!isArray(rows)) return unsupported(at, 'a held list whose toArray did not give a list')
  const next = membersOf(rows, read)
  if (isRefusal(next)) return next
  if (next === rows) return value
  const rebuild = heldBy(descriptorOnChain(value, 'rebuild'))
  const rebuilt: unknown = typeof rebuild === 'function' ? apply(rebuild, value, [next]) : undefined
  return !isRefusal(rebuilt) && rebuilt !== null && typeof rebuilt === 'object' ? rebuilt : next
}

/** An object that is no refusal and no ancestor of itself. */
const objectOf = (value: object, at: string, read: Read): unknown => {
  // Genuine Effect Option -> unwrap to logical value or null.
  // Plain `{ _tag: 'Some', value }` records lack `'~effect/Option'` and stay records.
  const option = effectOption(value)
  if (option !== undefined) {
    if (option.read === 'accessor') {
      return unsupported(at, 'an Option whose tag or value is an accessor, which no reader runs')
    }
    return option.read === 'none' ? null : read(option.held)
  }
  const proto: object | null = protoOf(value)
  // JavaScript Set: exact Set.prototype, no own properties.
  if (proto === setProto) {
    return ownKeys(value).length > 0
      ? unsupported(at, 'a Set with own properties is outside the logical domain')
      : setOf(setItems(value), read)
  }
  if (isEffectHashSet(value, proto)) {
    if (hasOwnAccessor(value)) return accessor(at)
    const items: Array<unknown> = []
    for (const item of value) append(items, item)
    return setOf(items, read)
  }
  if (isHeldListValue(value)) return heldListOf(value, at, read)

  // Allowed atomic Effect / host data types (L2 table in design doc):
  // Date, RegExp, DateTime.Utc (not Zoned), Duration, BigDecimal.
  const host =
    (proto === dateProto && dateTime(value) !== undefined) ||
    (proto === regExpProto && regExpText(value) !== undefined)
  const time = !host && isEffectBrand(value, proto, '~effect/DateTime')
  if (time && heldBy(descriptorOnChain(value, '_tag')) !== 'Utc') {
    return unsupported(at, 'DateTime.Zoned is outside the logical domain; use DateTime.Utc')
  }
  if (
    host ||
    time ||
    isEffectBrand(value, proto, '~effect/Duration') ||
    isEffectBrand(value, proto, '~effect/BigDecimal')
  ) {
    return hasOwnAccessor(value) ? accessor(at) : value
  }
  // Plain arrays (exact Array.prototype) and records (`Object.prototype` or none).
  if (isArray(value) ? proto === arrayProto : proto === objectProto || proto === null) {
    return plainOf(value, proto, at, read)
  }
  return unsupported(at, `a value outside the logical domain (class instance: ${ctorLabel(value)})`)
}

const normalizeInner = (
  value: unknown,
  at: string,
  options: LogicalIngressOptions,
  ancestors: ReturnType<typeof marks>,
): unknown => {
  if (typeof value !== 'object' || value === null) return scalar(value, at, options)
  if (isRefusal(value)) return value
  if (ancestors.has(value)) return unsupported(at, 'a value that holds itself')
  ancestors.add(value)
  try {
    return objectOf(value, at, held => normalizeInner(held, at, options, ancestors))
  } finally {
    ancestors.delete(value)
  }
}

/**
 * Single Schema-free ingress function (Row 296, Decisions 3 & 4): recursively
 * converts `value` to MetaKit's logical domain, or returns a structured
 * `Node.Refusal` naming `at` if `value` lies outside the domain.
 */
export const toLogicalValue = (
  value: unknown,
  at: string,
  options: LogicalIngressOptions = {},
): unknown => {
  if (typeof value !== 'object' || value === null) return scalar(value, at, options)
  try {
    return normalizeInner(value, at, options, marks())
  } catch {
    return unsupported(at, 'a value whose reading throws')
  }
}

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
    if (!targetKey.includes('\uFFFD')) {
      const desc = descriptorOf(record, targetKey)
      if (desc === undefined || !desc.enumerable) return { ok: true, value: null }
      if (!hasOwn(desc, 'value')) {
        return { ok: false, refusal: accessor(at) }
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
        return { ok: false, refusal: accessor(at) }
      }
      if (matched) {
        return {
          ok: false,
          refusal: unsupported(at, SAME_TEXT),
        }
      }
      matched = true
      foundValue = desc.value
    }
    return { ok: true, value: foundValue }
  } catch {
    return { ok: false, refusal: unsupported(at, 'a value whose reading throws') }
  }
}
