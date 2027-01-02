/** `storeChoice.ts` on a page: the place is read by its guide, and asked by its alternatives' checks as plain data. */
import { type PlacedBy, readApart } from './logicalGuide.js'
import { same } from './loweredBase.js'
import { reader } from './loweredLogical.js'
import { optionOf } from './loweredOption.js'
import { directMember } from './loweredMember.js'
import { guidedBy } from './loweredPlaced.js'
import { isRefusal, Refusal } from './loweredRefusal.js'
import { map } from './platform.js'
import { storeChoice, type StoreChosen } from './storeChoice.js'
import { admitsBy, type TestAsData } from './valueAdmits.js'
import type { PortableCheck } from './valueCheck.js'

/** What a page is sent of a choice among the alternatives of a union. */
export interface ChoiceData {
  readonly place: PlacedBy<TestAsData>
  /** Each alternative's check; null for one that takes any value. */
  readonly checks: ReadonlyArray<PortableCheck | null>
}

const admits = /* @__PURE__ */ admitsBy<never>(value => optionOf(value))

export const choosing = ({ place, checks }: ChoiceData): StoreChosen => {
  const direct = directMember(place, checks)
  const store = storeChoice(
    map(checks, check => ({
      any: check === null,
      admits: (value: unknown) => check === null || admits(check, value),
    })),
    {
      guide: () => guidedBy(place),
      meant: value => reader.toLogicalValue(value, 'path', { allowNonFinite: true }),
      read: stored =>
        reader.toLogicalValue(stored, 'path', { allowNonFinite: true, guide: guidedBy(place) }),
      isRefusal,
      apart: () => new Refusal('unsupported', 'path', readApart()),
      same: (left, right) => same(left, right),
    },
  )
  if (direct === undefined) return store
  return (value, plan) => {
    const at = direct(value)
    return at < 0 ? store(value, plan) : plan(at)
  }
}
