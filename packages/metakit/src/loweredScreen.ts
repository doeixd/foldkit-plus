/**
 * What a lowered step's runtime refuses before it compares or reads a value:
 * text holding a NUL, a NaN, an Option held as an accessor, and a key no row
 * may hold, with the reads of an Option's payload and a `Match`'s subject that
 * apply those screens. It imports `loweredBase`, `loweredOption`, `platform.ts`
 * and `portable.ts`.
 */
import {
  equalMethod,
  ill,
  isPlain,
  isRefusal,
  isSetObject,
  Refusal,
  tableRows,
  toOption,
  unordered,
  unportable,
} from './loweredBase.js'
import { distinctKeys, duplicateKey, type KeyRefusals, scalarKey } from './keyRow.js'
import type { EffectOptions } from './loweredCopy.js'
import { effectOption, optionOf } from './loweredOption.js'
import type { OptionRead } from './plainOption.js'
import {
  create,
  dateTime,
  hasOwn,
  isArray,
  isFiniteNumber,
  marks,
  type Marks,
  ownNames,
  protoOf,
  put,
  regExpText,
  same as objectIs,
  setItems,
} from './platform.js'
import { hasNul, wellFormed } from './portable.js'
import type { RefusalReason } from './refusalReasons.js'

/** The refusal of an Option whose tag or held value is an accessor, which no reader runs. */
const accessorRefusal = (at: string): Refusal =>
  new Refusal(
    'unsupported',
    at,
    'an Option whose tag or value is an accessor, which no reader runs',
  )

/** What `option` holds as a read gives it: null for a `None`; refused where reading it would run an accessor. */
export const heldOf = (at: string, option: OptionRead): unknown => {
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      throw accessorRefusal(at)
  }
}

/**
 * What a numeric screen reads of an operand: what an Effect `Some` holds, as
 * evaluation's path read unwraps one, so both refuse `Some(NaN)` for the
 * same reason; the operand itself otherwise.
 */
export const screened = (at: string, value: unknown): unknown => {
  const option = typeof value === 'object' && value !== null ? effectOption(value) : undefined
  return option === undefined ? value : heldOf(at, option)
}

/** The refusal a text operator gives `value`: text holding a NUL, at any depth of arrays, sets, keyed tables, plain records and Effect Options. */
export const nulRefusal = (
  at: string,
  value: unknown,
  seen: Marks = marks(),
): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined
  seen.add(value)
  const option = effectOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return nulRefusal(at, option.held, seen)
      case 'accessor':
        return accessorRefusal(at)
    }
  }
  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = nulRefusal(at, items[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const refused = nulRefusal(at, value[index], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value)) return undefined
  const keys = ownNames(value)
  for (let each = 0; each < keys.length; each++) {
    const refused = nulRefusal(at, (value as Record<string, unknown>)[keys[each]!], seen)
    if (refused !== undefined) return refused
  }
  return undefined
}

/**
 * The refusal equality gives `value`: text holding a NUL or NaN, at any
 * depth, and a value that holds itself, which no equality walks to its end
 * (`nodeText.refusedForEquality`). `seen` the parts already screened, `open`
 * the parts `value` lies inside.
 */
export const equalityRefusal = (
  at: string,
  value: unknown,
  seen: Marks = marks(),
  open: Marks = marks(),
  finite = false,
): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') {
    if (finite && !isFiniteNumber(value))
      return new Refusal('non-finite', at, `${value} in a set or list`)
    return objectIs(value, NaN) ? unordered(at) : undefined
  }
  if (value === null || typeof value !== 'object') return undefined
  if (open.has(value)) return new Refusal('unsupported', at, 'a value that holds itself')
  if (seen.has(value)) return undefined
  open.add(value)
  try {
    return refusedParts(at, value, seen, open, finite)
  } finally {
    open.delete(value)
  }
}

/** Screen a key, set, or list operand for NUL text, non-finite numbers, cycles, and non-comparable objects. */
export const setRefusal = (at: string, value: unknown): Refusal | undefined =>
  equalityRefusal(at, value, marks(), marks(), true)

const refusedParts = (
  at: string,
  value: object,
  seen: Marks,
  open: Marks,
  finite: boolean,
): Refusal | undefined => {
  seen.add(value)
  const option = effectOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return equalityRefusal(at, option.held, seen, open, finite)
      case 'accessor':
        return accessorRefusal(at)
    }
  }
  const items = isSetObject(value) ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    for (let index = 0; index < items.length; index++) {
      const refused = equalityRefusal(at, items[index], seen, open, finite)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const refused = equalityRefusal(at, value[index], seen, open, finite)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value))
    return dateTime(value) !== undefined ||
      regExpText(value) !== undefined ||
      equalMethod(value) !== undefined
      ? undefined
      : new Refusal('unsupported', at, OUTSIDE_EQUALITY)
  const keys = ownNames(value)
  for (let each = 0; each < keys.length; each++) {
    const refused = equalityRefusal(
      at,
      (value as Record<string, unknown>)[keys[each]!],
      seen,
      open,
      finite,
    )
    if (refused !== undefined) return refused
  }
  return undefined
}

/** What both kernels say of a value equality has no meaning for (`nodeText.OUTSIDE_EQUALITY`). */
const OUTSIDE_EQUALITY =
  'a value of no kind equality compares (a Map, a typed array, a class instance)'

/** How the lowered runtime refuses a scalar key no row may hold (`keyRow.scalarKey`). */
const keyRefusals: KeyRefusals<Refusal> = {
  text: text => (hasNul(text) ? unportable('keyed') : wellFormed(text)),
  nan: () => unordered('keyed'),
  notScalar: value => ill('keyed', 'a scalar key', value),
}

/** What a key field holds as evaluation reads it (`nodeOps.readable`): an Effect `Option`'s value, null for a `None`. */
const keyRead = (raw: unknown): unknown => {
  const option = typeof raw === 'object' && raw !== null ? effectOption(raw) : undefined
  if (option === undefined) return raw
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      return accessorRefusal('keyed')
  }
}

/** A key as a keyed list compares it (`keyRow.scalarKey`), or the refusal of one no row may hold; null for null. */
export const keyFrom = (raw: unknown): unknown => {
  const value = keyRead(raw)
  return isRefusal(value) ? value : scalarKey(value, keyRefusals)
}

/** The lowered refusal whose parts evaluation's kernel gives (`keyRow`). */
export const refusalFrom = (parts: {
  readonly reason: RefusalReason
  readonly at: string
  readonly detail: string
}): Refusal => new Refusal(parts.reason, parts.at, parts.detail)

/** The refusal of two rows that would hold `key` on `field` (`keyRow.duplicateKey`). */
export const duplicate = (field: string, key: unknown): Refusal =>
  refusalFrom(duplicateKey(field, key))

/** The key of each of `rows` by `keyOf`, as a keyed table holds them (`keyRow.distinctKeys`); throws the refusal of a key two rows read. */
export const keysOf = (
  field: string,
  rows: ReadonlyArray<unknown>,
  keyOf: (row: unknown) => unknown,
): ReadonlyArray<unknown> => {
  const keys = distinctKeys(field, rows, keyOf, isRefusal)
  if (isRefusal(keys)) throw keys
  if (!isArray(keys)) throw refusalFrom(keys)
  return keys
}

/** The key `row` holds at its own `field`, as a keyed table keys it, or the refusal of one no row may hold. */
export const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    row !== null && typeof row === 'object' && hasOwn(row, field)
      ? (row as Record<string, unknown>)[field]
      : undefined,
  )

export const screenEquality = (at: string, values: ReadonlyArray<unknown>): void => {
  for (let index = 0; index < values.length; index++) {
    const refused = equalityRefusal(at, values[index])
    if (refused !== undefined) throw refused
  }
}

/** One read at a place whose Schema declares an Option (or, with `storage`, no Schema at all): what the Option holds, null for a `None`; any other value as it is. */
export const unwrapOption = (value: unknown, storage?: boolean): unknown => {
  if (storage === true) {
    const option = typeof value === 'object' && value !== null ? effectOption(value) : undefined
    return option === undefined ? value : heldOf('path', option)
  }
  const option = optionOf(value)
  return option === undefined ? value : heldOf('path', option)
}

/** One read at a place whose Schema declares no Option but admits a value one could be: the value as it is, refused where it is an Effect `Option`, which the Schema contradicts (`heldRead.heldAt`'s `'value'`). */
export const declared = (value: unknown): unknown => {
  if (typeof value === 'object' && value !== null && effectOption(value) !== undefined)
    throw new Refusal('unsupported', 'path', 'an Effect Option where its Schema declares none')
  return value
}

/** What a write of `value` stores where `held` is: `held` itself where it is an Option already holding `value`, `value` as an Option where `held` is one, and `value` otherwise. */
export const optionSet = (held: unknown, value: unknown): unknown => {
  const option = optionOf(held)
  if (option === undefined) return value
  return objectIs(heldOf('path', option), value) ? held : toOption(value)
}

/** Host-mode `optionSet` that preserves Effect `Option` prototypes when `held` is an Effect `Option`. */
export const hostOptionSet =
  (effect: EffectOptions) =>
  (held: unknown, value: unknown): unknown => {
    const option = optionOf(held)
    if (option === undefined) return value
    if (objectIs(heldOf('path', option), value)) return held
    if (
      typeof held === 'object' &&
      held !== null &&
      (protoOf(held) === effect.someProto || protoOf(held) === effect.noneProto)
    ) {
      if (value === null || value === undefined) return create(effect.noneProto)
      const out: object = create(effect.someProto)
      put(out, 'value', value)
      return out
    }
    return toOption(value)
  }

/** A `Match`'s subject as its cases name values: text made well formed; refused where it holds a NUL. */
export const subject = (target: unknown): unknown => {
  const refused = nulRefusal('match', target)
  if (refused !== undefined) throw refused
  return typeof target === 'string' ? wellFormed(target) : target
}
