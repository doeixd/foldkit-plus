/** How every reader sees text, held values (`Option`, `Set`, `HeldList`) and the values built from them: lone surrogates, NUL characters, canonical set form, and NaN. */
import { Option } from 'effect'
import type { Copying } from './copyWalk.js'
import { equalMethod, isEffectOption } from './effectValue.js'
import {
  HeldListId,
  isRefusal,
  readable,
  Refusal,
  unordered,
  unportable,
  wellFormed,
} from './nodeOps.js'
import {
  claimsList,
  isPart,
  isTable,
  listAt,
  listRows,
  tableRows,
  LIST_NOT_MADE_HERE,
  PARTIAL_LIST,
} from './loweredTable.js'
import { canonicalizeSet, isOrdered, MEMBERS_APART, UNORDERED_MEMBER } from './nodeOrder.js'
import { effectOption } from './loweredOption.js'
import { heldAt } from './heldRead.js'
import { madeAs } from './made.js'
import { descriptorOf, ownKeys, isPlainObject, listOf, setFromRows, setItems } from './platform.js'
import { type OptionRead, plainOption } from './plainOption.js'
import { hasNul } from './portable.js'

export { HeldListId, readable, unordered, unportable, wellFormed }

/** Only real Options hold a value to visit. Never invoke an accessor. */
const mappedOption = (
  part: object,
  visit: (value: unknown) => unknown,
  read?: OptionRead,
): Option.Option<unknown> | undefined => {
  if (!isEffectOption(part)) return undefined
  const held = read ?? effectOption(part)
  if (held?.read !== 'some') return part
  const next = visit(held.held)
  return Object.is(next, held.held) ? part : Option.some(next)
}

/** Project whole tables to rows, preserving containers, related rows and partial tables. */
export const unheld = (
  value: unknown,
  walk?: Copying,
  mode: 'read' | 'literal' = 'read',
): unknown => {
  if (typeof value !== 'object' || value === null) return value
  const copies = new Map<object, unknown>()
  const visit = (part: unknown): unknown => {
    if (typeof part !== 'object' || part === null || isPart(part)) return part
    if (copies.has(part)) return copies.get(part)
    copies.set(part, part)
    const result = project(part)
    copies.set(part, result)
    return result
  }
  const project = (part: object): unknown => {
    const rows = tableRows(part)
    if (rows !== undefined) return visit(rows)
    // Only data is projected. A definition's private identity would be lost on a copy.
    if (madeAs(part) !== undefined) return part
    const source = walk?.reads?.snapshots?.get(part) ?? part
    const option = mappedOption(part, visit, walk?.reads?.options?.get(part))
    if (option !== undefined) return option
    const proto: unknown = Object.getPrototypeOf(source)
    if (proto === Set.prototype) {
      const items = setItems(part)
      let changed = false
      for (let at = 0; at < items.length; at++) {
        const next = visit(items[at])
        if (!Object.is(next, items[at])) {
          items[at] = next
          changed = true
        }
      }
      return changed ? setFromRows(listOf(items)) : part
    }
    const list = Array.isArray(part)
    if (list ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return part
    const out: object = list ? [] : {}
    if (proto === null) Object.setPrototypeOf(out, null)
    let changed = false
    for (const key of ownKeys(source)) {
      const field = descriptorOf(source, key)
      if (!field) continue
      if (Object.hasOwn(field, 'value')) {
        const next = visit(field.value)
        if (!Object.is(next, field.value)) {
          field.value = next
          changed = true
        }
      }
      Object.defineProperty(out, key, field)
    }
    // Literal construction reads every field again, so give it the snapshot even when no table changed.
    return changed || (mode === 'literal' && source !== part) ? out : part
  }
  return visit(value)
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

type SetReader = (value: ReadonlySet<unknown>) => ReadonlyArray<unknown> | Refusal

/** No-op: `readHeld` and `textIdentity` canonicalize `Set` values directly without registration order dependence. */
export const registerSetReader = (_reader: SetReader): void => {}

/** One walk that makes a value normal: the parts it is inside, what each made part became, and whether a set in it has no one list. */
interface Normalizing {
  readonly seen: Set<object>
  readonly memo: Map<object, unknown>
  apart: boolean
}

/** What `by` makes of `value` in a walk of its own, or the refusal of a set in it that holds one value twice with different related rows. */
const normalized = <A, B>(value: A, by: (value: A, walk: Normalizing) => B): B | Refusal => {
  const walk: Normalizing = { seen: new Set(), memo: new Map(), apart: false }
  const result = by(value, walk)
  return walk.apart ? membersApart('path') : result
}

const membersApart = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: MEMBERS_APART })

const canonicalList = (value: ReadonlySet<unknown>, walk: Normalizing): ReadonlyArray<unknown> => {
  walk.seen.add(value)
  const items: Array<unknown> = []
  for (const item of value) {
    items.push(textIdentityInner(item, walk))
  }
  walk.seen.delete(value)
  const result = canonicalizeSet(items, () => {
    walk.apart = true
  })
  walk.memo.set(value, result)
  return result
}

/** A set's sorted unique members. Equal members with different related rows refuse. */
export const canonicalSetFrom = (value: ReadonlySet<unknown>): ReadonlyArray<unknown> | Refusal =>
  normalized(value, canonicalList)

/** Unwrap an Option before reading the value. Keep a table's index for list operations. */
export const readHeld = (value: unknown): unknown => readValue(readable(value))

/** A value no `Option` holds as a read gives it: `undefined` as null, text well formed, `-0` as `0`, a `Set` as its canonical list. */
export const readValue = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === undefined) return null
  if (Object.is(value, -0)) return 0
  if (value instanceof Set) return canonicalSetFrom(value)
  return value
}

/**
 * Walk `segments` on `env` through the single held-value boundary: opens
 * each `Option` as a read with no Schema does (`opened`), indexes
 * `HeldList`s by integer segment, reads own properties, and reads the leaf by
 * `readValue`. The refusal of a value no read opens is given as it is.
 */
export const readHeldPath = (env: unknown, segments: ReadonlyArray<string>): unknown => {
  let current: unknown = env
  for (const segment of segments) {
    current = heldAt(current, 'storage')
    if (current === null || typeof current !== 'object') return null
    if (isRefusal(current)) return current
    if (isTable(current)) {
      if (isPart(current))
        return new Refusal({ reason: 'unsupported', at: 'path', detail: PARTIAL_LIST })
      if (!ARRAY_INDEX.test(segment)) return null
      current = listAt(current, Number(segment))
      continue
    }
    if (!Object.hasOwn(current, segment)) return null
    current = (current as Record<string, unknown>)[segment]
  }
  return readValue(heldAt(current, 'storage'))
}

const defineOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const textIdentityInner = (value: unknown, walk: Normalizing): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (Object.is(value, -0)) return 0
  if (value === null || typeof value !== 'object') return value
  if (walk.memo.has(value)) return walk.memo.get(value)
  if (walk.seen.has(value)) return value
  const option = mappedOption(value, held => {
    walk.seen.add(value)
    const next = textIdentityInner(held, walk)
    walk.seen.delete(value)
    return next
  })
  if (option !== undefined) {
    walk.memo.set(value, option)
    return option
  }
  if (value instanceof Set) {
    return canonicalList(value, walk)
  }
  const list = listRows(value)
  if (list !== undefined) {
    walk.seen.add(value)
    let out: Array<unknown> | undefined = list !== value ? list.slice() : undefined
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      const next = textIdentityInner(item, walk)
      if (!Object.is(next, item) && out === undefined) out = list.slice()
      if (out !== undefined) out[i] = next
    }
    walk.seen.delete(value)
    const result = out ?? list
    walk.memo.set(value, result)
    return result
  }
  if (isPlainObject(value)) {
    walk.seen.add(value)
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const item = value[key]
      const next = textIdentityInner(item, walk)
      if (!Object.is(next, item)) {
        if (out === undefined) {
          out = (Object.getPrototypeOf(value) === null ? Object.create(null) : {}) as Record<
            string,
            unknown
          >
          for (const k of Object.keys(value)) defineOwn(out, k, value[k])
          // What the record holds beside its value goes with it: its related rows.
          for (const s of Object.getOwnPropertySymbols(value)) {
            Object.defineProperty(out, s, Object.getOwnPropertyDescriptor(value, s)!)
          }
        }
        defineOwn(out, key, next)
      }
    }
    walk.seen.delete(value)
    const result = out ?? value
    walk.memo.set(value, result)
    return result
  }
  return value
}

/**
 * Equality, Match, the checker and the solver compare well-formed text at
 * every depth. Unchanged parts keep their identity. Check `isRefusal` when
 * the value can contain a set whose equal members differ in related rows.
 */
export const textIdentity = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (Object.is(value, -0)) return 0
  if (value === null || typeof value !== 'object') return value
  return normalized(value, textIdentityInner)
}

/**
 * An Option in either form a page holds one in, as the mirror reads it
 * (`loweredOption.optionOf`): an Effect `Option`, or a plain Option as
 * `plainOption` reads it; undefined for any other value. No getter runs.
 */
const optionHeld = (value: object): OptionRead | undefined => {
  if (isEffectOption(value)) {
    if (Option.isNone(value)) return { read: 'none' }
    const held = Object.getOwnPropertyDescriptor(value, 'value')
    return held !== undefined && !('value' in held)
      ? { read: 'accessor' }
      : { read: 'some', held: value.value }
  }
  return plainOption(value)
}

/** A side of an equality as it is compared: a set as its canonical list, a held list as its rows. */
const compared = (value: unknown): unknown =>
  value instanceof Set ? canonicalSetFrom(value) : (tableRows(value) ?? value)

/**
 * Two values as every equality compares them: the one kernel every reader
 * calls on read values (`loweredBase.same` is its Effect-free mirror, held to
 * it by `test/equality-kernel.test.ts`). Text as a database holds it, `-0` as `0`,
 * a set as its canonical list and a held list as its rows, an `Option` in
 * either form a page holds it by what it holds (a none only to a none),
 * lists by element, plain records by their own enumerable keys, a `Date` by
 * its time, a pattern by its text and an Effect data type (`BigDecimal`,
 * `DateTime`) by its own `Equal`; any other object only to itself. It is
 * asked only of values `refusedForEquality` passes, which refuses the rest.
 */
export const same = (left: unknown, right: unknown): boolean => {
  const a = compared(left)
  const b = compared(right)
  if (typeof a === 'string' && typeof b === 'string')
    return a === b || wellFormed(a) === wellFormed(b)
  if (Object.is(a, b) || (a === 0 && b === 0)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const optionA = optionHeld(a)
  const optionB = optionHeld(b)
  if (optionA !== undefined || optionB !== undefined) {
    if (optionA?.read === 'some' && optionB?.read === 'some')
      return same(optionA.held, optionB.held)
    return optionA?.read === 'none' && optionB?.read === 'none'
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let at = 0; at < a.length; at++) if (!same(a[at], b[at])) return false
    return true
  }
  if (Array.isArray(b)) return false
  if (a instanceof Date || b instanceof Date)
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
  if (a instanceof RegExp || b instanceof RegExp)
    return (
      a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags
    )
  const equalA = equalMethod(a)
  const equalB = equalMethod(b)
  if (equalA !== undefined || equalB !== undefined)
    return equalA !== undefined && equalB !== undefined && Reflect.apply(equalA, a, [b]) === true
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) if (!Object.hasOwn(b, key) || !same(a[key], b[key])) return false
  return true
}

const valueHoldsNul = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'string') return hasNul(value)
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (isEffectOption(value)) return Option.isSome(value) && valueHoldsNul(value.value, seen)
  const items = tableRows(value) ?? value
  if (items instanceof Set || Array.isArray(items)) {
    for (const item of items) if (valueHoldsNul(item, seen)) return true
    return false
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (valueHoldsNul(value[key], seen)) return true
    }
  }
  return false
}

/** Whether one of `values` (or a nested array/plain-object candidate) is text holding a NUL character. */
export const holdsNul = (values: ReadonlyArray<unknown>): boolean =>
  values.some(value => valueHoldsNul(value, new Set()))

/** Whether a member of the set being screened holds data under a symbol, such as related rows. */
interface Beside {
  held: boolean
}

/** The refusal of a value that holds itself, which no equality can walk to its end. */
const holdsItself = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: 'a value that holds itself' })

/** Whether a set whose members hold data under a symbol has no one list. Handed to the screen, so a page that screens only literals does not carry the making of a list. */
type Apart = (set: ReadonlySet<unknown>) => boolean

const hasNoOneList: Apart = set => isRefusal(canonicalSetFrom(set))

/**
 * The refusal `value` is screened to: `seen` the parts already screened, `open`
 * the parts `value` lies inside, so a part reached again inside itself is
 * refused, never walked again; `member` where one of those is a set, which
 * holds only values that have an order. Its `held` is set where such a member
 * holds data under a symbol, and only then is a set's list made to screen it.
 */
const refusedForEqualityInner = (
  at: string,
  value: unknown,
  seen: Set<object>,
  finite: boolean,
  apart: Apart,
  open: Set<object> = new Set(),
  member: Beside | undefined = undefined,
): Refusal | undefined => {
  if (value !== null && typeof value === 'object') {
    if (open.has(value)) return holdsItself(at)
    if (seen.has(value)) return undefined
    open.add(value)
    try {
      return refusedParts(at, value, seen, finite, apart, open, member)
    } finally {
      open.delete(value)
    }
  }
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') {
    if (finite && !Number.isFinite(value)) {
      return new Refusal({ reason: 'non-finite', at, detail: `${value} in a set or list` })
    }
    return Number.isNaN(value) ? unordered(at) : undefined
  }
  return undefined
}

const refusedParts = (
  at: string,
  value: object,
  seen: Set<object>,
  finite: boolean,
  apart: Apart,
  open: Set<object>,
  member: Beside | undefined,
): Refusal | undefined => {
  seen.add(value)
  const option = optionHeld(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return refusedForEqualityInner(at, option.held, seen, finite, apart, open, member)
      case 'accessor':
        return new Refusal({
          reason: 'unsupported',
          at,
          detail: 'an Option whose tag or value is an accessor, which no reader runs',
        })
    }
  }
  if (isPart(value)) return new Refusal({ reason: 'unsupported', at, detail: PARTIAL_LIST })
  if (claimsList(value)) {
    return new Refusal({ reason: 'unsupported', at, detail: LIST_NOT_MADE_HERE })
  }
  const rows = tableRows(value) ?? value
  if (rows instanceof Set || Array.isArray(rows)) {
    const isSet = rows instanceof Set
    // A part screened outside a set is screened again inside one, by the narrower rule.
    const parts = isSet && member === undefined ? new Set<object>() : seen
    const within = member ?? (isSet ? { held: false } : undefined)
    for (const item of rows) {
      const refused = refusedForEqualityInner(at, item, parts, finite, apart, open, within)
      if (refused !== undefined) return refused
    }
    return isSet && within?.held === true && apart(rows) ? membersApart(at) : undefined
  }
  if (isPlainObject(value)) {
    if (member !== undefined && Object.getOwnPropertySymbols(value).length > 0) member.held = true
    for (const key of Object.keys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen, finite, apart, open, member)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (member !== undefined && !isOrdered(value)) {
    return new Refusal({ reason: 'unsupported', at, detail: UNORDERED_MEMBER })
  }
  return value instanceof Date || value instanceof RegExp || equalMethod(value) !== undefined
    ? undefined
    : outsideEquality(at)
}

/**
 * The refusal of a value equality has no meaning for: none of the values
 * `semantics.md` names (null, a boolean, a number, text, a list, a set, a
 * plain record, an `Option`, a `Date`, a pattern), such as a `Map`, a typed
 * array or a class instance. Both kernels refuse it (`loweredScreen.equalityRefusal`).
 */
const outsideEquality = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: OUTSIDE_EQUALITY })

/** What both kernels say of a value equality has no meaning for. */
export const OUTSIDE_EQUALITY =
  'a value of no kind equality compares (a Map, a typed array, a class instance)'

/**
 * The refusal of an operand an equality refuses whatever the others hold:
 * text holding a NUL, or NaN; candidates, arrays and plain objects are looked into.
 */
export const refusedForEquality = (at: string, value: unknown): Refusal | undefined => {
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  return refusedForEqualityInner(at, value, new Set(), false, hasNoOneList)
}

/** `refusedForEquality` of a literal's value, for a page that makes no set's list. No literal holds a set; one whose members hold data under a symbol is refused without a look at its list. */
export const refusedLiteral = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), false, () => true)

/** Screen the contents of a set or list for NUL text or non-finite numbers before null decides. */
export const refusedForSet = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), true, hasNoOneList)
