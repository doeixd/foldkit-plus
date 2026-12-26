/**
 * What a term builds for a place: a value as a term holds one, with nothing of
 * how it is stored (the design note of step 3 E, decision 5). A record holds
 * every field it was built with, null where one holds nothing, and a list
 * built for a set is that set's canonical list. The write to a place alone
 * builds what is stored.
 *
 * Each value given here is one a term holds already, so what is inside it was
 * read, completed or built before, and only the value itself is looked at.
 *
 * No constructor asks here yet: step 3 F of the plan switches them.
 */
import { canonicalizeSet, MEMBERS_APART } from './nodeOrder.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { isArray, put } from './platform.js'

/** The canonical list of a set's `members`, or undefined where two read alike and are stored apart. */
export const canonicalMembers = (
  members: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> | undefined => {
  let apart = false
  const list = canonicalizeSet(members, () => {
    apart = true
  })
  return apart ? undefined : list
}

/** `value` as an operator `at` puts it at a place, which is a set's where `set`. */
export const placed = (value: unknown, set: boolean, at: string): unknown => {
  if (value === undefined) return null
  if (!set || !isArray(value)) return value
  return (
    canonicalMembers(value) ?? new Refusal({ reason: 'unsupported', at, detail: MEMBERS_APART })
  )
}

/** A field a record is built with, and whether its Schema declares a set there. */
interface MadeField {
  readonly name: string
  readonly set: boolean
}

/** The record of `fields` to `values` by place, or the first refusal among them. */
export const recordMade = (
  fields: ReadonlyArray<MadeField>,
  values: ReadonlyArray<unknown>,
): unknown => {
  const record = {}
  for (let at = 0; at < fields.length; at++) {
    const { name, set } = fields[at]!
    const value = placed(values[at], set, 'rec.make')
    if (isRefusal(value)) return value
    put(record, name, value)
  }
  return record
}
