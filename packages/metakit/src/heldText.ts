/**
 * A stored value given as it is held but for its text: what a term reads of a part no reader
 * converts, and what of a value a term reads as it is held at all.
 */
import { heldPlace } from './heldPlace.js'
import type { Guided } from './logicalGuide.js'
import { tableRows } from './loweredTable.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { canonicalMembers } from './nodeOrder.js'
import type { OwnShape } from './plainOption.js'
import { every, listOf } from './platform.js'
import type { HolderParts } from './stateCopyMarks.js'
import { termText } from './termText.js'

/** What the parts of a table and of a set are to a term. Members with no order among them stand as they are. */
export const HOLDERS: HolderParts = {
  rows: tableRows,
  inOrder: members => {
    const list = canonicalMembers(listOf(members))
    return list === undefined || every(list, (member, at) => member === members[at])
  },
}

/**
 * `value` with its text and its keys well formed, its numbers as `numberRead` gives them, and every
 * other part as it is held. With a `guide`, a key its place does not declare is left out.
 */
export const withTextRead = (
  value: object,
  shape?: OwnShape,
  numberRead?: (value: number) => number,
  guide?: Guided,
): unknown => {
  try {
    return termText(
      value,
      detail => {
        throw new Refusal({ reason: 'unsupported', at: 'path', detail })
      },
      shape,
      numberRead,
      guide === undefined ? undefined : heldPlace(guide),
    )
  } catch (error) {
    return isRefusal(error)
      ? error
      : new Refusal({ reason: 'unsupported', at: 'path', detail: 'a value whose reading throws' })
  }
}
