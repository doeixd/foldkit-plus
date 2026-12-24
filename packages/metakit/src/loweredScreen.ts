/**
 * What a lowered step's runtime refuses before it compares or reads a value:
 * text holding a NUL, a NaN and an Option held as an accessor, with the reads of an Option's payload and a `Match`'s subject that
 * apply those screens. A row's key is `loweredKey.ts`'s.
 */
import { equalMethod } from './effectValue.js'
import {
  isPlain,
  isSetObject,
  type SetsRead,
  tableRows,
  toOption,
  UNDECLARED_SET,
} from './loweredBase.js'
import {
  accessorRefusal,
  listNotMadeHere,
  Refusal,
  unordered,
  unportable,
} from './loweredRefusal.js'
import { claimsList, isPart, PARTIAL_LIST } from './loweredTable.js'
import type { EffectOptions } from './loweredCopy.js'
import { effectOption, optionOf } from './loweredOption.js'
import type { OptionRead } from './plainOption.js'
import {
  create,
  dateTime,
  isArray,
  isFiniteNumber,
  marks,
  type Marks,
  ownNames,
  ownSymbols,
  put,
  regExpText,
  same as objectIs,
  setItems,
} from './platform.js'
import { hasNul, wellFormed } from './portable.js'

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

/** Where an equality's screen stands. */
interface Within {
  /** The parts already screened. */
  readonly seen: Marks
  /** The parts the value lies inside. */
  readonly open: Marks
  /** Whether an infinity is refused too. */
  readonly finite: boolean
  /**
   * There where one of the parts it lies inside is a set, which holds only values that have an
   * order: `held` once a member holds data under a symbol, such as related rows.
   */
  readonly member: { held: boolean } | undefined
  readonly sets: SetsRead | undefined
}

/**
 * The refusal equality gives `value`: text holding a NUL or NaN, at any
 * depth, and a value that holds itself, which no equality walks to its end
 * (`nodeText.refusedForEquality`); and any set, where none was handed the way
 * to read one.
 */
export const equalityRefusal = (at: string, value: unknown, sets?: SetsRead): Refusal | undefined =>
  refusedWithin(at, value, { seen: marks(), open: marks(), finite: false, member: undefined, sets })

const refusedWithin = (at: string, value: unknown, within: Within): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') {
    if (within.finite && !isFiniteNumber(value))
      return new Refusal('non-finite', at, `${value} in a set or list`)
    return objectIs(value, NaN) ? unordered(at) : undefined
  }
  if (value === null || typeof value !== 'object') return undefined
  if (within.open.has(value)) return new Refusal('unsupported', at, 'a value that holds itself')
  if (within.seen.has(value)) return undefined
  within.open.add(value)
  try {
    return refusedParts(at, value, within)
  } finally {
    within.open.delete(value)
  }
}

/** Screen a key, set, or list operand for NUL text, non-finite numbers, cycles, and non-comparable objects. */
export const setRefusal = (at: string, value: unknown): Refusal | undefined =>
  refusedWithin(at, value, {
    seen: marks(),
    open: marks(),
    finite: true,
    member: undefined,
    sets: undefined,
  })

const refusedParts = (at: string, value: object, within: Within): Refusal | undefined => {
  within.seen.add(value)
  if (isPart(value)) return new Refusal('unsupported', at, PARTIAL_LIST)
  if (claimsList(value)) return listNotMadeHere(at)
  const option = effectOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return refusedWithin(at, option.held, within)
      case 'accessor':
        return accessorRefusal(at)
    }
  }
  const isSet = isSetObject(value)
  if (isSet && within.sets === undefined) return new Refusal('unsupported', at, UNDECLARED_SET)
  const items = isSet ? setItems(value) : tableRows(value)
  if (items !== undefined) {
    // A part screened outside a set is screened again inside one, by the narrower rule.
    const parts =
      isSet && within.member === undefined
        ? {
            seen: marks(),
            open: within.open,
            finite: within.finite,
            member: { held: false },
            sets: within.sets,
          }
        : within
    for (let index = 0; index < items.length; index++) {
      const refused = refusedWithin(at, items[index], parts)
      if (refused !== undefined) return refused
    }
    return isSet && parts.member?.held === true && within.sets?.apart(value) === true
      ? new Refusal('unsupported', at, within.sets.membersApart)
      : undefined
  }
  if (isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const refused = refusedWithin(at, value[index], within)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (!isPlain(value)) {
    if (within.member !== undefined && within.sets?.isOrdered(value) === false)
      return new Refusal('unsupported', at, within.sets.unordered)
    return dateTime(value) !== undefined ||
      regExpText(value) !== undefined ||
      equalMethod(value) !== undefined
      ? undefined
      : new Refusal('unsupported', at, OUTSIDE_EQUALITY)
  }
  if (within.member !== undefined && ownSymbols(value).length > 0) within.member.held = true
  const keys = ownNames(value)
  for (let each = 0; each < keys.length; each++) {
    const refused = refusedWithin(at, (value as Record<string, unknown>)[keys[each]!], within)
    if (refused !== undefined) return refused
  }
  return undefined
}

/** What both kernels say of a value equality has no meaning for (`nodeText.OUTSIDE_EQUALITY`). */
const OUTSIDE_EQUALITY =
  'a value of no kind equality compares (a Map, a typed array, a class instance)'

export const screenEquality = (
  at: string,
  values: ReadonlyArray<unknown>,
  sets?: SetsRead,
): void => {
  for (let index = 0; index < values.length; index++) {
    const refused = equalityRefusal(at, values[index], sets)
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

/** Host-mode `optionSet` that constructs Effect `Option`s when updating an `Option` slot. */
export const hostOptionSet =
  (effect: EffectOptions) =>
  (held: unknown, value: unknown): unknown => {
    const option = optionOf(held)
    if (option === undefined) return value
    if (objectIs(heldOf('path', option), value)) return held
    if (value === null || value === undefined) return create(effect.noneProto)
    const out: object = create(effect.someProto)
    put(out, 'value', value)
    return out
  }

/** A `Match`'s subject as its cases name values: text made well formed; refused where it holds a NUL. */
export const subject = (target: unknown): unknown => {
  const refused = nulRefusal('match', target)
  if (refused !== undefined) throw refused
  return typeof target === 'string' ? wellFormed(target) : target
}
