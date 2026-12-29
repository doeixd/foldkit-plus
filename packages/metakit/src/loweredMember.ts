/**
 * A sufficient condition for an unopposed FULLY in placeChoice, on a page's
 * immutable copy. Anything undecided goes through the ordinary guide and plan.
 */
import { isPlace, type PlacedBy } from './logicalGuide.js'
import { plainOption } from './plainOption.js'
import { append, find, map } from './platform.js'
import { wellFormed } from './portable.js'
import { independentOptions, unopposed, type Field } from './unopposed.js'
import { admitsBy, type TestAsData } from './valueAdmits.js'
import type { CheckOf, PortableCheck } from './valueCheck.js'

const admits = /* @__PURE__ */ admitsBy<TestAsData>(plainOption)
const scalar = (check: CheckOf<TestAsData>) => check._tag === 'Number' || check._tag === 'Text'

/** The only member that can keep every key, or -1 to ask the full reader. */
export const directMember = (
  { guide, at }: PlacedBy<TestAsData>,
  checks?: ReadonlyArray<PortableCheck | null>,
): ((value: object) => number) | undefined => {
  const entry = at === 'any' ? undefined : guide[at]
  if (!isPlace(entry, 'Choice') || entry.by._tag !== 'Test') return undefined
  const cases = entry.by.cases
  if (checks !== undefined && cases.length !== checks.length) return undefined
  const groups: Array<ReadonlyArray<Field>> = []
  for (let i = 0; i < cases.length; i++) {
    const check = cases[i]![0]
    const ref = cases[i]![1]
    const record = ref === 'any' ? undefined : guide[ref]
    if (
      check._tag !== 'Struct' ||
      !isPlace(record, 'Record') ||
      record.admits !== undefined ||
      record.rest.length ||
      check.fields.length !== record.fields.length
    )
      return undefined
    const target = checks?.[i]
    if (
      checks !== undefined &&
      (target?._tag !== 'Struct' || target.fields.length !== check.fields.length)
    )
      return undefined
    for (let j = 0; j < check.fields.length; j++) {
      const { name, check: field, optional } = check.fields[j]!
      if (name === '_tag' || wellFormed(name) !== name) return undefined
      if (target?._tag === 'Struct') {
        const other = target.fields[j]
        if (other?.name !== name || other.optional !== optional || other.check._tag !== field._tag)
          return undefined
      }
      const child = find(record.fields, key => key[0] === name)?.[1]
      if (child === undefined || child === 'any') return undefined
      const part = guide[child]
      if (field._tag === 'Option') {
        if (
          !scalar(field.value) ||
          !isPlace(part, 'Option') ||
          part.inner === 'any' ||
          !isPlace(guide[part.inner], 'Scalar')
        )
          return undefined
        continue
      }
      if (!scalar(field) || !isPlace(part, 'Scalar')) return undefined
    }
    append(
      groups,
      map(check.fields, ({ name, optional, check }) => ({
        name,
        optional,
        option: check._tag === 'Option',
      })),
    )
  }
  if (!independentOptions(groups)) return undefined
  return value => {
    const member = unopposed(groups, value)
    if (member < 0 || !admits(cases[member]![0], value)) return -1
    const target = checks?.[member]
    return target && !admits(target, value) ? -1 : member
  }
}
