import { holds } from './loweredRules.js'
import { hasOwn, isPlainObject, ownKeys, some } from './platform.js'
import { made } from './stateCopyMarks.js'

export interface Field {
  readonly name: string
  readonly optional: boolean
  readonly option: boolean
}

type Cases = ReadonlyArray<ReadonlyArray<Field>>

/** No competing member can convert or retain an Option of the selected member. */
export const independentOptions = (cases: Cases): boolean =>
  !some(cases, group =>
    some(
      group,
      field =>
        field.option &&
        some(cases, other => other !== group && some(other, key => key.name === field.name)),
    ),
  )

/**
 * A sufficient condition for an unopposed FULLY in placeChoice on a flat
 * record. The caller still checks the member. A tie or a key left out needs
 * the ordinary choice, as does a plain Option beside any other possible
 * member, even one that would lose a key.
 */
export const unopposed = (cases: Cases, value: object): number => {
  if (!made.has(value) || !isPlainObject(value)) return -1
  const count = ownKeys(value).length
  let full = -1
  let possible = 0
  let option = false
  for (let i = 0; i < cases.length; i++) {
    const fields = cases[i]!
    let present = 0
    let opens = false
    let missing = false
    for (let j = 0; j < fields.length; j++) {
      const field = fields[j]!
      if (hasOwn(value, field.name)) {
        present++
        opens ||= field.option
      } else {
        // A prototype may have changed since the immutable copy was made.
        if (holds(value, field.name)) return -1
        if (!field.optional) missing = true
      }
    }
    if (missing) continue
    possible++
    if (present !== count) continue
    if (full >= 0) return -1
    full = i
    option = opens
  }
  return option && possible !== 1 ? -1 : full
}
