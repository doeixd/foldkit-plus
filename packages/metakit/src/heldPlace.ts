import {
  childOf,
  declaresKey,
  eachOf,
  entryOf,
  insideOption,
  stoodAt,
  variantOf,
  type Guided,
} from './logicalGuide.js'
import type { OwnShape } from './plainOption.js'
import { hasOwn } from './platform.js'
import type { HeldPlace } from './termText.js'

/** What a guide says of a value, for the walk that keeps each part as it is held (`termText`). */
export const heldPlace = (from: Guided): HeldPlace => {
  const entry = entryOf(from)
  return {
    of: (value: object, shape: OwnShape) => {
      if (entry?.choose !== undefined) {
        const chosen = entry.choose(value, shape)
        // A value no alternative takes was refused by the read, which comes first.
        return typeof chosen === 'string'
          ? undefined
          : heldPlace(stoodAt(from, chosen)).of(value, shape)
      }
      if (entry?.variants === undefined) return heldPlace(from)
      return heldPlace(
        variantOf(from, tag => {
          const held = shape.descriptor(value, tag)
          return held !== undefined && hasOwn(held, 'value') ? held.value : undefined
        }),
      )
    },
    inside: () => heldPlace(insideOption(from)),
    each: () => heldPlace(eachOf(from)),
    declares: (key, length) =>
      typeof key === 'symbol'
        ? entry?.whole === true || declaresKey(entry, key)
        : entry?.finish === undefined ||
          entry.child === undefined ||
          entry.child(`${key}`, length) !== undefined,
    reads: key => declaresKey(entry, key),
    child: (key, length) => heldPlace(childOf(from, key, length)),
  }
}
