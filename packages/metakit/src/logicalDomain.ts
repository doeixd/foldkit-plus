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
import { Absent } from './absent.js'
import { effectOption } from './loweredOption.js'
import { isTable } from './loweredTable.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { canonicalizeSet } from './nodeOrder.js'
import {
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
  objectProto,
  ownKeys,
  ownNames,
  protoOf,
  put,
  regExpText,
  same,
  seen,
  setItems,
  setProto,
} from './platform.js'
import { holdsLoneSurrogate, wellFormed } from './portable.js'

// Re-export the single canonical well-formed text normalization (never duplicate).
export { holdsLoneSurrogate, wellFormed, wellFormed as wellFormedText }

const HELD_LIST_ID: unique symbol = Symbol.for('@doeixd/metakit/HeldList') // global: matches nodeOps.HeldListId across module copies without crossing the kernel boundary

// Zero-import Effect 4.2 TypeId checks: importing HashSet/DateTime/Duration/BigDecimal from 'effect'
// pulls ~35 KB (including HashMap) into every MetaKit bundle through ops/eval.ts.
const isEffectBrand = (value: object, proto: object | null, typeId: string): boolean => {
  if (proto === null || proto === objectProto || proto === arrayProto) return false
  return descriptorOnChain(value, typeId) !== undefined
}

const isEffectHashSet = (value: object, proto: object | null): value is Iterable<unknown> => {
  if (!isEffectBrand(value, proto, '~effect/HashSet')) return false
  const iter = descriptorOnChain(value, Symbol.iterator)
  return iter !== undefined && hasOwn(iter, 'value') && typeof iter.value === 'function'
}

const isEffectDateTime = (value: object, proto: object | null): boolean =>
  isEffectBrand(value, proto, '~effect/DateTime')

const isEffectDateTimeUtc = (value: object): boolean => {
  const desc = descriptorOnChain(value, '_tag')
  return desc !== undefined && hasOwn(desc, 'value') && desc.value === 'Utc'
}

const isEffectDurationOrBigDecimal = (value: object, proto: object | null): boolean =>
  isEffectBrand(value, proto, '~effect/Duration') ||
  isEffectBrand(value, proto, '~effect/BigDecimal')

const dateProto: object = Date.prototype // at load
const regExpProto: object = RegExp.prototype // at load

/** Whether `key` is a canonical dense array index strictly less than `length`. */
export const isCanonicalArrayIndex = (key: string, length: number): boolean => {
  if (key.length === 0 || (key[0] === '0' && key.length > 1)) return false
  for (let at = 0; at < key.length; at++) {
    const ch = key[at]!
    if (ch < '0' || ch > '9') return false
  }
  const index = Number(key)
  return index >= 0 && index < length
}

const unsupported = (at: string, detail: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail })

const nonFinite = (at: string, value: number): Refusal =>
  new Refusal({ reason: 'non-finite', at, detail: `gave ${asText(value)}` })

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
  const ctorDesc = descriptorOf(proto, 'constructor')
  if (ctorDesc !== undefined && hasOwn(ctorDesc, 'value') && typeof ctorDesc.value === 'function') {
    const nameDesc = descriptorOf(ctorDesc.value, 'name')
    if (
      nameDesc !== undefined &&
      hasOwn(nameDesc, 'value') &&
      typeof nameDesc.value === 'string' &&
      nameDesc.value.length > 0
    ) {
      return nameDesc.value
    }
  }
  return 'Object'
}

interface LogicalIngressOptions {
  /** Allow the `Transition.opaque` `Absent` deletion sentinel at top level (default false). */
  readonly allowAbsent?: boolean
  /** Allow `NaN` / `±Infinity` to pass through for operator-level screening (default false). */
  readonly allowNonFinite?: boolean
}

const normalizeInner = (
  value: unknown,
  at: string,
  options: LogicalIngressOptions,
  ancestors: ReturnType<typeof marks>,
  topLevel: boolean,
): unknown => {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return wellFormed(value)
  if (typeof value === 'number') {
    if (!isFiniteNumber(value)) {
      return options.allowNonFinite ? value : nonFinite(at, value)
    }
    return same(value, -0) ? 0 : value
  }
  if (typeof value === 'symbol') {
    if (topLevel && options.allowAbsent && value === Absent) return value
    return unsupported(at, 'a symbol is outside the logical domain')
  }
  if (typeof value !== 'object') {
    return unsupported(at, `a ${typeof value} is outside the logical domain`)
  }
  if (isRefusal(value)) return value
  if (ancestors.has(value)) return unsupported(at, 'a value that holds itself')

  // Genuine Effect Option -> unwrap to logical value or null.
  // Plain `{ _tag: 'Some', value }` records lack `'~effect/Option'` and stay records.
  const option = effectOption(value)
  if (option !== undefined) {
    if (option.read === 'accessor') {
      return unsupported(at, 'an Option whose tag or value is an accessor, which no reader runs')
    }
    if (option.read === 'none') return null
    ancestors.add(value)
    try {
      return normalizeInner(option.held, at, options, ancestors, false)
    } finally {
      ancestors.delete(value)
    }
  }

  // JavaScript Set (exact Set.prototype, no own properties) -> canonical sorted deduplicated list.
  const proto: object | null = protoOf(value)
  if (proto === setProto) {
    if (ownKeys(value).length > 0) {
      return unsupported(at, 'a Set with own properties is outside the logical domain')
    }
    ancestors.add(value)
    try {
      const rawItems = setItems(value)
      const converted: Array<unknown> = []
      for (let i = 0; i < rawItems.length; i++) {
        const next = normalizeInner(rawItems[i], at, options, ancestors, false)
        if (isRefusal(next)) return next
        put(converted, i, next)
      }
      return canonicalizeSet(converted)
    } finally {
      ancestors.delete(value)
    }
  }

  // Effect HashSet -> canonical sorted deduplicated list of logical members.
  if (isEffectHashSet(value, proto)) {
    if (hasOwnAccessor(value)) {
      return unsupported(at, 'an accessor property, which no reader runs')
    }
    ancestors.add(value)
    try {
      const converted: Array<unknown> = []
      let idx = 0
      for (const item of value) {
        const next = normalizeInner(item, at, options, ancestors, false)
        if (isRefusal(next)) return next
        put(converted, idx++, next)
      }
      return canonicalizeSet(converted)
    } finally {
      ancestors.delete(value)
    }
  }

  // HeldList / Keyed -> preserve index when rows are logical, or rebuild/convert rows.
  if (isHeldListValue(value)) {
    ancestors.add(value)
    try {
      const toArrayDesc = descriptorOnChain(value, 'toArray')
      if (
        toArrayDesc === undefined ||
        !hasOwn(toArrayDesc, 'value') ||
        typeof toArrayDesc.value !== 'function'
      ) {
        return unsupported(at, 'a held list with no readable toArray')
      }
      const rows: unknown = apply(toArrayDesc.value, value, [])
      if (!isArray(rows)) return unsupported(at, 'a held list whose toArray did not give a list')
      const converted: Array<unknown> = []
      let changed = false
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        const next = normalizeInner(row, at, options, ancestors, false)
        if (isRefusal(next)) return next
        if (!same(next, row)) changed = true
        put(converted, i, next)
      }
      if (!changed) return value
      const rebuildDesc = descriptorOnChain(value, 'rebuild')
      if (
        rebuildDesc !== undefined &&
        hasOwn(rebuildDesc, 'value') &&
        typeof rebuildDesc.value === 'function'
      ) {
        const rebuilt: unknown = apply(rebuildDesc.value, value, [converted])
        if (!isRefusal(rebuilt) && rebuilt !== null && typeof rebuilt === 'object') return rebuilt
      }
      return converted
    } finally {
      ancestors.delete(value)
    }
  }

  // Allowed atomic Effect / host data types (L2 table in design doc):
  // Date, RegExp, DateTime.Utc (not Zoned), Duration, BigDecimal.
  if (proto === dateProto && dateTime(value) !== undefined) {
    if (hasOwnAccessor(value)) return unsupported(at, 'an accessor property, which no reader runs')
    return value
  }
  if (proto === regExpProto && regExpText(value) !== undefined) {
    if (hasOwnAccessor(value)) return unsupported(at, 'an accessor property, which no reader runs')
    return value
  }
  if (isEffectDateTime(value, proto)) {
    if (!isEffectDateTimeUtc(value)) {
      return unsupported(at, 'DateTime.Zoned is outside the logical domain; use DateTime.Utc')
    }
    if (hasOwnAccessor(value)) return unsupported(at, 'an accessor property, which no reader runs')
    return value
  }
  if (isEffectDurationOrBigDecimal(value, proto)) {
    if (hasOwnAccessor(value)) return unsupported(at, 'an accessor property, which no reader runs')
    return value
  }

  // Dense plain arrays (exact Array.prototype, no holes, no symbols/extra props/accessors/non-enumerable elements).
  if (isArray(value)) {
    if (protoOf(value) !== arrayProto) {
      return unsupported(
        at,
        `a value outside the logical domain (class instance: ${ctorLabel(value)})`,
      )
    }
    const len = value.length
    for (let i = 0; i < len; i++) {
      if (!hasOwn(value, i)) return unsupported(at, 'a sparse array is outside the logical domain')
    }
    ancestors.add(value)
    try {
      const keys = ownKeys(value)
      const out: Array<unknown> = []
      let changed = false
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k]!
        if (key === 'length') continue
        if (typeof key === 'symbol') {
          return unsupported(at, 'an array with a symbol-keyed own property')
        }
        if (!isCanonicalArrayIndex(key, len)) {
          return unsupported(at, 'an array with an extra own property')
        }
        const desc = descriptorOf(value, key)
        if (desc === undefined || !desc.enumerable) {
          return unsupported(at, 'an array with a non-enumerable own element')
        }
        if (!hasOwn(desc, 'value')) {
          return unsupported(at, 'an accessor property, which no reader runs')
        }
        const next = normalizeInner(desc.value, at, options, ancestors, false)
        if (isRefusal(next)) return next
        if (!same(next, desc.value)) changed = true
        put(out, Number(key), next)
      }
      return changed ? out : value
    } finally {
      ancestors.delete(value)
    }
  }

  // Plain records (`Object.prototype` or `null` prototype): own enumerable string-keyed data properties only.
  if (proto === objectProto || proto === null) {
    ancestors.add(value)
    try {
      const keys = ownKeys(value)
      const normalizedKeys = seen()
      const entries: Array<readonly [string, unknown]> = []
      let changed = false
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k]!
        if (typeof key === 'symbol') {
          return unsupported(at, 'a record with a symbol-keyed own property')
        }
        const desc = descriptorOf(value, key)
        if (desc === undefined || !desc.enumerable) {
          return unsupported(at, 'a record with a non-enumerable own property')
        }
        if (!hasOwn(desc, 'value')) {
          return unsupported(at, 'an accessor property, which no reader runs')
        }
        const cleanKey = wellFormed(key)
        if (normalizedKeys.has(cleanKey)) {
          return unsupported(
            at,
            'a record with distinct keys that normalize to the same well-formed text',
          )
        }
        normalizedKeys.add(cleanKey)
        const next = normalizeInner(desc.value, at, options, ancestors, false)
        if (isRefusal(next)) return next
        if (cleanKey !== key || !same(next, desc.value)) changed = true
        put(entries, entries.length, [cleanKey, next])
      }
      if (!changed) return value
      const out: object = proto === null ? create(null) : {}
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!
        put(out, entry[0], entry[1])
      }
      return out
    } finally {
      ancestors.delete(value)
    }
  }

  return unsupported(at, `a value outside the logical domain (class instance: ${ctorLabel(value)})`)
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
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return wellFormed(value)
  if (typeof value === 'number') {
    if (!isFiniteNumber(value)) {
      return options.allowNonFinite ? value : nonFinite(at, value)
    }
    return same(value, -0) ? 0 : value
  }
  if (typeof value === 'symbol') {
    if (options.allowAbsent && value === Absent) return value
    return unsupported(at, 'a symbol is outside the logical domain')
  }
  if (typeof value !== 'object') {
    return unsupported(at, `a ${typeof value} is outside the logical domain`)
  }
  try {
    return normalizeInner(value, at, options, marks(), true)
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
        return { ok: false, refusal: unsupported(at, 'an accessor property, which no reader runs') }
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
        return { ok: false, refusal: unsupported(at, 'an accessor property, which no reader runs') }
      }
      if (matched) {
        return {
          ok: false,
          refusal: unsupported(
            at,
            'a record with distinct keys that normalize to the same well-formed text',
          ),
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
