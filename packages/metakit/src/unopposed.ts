import { holds } from './loweredRules.js'
import { append, every, facts, hasOwn, isPlainObject, ownKeys, some } from './platform.js'
import { made } from './stateCopyMarks.js'

export interface Field {
  readonly name: string
  readonly optional: boolean
  readonly option: boolean
}

type Cases = ReadonlyArray<ReadonlyArray<Field>>

/** No competing member can convert or retain an Option of the selected member. */
const independentOptions = (cases: Cases): boolean =>
  !some(cases, group =>
    some(
      group,
      field =>
        field.option &&
        some(cases, other => other !== group && some(other, key => key.name === field.name)),
    ),
  )

// Only field layout, never an admission decision or a guide. The copy owns its lifetime.
const choices = /* @__PURE__ */ facts<
  object,
  {
    readonly cases: Cases
    readonly at: number
    readonly absent: ReadonlyArray<string>
  }
>()

const sameLayout = (left: Cases, right: Cases): boolean =>
  left.length === right.length &&
  every(left, (fields, i) => {
    const other = right[i]!
    return (
      fields.length === other.length &&
      every(fields, (field, j) => {
        const key = other[j]!
        return (
          field.name === key.name && field.optional === key.optional && field.option === key.option
        )
      })
    )
  })

/**
 * A sufficient condition for an unopposed FULLY in placeChoice on a flat
 * record. The caller still checks the member. A tie or a key left out needs
 * the ordinary choice, as does a plain Option beside any other possible
 * member, even one that would lose a key.
 */
export const unopposed = (cases: Cases) => {
  if (!independentOptions(cases)) return undefined
  // Source and destination build their layouts separately. Compare them once per list.
  let compatible = cases
  return (value: object): number => {
    const known = choices.get(value)
    if (
      known !== undefined &&
      (known.cases === compatible || known.cases === cases || sameLayout(known.cases, cases))
    ) {
      compatible = known.cases
      // Own keys are immutable, but a previously absent field can appear on the prototype.
      for (let i = 0; i < known.absent.length; i++) if (holds(value, known.absent[i]!)) return -1
      return known.at
    }
    if (!made.has(value) || !isPlainObject(value)) return -1
    const absent: Array<string> = []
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
          if (holds(value, field.name)) return -1
          append(absent, field.name)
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
    if (full < 0 || (option && possible !== 1)) return -1
    choices.set(value, { cases, at: full, absent })
    return full
  }
}
