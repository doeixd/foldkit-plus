/** How every reader sees text, held values (`Option`, `Set`, `HeldList`) and the values built from them: lone surrogates, NUL characters, canonical set form, and NaN. */
import { Option } from 'effect'
import { orderRefusal } from './logicalDomain.js'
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
  UNORDERED_MEMBER,
  isTable,
  listAt,
  listRows,
  tableRows,
  LIST_NOT_MADE_HERE,
  PARTIAL_LIST,
} from './loweredTable.js'
import { canonicalizeSet, isOrdered, MEMBERS_APART } from './nodeOrder.js'
import { effectOption } from './loweredOption.js'
import { mappedOption } from './unheld.js'
import { heldAt } from './heldRead.js'
import {
  descriptorOf,
  isArray,
  ownKeys,
  isPlainObject,
  listOf,
  setFromRows,
  setItems,
} from './platform.js'
import { comparisonKeys, equalityBy, isComparedRecord, sameByEffect } from './valueEquality.js'
import { plainOption } from './plainOption.js'
import { hasNul, UNDECLARED_OPTION } from './portable.js'

export { HeldListId, readable, unordered, unportable, wellFormed }

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

type SetReader = (value: ReadonlySet<unknown>) => ReadonlyArray<unknown> | Refusal

/** No-op: `readHeld` and `textIdentity` canonicalize `Set` values directly without registration order dependence. */
export const registerSetReader = (_reader: SetReader): void => {}

/** One walk that makes a value normal: what each part became, and whether a set in it has no one list. */
interface Normalizing {
  /** While visiting a part, a cycle reads the original. Later visits read its normalized value. */
  readonly memo: Map<object, unknown>
  apart: boolean
}

/** What `by` makes of `value` in a walk of its own, or the refusal of a set in it that holds one value twice with different related rows. */
const normalized = <A, B>(value: A, by: (value: A, walk: Normalizing) => B): B | Refusal => {
  const walk: Normalizing = { memo: new Map(), apart: false }
  const result = by(value, walk)
  return walk.apart ? membersApart('path') : result
}

const membersApart = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: MEMBERS_APART })

const canonicalList = (value: ReadonlySet<unknown>, walk: Normalizing): ReadonlyArray<unknown> => {
  walk.memo.set(value, value)
  const items: Array<unknown> = []
  for (const item of value) {
    items.push(textIdentityInner(item, walk))
  }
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
  const option = mappedOption(value, held => {
    walk.memo.set(value, value)
    return textIdentityInner(held, walk)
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
    walk.memo.set(value, value)
    let out: Array<unknown> | undefined = list !== value ? list.slice() : undefined
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      const next = textIdentityInner(item, walk)
      if (!Object.is(next, item) && out === undefined) out = list.slice()
      if (out !== undefined) out[i] = next
    }
    const result = out ?? list
    walk.memo.set(value, result)
    return result
  }
  if (isPlainObject(value)) {
    walk.memo.set(value, value)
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
    const result = out ?? value
    walk.memo.set(value, result)
    return result
  }
  return value
}

/**
 * Match, the checker and the solver need the key of a stored value as a
 * term would read it, with text made well formed at every depth. Unchanged parts keep their identity. Check `isRefusal` when
 * the value can contain a set whose equal members differ in related rows.
 */
export const textIdentity = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (Object.is(value, -0)) return 0
  if (value === null || typeof value !== 'object') return value
  return normalized(value, textIdentityInner)
}

/** A side of an equality as it is compared: a set as its canonical list, a held list as its rows. */
const compared = (value: unknown): unknown =>
  value instanceof Set ? canonicalSetFrom(value) : (tableRows(value) ?? value)

/**
 * Two values as every equality compares them: the one kernel every reader
 * calls on read values, shared with `loweredBase.same`. Text as a database holds it, `-0` as `0`,
 * a set as its canonical list and a held list as its rows, an Effect
 * Option by what it holds (plain lookalikes stay records),
 * an `undefined` as null, lists by element, plain records by their own enumerable keys, a `Date` by
 * its time, a pattern by its text and an Effect data type (`BigDecimal`,
 * `DateTime`) by its own `Equal`; any other object only to itself. It is
 * asked only of values `refusedForEquality` passes, which refuses the rest.
 */
export const same: (left: unknown, right: unknown) => boolean = /* @__PURE__ */ equalityBy<never>(
  compared,
  (a, b) => {
    if (a instanceof Date || b instanceof Date)
      return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
    if (a instanceof RegExp || b instanceof RegExp)
      return (
        a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags
      )
    return sameByEffect(a, b)
  },
)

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

type ScalarScreen = (at: string, value: unknown) => Refusal | undefined

const equalityScalar: ScalarScreen = (at, value) => {
  if (typeof value === 'string' && hasNul(value)) return unportable(at)
  return Number.isNaN(value) ? unordered(at) : undefined
}

const finiteScalar: ScalarScreen = (at, value) =>
  typeof value === 'number' && !Number.isFinite(value)
    ? new Refusal({ reason: 'non-finite', at, detail: `${value} in a set or list` })
    : equalityScalar(at, value)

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
  scalar: ScalarScreen,
  apart: Apart,
  open: Set<object> = new Set(),
  member: Beside | undefined = undefined,
): Refusal | undefined => {
  if (value !== null && typeof value === 'object') {
    if (open.has(value)) return holdsItself(at)
    if (seen.has(value)) return undefined
    open.add(value)
    try {
      return refusedParts(at, value, seen, scalar, apart, open, member)
    } finally {
      open.delete(value)
    }
  }
  return scalar(at, value)
}

const refusedParts = (
  at: string,
  value: object,
  seen: Set<object>,
  scalar: ScalarScreen,
  apart: Apart,
  open: Set<object>,
  member: Beside | undefined,
): Refusal | undefined => {
  seen.add(value)
  // A read opens each Option its Schema declares, so one still here has no meaning to compare.
  const undeclared = effectOption(value)
  if (undeclared !== undefined && undeclared.read !== 'accessor')
    return new Refusal({ reason: 'unsupported', at, detail: UNDECLARED_OPTION })
  const option = undeclared ?? plainOption(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return refusedForEqualityInner(at, option.held, seen, scalar, apart, open, member)
      case 'accessor':
        return new Refusal({
          reason: 'unsupported',
          at,
          detail: 'an Option whose tag or value is an accessor, which no reader runs',
        })
    }
  }
  const order = orderRefusal(at, value)
  if (order) return order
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
      const refused = refusedForEqualityInner(at, item, parts, scalar, apart, open, within)
      if (refused !== undefined) return refused
    }
    return isSet && within?.held === true && apart(rows) ? membersApart(at) : undefined
  }
  if (isComparedRecord(value)) {
    if (member !== undefined && Object.getOwnPropertySymbols(value).length > 0) member.held = true
    for (const key of comparisonKeys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen, scalar, apart, open, member)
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
  if (value === null || typeof value !== 'object') return equalityScalar(at, value)
  return refusedForEqualityInner(at, value, new Set(), equalityScalar, hasNoOneList)
}

/**
 * Compare two whole reads. A NUL or NaN can stop an equality expression, but
 * does not stop a term from reading a different field of that state.
 */
export const sameLogicalValues = (left: unknown, right: unknown): boolean | Refusal =>
  refusedForEqualityInner('sameRead', [left, right], new Set(), () => undefined, hasNoOneList) ??
  same(left, right)

/** `refusedForEquality` of a literal's value, for a page that makes no set's list. No literal holds a set; one whose members hold data under a symbol is refused without a look at its list. */
export const refusedLiteral = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), equalityScalar, () => true)

/** Screen the contents of a set or list for NUL text or non-finite numbers before null decides. */
export const refusedForSet = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), finiteScalar, hasNoOneList)
