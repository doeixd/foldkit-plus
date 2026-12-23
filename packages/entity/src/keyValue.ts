/** What an input's key was given: the one answer a write, `Entity.judgeInput` and a form read. */
import { Data, Option } from 'effect'
import { isEffectOption } from '@doeixd/metakit/build'

/** What an input's key was given: nothing, or a value, which may be null. */
export type Given = Data.TaggedEnum<{
  Nothing: {}
  Value: { readonly value: unknown }
}>
export const Given = /* @__PURE__ */ Data.taggedEnum<Given>()

const nothing = /* @__PURE__ */ Given.Nothing()

/**
 * `Entity.given`: what an input's key was given, from what the input holds at
 * it. Match both cases with `Entity.Given.$match`.
 *
 * - a key left out, or `undefined`: `Nothing`
 * - `Option.none()`: `Nothing`
 * - `Option.some(x)`: `Value` of `x`, opened once
 * - `null`: `Value` of `null`, which a write stores
 * - an object that only spells Effect's key for an `Option`, as decoded JSON
 *   can: `Value` of that object, whole
 * - anything else: `Value` of it
 */
export const given = (value: unknown): Given => {
  if (value === undefined) return nothing
  if (!isEffectOption(value)) return Given.Value({ value })
  return Option.match(value, {
    onNone: () => nothing,
    onSome: held => Given.Value({ value: held }),
  })
}
