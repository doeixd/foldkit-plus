/**
 * Regions: the stored positions inside a Block where other Blocks are placed.
 *
 * A Region is not a Mixins Slot. A Slot is a rendered element that Style or
 * Behavior attaches to; a Region is a place in the Document. A Renderer draws a
 * Region's children into whichever element it chooses.
 */
import type { Content } from './content.js'
import * as RegionMembers from './regionMembers.js'

export interface Region {
  readonly _tag: 'Region'
  readonly cardinality: 'one' | 'many'
  /** The Content a child must provide one of. */
  readonly accepts: ReadonlyArray<Content>
  /** The fewest children it may hold. */
  readonly min: number
  /** The most children it may hold; `Infinity` for no limit. */
  readonly max: number
}

export { RegionMembers as Region }

/** How many children a Region takes, in words: `exactly 1`, `0 to 3`, `at least 1`. */
export const bounds = (region: Region): string =>
  region.min === region.max
    ? `exactly ${region.min}`
    : region.max === Infinity
      ? region.min === 0
        ? 'any number'
        : `at least ${region.min}`
      : `${region.min} to ${region.max}`
