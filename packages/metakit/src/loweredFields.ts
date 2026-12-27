/**
 * What a write is given of a record a step moves, where the place's guide has
 * records of scalars alone (`compileGiven.ts` asks that) and the step has
 * checked the value whole. A checked record is the page's own copy, so of what
 * the read of a guide refuses (`loweredPlaced.ts`) only two keys of one text
 * can still be met, and nothing is left to open, to order or to choose. The
 * rest is the walk `moved` ends in, `termText`, told the fields the guide names;
 * `test/moved-fields.test.ts` holds the two to one answer.
 */
import type { PlaceEntry, PlacedBy, PlaceRef } from './logicalGuide.js'
import { read, withTextRead } from './loweredBase.js'
import { Refusal } from './loweredRefusal.js'
import type { OwnShape } from './plainOption.js'
import { find } from './platform.js'
import { SAME_TEXT, wellFormed } from './portable.js'
import type { HeldPlace } from './termText.js'
import type { TestAsData } from './valueAdmits.js'

type Entry = PlaceEntry<TestAsData>

/** Whether two keys of `value` are one text: the read of a guide refuses them, declared or not. */
const refuseSameText = (value: object, shape: OwnShape): void => {
  const keys = shape.ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (typeof key !== 'string' || wellFormed(key) === key) continue
    for (let other = 0; other < keys.length; other++) {
      const beside = keys[other]!
      if (other !== at && typeof beside === 'string' && wellFormed(beside) === wellFormed(key))
        throw new Refusal('unsupported', 'path', SAME_TEXT)
    }
  }
}

const placeAt = (guide: ReadonlyArray<Entry>, ref: PlaceRef | undefined): HeldPlace => {
  const entry = typeof ref === 'number' ? guide[ref] : undefined
  const fieldAt = (key: PropertyKey): PlaceRef | undefined => {
    if (entry === undefined || entry._tag !== 'Record') return undefined
    return find(entry.fields, field => field[0] === key)?.[1]
  }
  const place: HeldPlace = {
    of: (value, shape) => {
      refuseSameText(value, shape)
      return place
    },
    // A record of scalars holds no Option, no set and no list.
    inside: () => place,
    each: () => place,
    declares: key => fieldAt(key) !== undefined,
    reads: () => false,
    child: key => placeAt(guide, fieldAt(key)),
  }
  return place
}

/** `value`, a record of a checked state or input, as a place read as its own is stores it. */
export const movedFields = (value: unknown, { guide, at }: PlacedBy<TestAsData>): unknown =>
  typeof value === 'object' && value !== null
    ? withTextRead(value, undefined, placeAt(guide, at))
    : read(value)
