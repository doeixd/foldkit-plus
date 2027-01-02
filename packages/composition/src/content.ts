/**
 * Content capabilities: what a Block is, as far as where it may be placed.
 *
 * A Region accepts Blocks by the Content they provide, not by name, so a Region
 * written today accepts a Block written next year. Each capability is a value,
 * compared by identity: two libraries that both define `Pricing` define two
 * capabilities, and neither's Regions accept the other's Blocks by accident.
 */
import * as ContentMembers from './contentMembers.js'

export interface Content<Name extends string = string> {
  readonly _tag: 'Content'
  readonly name: Name
}

export { ContentMembers as Content }

/** Whether a Block that provides `provided` may go where `accepted` is accepted. */
export const accepts = (
  accepted: ReadonlyArray<Content>,
  provided: ReadonlyArray<Content>,
): boolean => provided.some(content => accepted.includes(content))
