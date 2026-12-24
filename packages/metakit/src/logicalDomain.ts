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
import {
  found,
  isEffectDateTime,
  isEffectDecimal,
  isEffectDuration,
  isEffectHashSet,
} from './effectValue.js'
import type { OwnShape } from './plainOption.js'
import { shapeOnce } from './copyWalk.js'
import { effectOption } from './loweredOption.js'
import { claimsList, isPart, PARTIAL_LIST, isTable, LIST_NOT_MADE_HERE } from './loweredTable.js'
import { illTyped, isRefusal, Refusal } from './nodeOps.js'
import { canonicalizeSet, MEMBERS_APART } from './nodeOrder.js'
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
  ownNames,
  protoOf,
  put,
  regExpText,
  same,
  setItems,
  setProto,
} from './platform.js'
import { SAME_TEXT } from './termText.js'
import { holdsLoneSurrogate, wellFormed, scalarKey, type KeyRefusals } from './portable.js'
import { isRelationSlot } from './foldMade.js'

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

/** A scalar is its own map key once normalized. Each operation decides what a null key means. */
export const valueKey = (
  raw: unknown,
  at: string,
  part: keyof typeof expected,
): KeyPart | Refusal => {
  const key = scalarKey(raw, screened)
  if (typeof raw === 'number' && !isFiniteNumber(raw))
    return new Refusal({ reason: 'non-finite', at, detail: `${part} is ${raw}` })
  return key === undefined ? illTyped(at, expected[part], raw) : key
}

/** What a data property holds; undefined where there is no property, or an accessor, which no reader runs. */
const heldBy = (descriptor: PropertyDescriptor | undefined): unknown =>
  descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined

const dateProto: object = /* @__PURE__ */ (() => Date.prototype)() // at load
const regExpProto: object = /* @__PURE__ */ (() => RegExp.prototype)() // at load

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const unsupported = (at: string, detail: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail })

const accessor = (at: string): Refusal =>
  unsupported(at, 'an accessor property, which no reader runs')

/** True iff `value` has any own accessor property (getter/setter). */
const hasOwnAccessor = (value: object, shape: OwnShape): boolean => {
  const keys = shape.ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const desc = shape.descriptor(value, keys[at]!)
    if (desc !== undefined && !hasOwn(desc, 'value')) return true
  }
  return false
}

const ctorLabel = (proto: object | null, shape: OwnShape): string => {
  if (proto === null) return 'null-prototype object'
  const ctor = heldBy(shape.descriptor(proto, 'constructor'))
  const name = typeof ctor === 'function' ? heldBy(shape.descriptor(ctor, 'name')) : undefined
  return typeof name === 'string' && name.length > 0 ? name : 'Object'
}

interface LogicalIngressOptions {
  /** Allow `NaN` / `±Infinity` to pass through for operator-level screening (default false). */
  readonly allowNonFinite?: boolean
  /** The walk that already checked these properties, where conversion follows a path read. */
  readonly shape?: OwnShape | undefined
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
const membersOf = <Items extends ArrayLike<unknown>>(
  items: Items,
  read: Read,
): Items | ReadonlyArray<unknown> | Refusal => {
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
const setOf = (items: ArrayLike<unknown>, at: string, read: Read): unknown => {
  const members = membersOf(items, read)
  if (isRefusal(members)) return members
  let apart = false
  const list = canonicalizeSet(members, () => {
    apart = true
  })
  return apart ? unsupported(at, MEMBERS_APART) : list
}

/**
 * A plain array or record with each own enumerable data property read:
 * `value` itself where nothing changed. A hole, a symbol that is no
 * relation's (and any symbol of an array), a property an array
 * holds beside its elements, a non-enumerable property, an accessor and two
 * keys of one well-formed text are refused by name.
 */
const plainOf = (
  value: object,
  proto: object | null,
  at: string,
  read: Read,
  shape: OwnShape,
): unknown => {
  const list = isArray(value)
  const length = list ? heldBy(shape.descriptor(value, 'length')) : 0
  if (typeof length !== 'number') return unsupported(at, 'an array whose length cannot be read')
  for (let index = 0; index < length; index++) {
    if (shape.descriptor(value, index) === undefined) {
      return unsupported(at, 'a sparse array is outside the logical domain')
    }
  }
  const what = list ? 'an array' : 'a record'
  const out: object = list ? [] : proto === null ? create(null) : {}
  const keys = shape.ownKeys(value)
  let changed = false
  for (let k = 0; k < keys.length; k++) {
    const key = keys[k]!
    if (list && key === 'length') continue
    if (typeof key === 'symbol' && (list || !isRelationSlot(key))) {
      return unsupported(at, `${what} with a symbol-keyed own property`)
    }
    if (list && typeof key === 'string' && !(matches(ARRAY_INDEX, key) && +key < length)) {
      return unsupported(at, 'an array with an extra own property')
    }
    const descriptor = shape.descriptor(value, key)
    if (descriptor === undefined || !descriptor.enumerable) {
      return unsupported(at, `${what} with a non-enumerable own ${list ? 'element' : 'property'}`)
    }
    if (!hasOwn(descriptor, 'value')) return accessor(at)
    const name = typeof key === 'string' ? wellFormed(key) : key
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
const heldListOf = (value: object, at: string, read: Read, shape: OwnShape): unknown => {
  const toArray = heldBy(found(value, 'toArray', shape.descriptor))
  if (typeof toArray !== 'function') {
    return unsupported(at, 'a held list with no readable toArray')
  }
  const rows: unknown = apply(toArray, value, [])
  if (!isArray(rows)) return unsupported(at, 'a held list whose toArray did not give a list')
  const next = membersOf(rows, read)
  if (isRefusal(next)) return next
  if (next === rows) return value
  const rebuild = heldBy(found(value, 'rebuild', shape.descriptor))
  const rebuilt: unknown = typeof rebuild === 'function' ? apply(rebuild, value, [next]) : undefined
  return !isRefusal(rebuilt) && rebuilt !== null && typeof rebuilt === 'object' ? rebuilt : next
}

/** An object that is no refusal and no ancestor of itself. */
const objectOf = (value: object, at: string, read: Read, shape: OwnShape): unknown => {
  // Genuine Effect Option -> unwrap to logical value or null.
  // Plain `{ _tag: 'Some', value }` records lack `'~effect/Option'` and stay records.
  const option = effectOption(value, shape)
  if (option !== undefined) {
    if (option.read === 'accessor') {
      return unsupported(at, 'an Option whose tag or value is an accessor, which no reader runs')
    }
    return option.read === 'none' ? null : read(option.held)
  }
  const proto: object | null = protoOf(value)
  // JavaScript Set: exact Set.prototype, no own properties.
  if (proto === setProto) {
    return shape.ownKeys(value).length > 0
      ? unsupported(at, 'a Set with own properties is outside the logical domain')
      : setOf(setItems(value), at, read)
  }
  if (isEffectHashSet(value, shape.descriptor)) {
    if (hasOwnAccessor(value, shape)) return accessor(at)
    const items: Array<unknown> = []
    for (const item of value) append(items, item)
    return setOf(items, at, read)
  }
  if (isPart(value)) return unsupported(at, PARTIAL_LIST)
  if (isTable(value)) return heldListOf(value, at, read, shape)
  if (claimsList(value, shape.descriptor)) return unsupported(at, LIST_NOT_MADE_HERE)

  // Allowed atomic Effect / host data types (L2 table in design doc):
  // Date, RegExp, DateTime.Utc (not Zoned), Duration, BigDecimal.
  const host =
    (proto === dateProto && dateTime(value) !== undefined) ||
    (proto === regExpProto && regExpText(value) !== undefined)
  const time = !host && isEffectDateTime(value)
  if (time && heldBy(found(value, '_tag', shape.descriptor)) !== 'Utc') {
    return unsupported(at, 'DateTime.Zoned is outside the logical domain; use DateTime.Utc')
  }
  if (host || time || isEffectDuration(value) || isEffectDecimal(value)) {
    return hasOwnAccessor(value, shape) ? accessor(at) : value
  }
  // Plain arrays (exact Array.prototype) and records (`Object.prototype` or none).
  if (isArray(value) ? proto === arrayProto : proto === objectProto || proto === null) {
    return plainOf(value, proto, at, read, shape)
  }
  return unsupported(
    at,
    `a value outside the logical domain (class instance: ${ctorLabel(proto, shape)})`,
  )
}

const normalizeInner = (
  value: unknown,
  at: string,
  options: LogicalIngressOptions,
  ancestors: ReturnType<typeof marks>,
  shape: OwnShape,
): unknown => {
  if (typeof value !== 'object' || value === null) return scalar(value, at, options)
  if (isRefusal(value)) return value
  if (ancestors.has(value)) return unsupported(at, 'a value that holds itself')
  ancestors.add(value)
  try {
    return objectOf(value, at, held => normalizeInner(held, at, options, ancestors, shape), shape)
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
    return normalizeInner(value, at, options, marks(), options.shape ?? shapeOnce())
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
