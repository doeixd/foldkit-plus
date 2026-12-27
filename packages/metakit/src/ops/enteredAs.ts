/**
 * What a `value.as` gives evaluation: the value read again, as a reading. It
 * is made of what the first read was made of, not of what that read gave: a
 * `Some` of nothing is null once read, and a write would store a none for it.
 */
import { shapeOnce } from '../copyWalk.js'
import type { Guided } from '../logicalGuide.js'
import { same } from '../nodeText.js'
import { enter, isReading } from '../placeReading.js'

/** How a place is read: by a value read once already, or by one still as it is held. */
export interface AsGuides {
  readonly again: Guided
  readonly held: Guided
}

/**
 * `value`, which reads as `opened` and once more as `entered`, as a reading by the second place.
 * Where the second read changes nothing it is the first reading still: a term whose write there would
 * lose what the first place held is refused where it is built.
 */
export const enteredAs = (
  value: unknown,
  opened: unknown,
  entered: unknown,
  { again, held }: AsGuides,
): unknown => {
  if (entered === opened) return value
  if (!isReading(value)) return enter(opened, again, shapeOnce())
  const second = value.by(held)
  // The second place's checks are asked of a value read, so of the one held they may choose otherwise.
  if (isReading(second) && same(second.whole(), entered)) return second
  const made = enter(opened, again, shapeOnce())
  return isReading(made) && isReading(second) ? made.beside(second) : made
}
