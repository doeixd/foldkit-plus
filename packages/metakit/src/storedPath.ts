/**
 * A place in a stored value, segment by segment: a declared field, a
 * position, or a runtime key (a keyed row's key, a record's dynamic key).
 * What a step's refusal names as the place a check failed.
 */
import { Data } from 'effect'
import { asText } from './platform.js'

/** One step into a stored value: a field the Schema declares, a position in a list or tuple, or a key found at run time. */
export type Segment = Data.TaggedEnum<{
  Field: { readonly name: string | symbol }
  Index: { readonly index: number }
  Key: { readonly key: unknown }
}>

export const Segment = /* @__PURE__ */ Data.taggedEnum<Segment>()

/**
 * A stored path as a reason prints it: fields and positions by name and
 * number, a runtime key as `*`, so no key reaches a reason; `root` for `[]`.
 */
export const formatPlace = (at: ReadonlyArray<Segment>): string => {
  if (at.length === 0) return 'root'
  let out = ''
  for (let each = 0; each < at.length; each++) {
    if (each > 0) out += '.'
    out += Segment.$match(at[each]!, {
      Field: ({ name }) => asText(typeof name === 'symbol' ? name.description : name),
      Index: ({ index }) => asText(index),
      Key: () => '*',
    })
  }
  return out
}
