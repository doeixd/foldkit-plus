/**
 * Agreement asks the equality kernel about answers. An operator can tell a
 * set from its list and a partial table from its known rows, even where
 * equality sees identical elements. Attached rows belong to stored equality.
 */
import { Option } from 'effect'
import { isRefusal, Refusal } from '../node.js'
import { refusedForEquality, same } from '../nodeText.js'
import { canonicalizeSet, MEMBERS_APART } from '../nodeOrder.js'
import { isPart, wholeRows, unorderedList, UNORDERED_MEMBER } from '../loweredTable.js'
import { effectOption } from '../loweredOption.js'
import {
  dataOf,
  descriptorOf,
  filled,
  hasOwn,
  isPlainObject,
  map,
  ownNames,
  put,
  setItems,
} from '../platform.js'
import { wellFormed } from '../portable.js'

const visiting = /* @__PURE__ */ Symbol()

const unsupported = (detail: string): never => {
  throw new Refusal({ reason: 'unsupported', at: 'sameAnswer', detail })
}

// A partial list is one answer only with itself. The identities are local to
// this comparison and disjoint from the booleans for complete lists and sets.
const partlyKnown = (value: object, ids: Map<object, number>): number => {
  if (!ids.has(value)) ids.set(value, ids.size)
  return ids.get(value)!
}

/**
 * Pair every list with its form before sorting its enclosing set. Sorting
 * only the values first would collapse a set and its list to whichever was
 * inserted first. No caller array can impersonate a pair, even nested.
 */
const sameValues = (left: unknown, right: unknown): boolean => {
  let partial: Map<object, number> | undefined
  let memo: Map<object, unknown> | undefined
  const field = (owner: object, key: PropertyKey): unknown => {
    const entry = descriptorOf(owner, key)
    if (!entry || !hasOwn(entry, 'value')) return unsupported('an answer with a hole or accessor')
    return visit(entry.value)
  }
  const project = (value: object): unknown => {
    if (isPart(value)) return [[], partlyKnown(value, (partial ??= new Map()))]
    if (value instanceof Set) {
      let items
      try {
        items = setItems(value)
      } catch {
        return unsupported('a value without set members')
      }
      const members = canonicalizeSet(map(items, visit), () => unsupported(MEMBERS_APART))
      if (unorderedList(members)) return unsupported(UNORDERED_MEMBER)
      return [members, true]
    }
    if (unorderedList(value)) return unsupported(UNORDERED_MEMBER)
    const rows = wholeRows(value)
    if (typeof rows === 'string') return unsupported(rows)
    if (rows !== undefined) {
      const length = dataOf(rows, 'length')
      if (typeof length !== 'number') return unsupported('a list without a length')
      return [filled(length, i => field(rows, i)), false]
    }
    const option = effectOption(value)
    if (option?.read === 'accessor')
      return unsupported('an Option whose tag or value is an accessor, which no reader runs')
    if (option?.read === 'some') return Option.some(visit(option.held))
    if (option?.read === 'none') return Option.none()
    if (isPlainObject(value)) {
      const record = {}
      for (const key of ownNames(value)) put(record, key, field(value, key))
      return record
    }
    const refusal = refusedForEquality('sameAnswer', value)
    if (refusal) throw refusal
    return value
  }
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') return wellFormed(value)
    if (value === null || typeof value !== 'object') return value
    memo ??= new Map()
    const known = memo.get(value)
    if (known === visiting) return unsupported('a value that holds itself')
    if (known !== undefined) return known
    memo.set(value, visiting)
    const result = project(value)
    memo.set(value, result)
    return result
  }
  return same(visit(left), visit(right))
}

const sameBy = (left: unknown, right: unknown, place: boolean): boolean =>
  isRefusal(left) || isRefusal(right)
    ? isRefusal(left) &&
      isRefusal(right) &&
      left.reason === right.reason &&
      (!place || left.at === right.at)
    : sameValues(left, right)

/**
 * Two answers of one term agree on values in one form or refusals for one
 * reason at one place. Throws a Refusal for values outside the answer domain.
 */
export const sameAnswer = (left: unknown, right: unknown): boolean => sameBy(left, right, true)

/**
 * The two sides of a law (an operator and its definition, a fold and its
 * parts joined): two terms, so a refusal names the operator that refused on
 * its own side and only its reason is compared; values as `sameAnswer`.
 */
export const sameLawAnswer = (left: unknown, right: unknown): boolean => sameBy(left, right, false)
