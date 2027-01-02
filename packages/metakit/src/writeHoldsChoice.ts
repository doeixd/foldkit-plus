/** `storeChoice.ts` in a step: the place is read by its Schema (`readWhole`), and asked by what the whole check says of it, with no parser. */
import { SchemaAST } from 'effect'
import { declaresNothing } from './declaresNothing.js'
import { directHeld } from './directHeld.js'
import { toLogicalValue } from './logicalDomain.js'
import { readApart } from './logicalGuide.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { same } from './nodeText.js'
import { keptGuides } from './keptSchemas.js'
import { readWhole } from './readBySchema.js'
import { storeChoice, type StoreChosen } from './storeChoice.js'
import { takesHeld } from './wholeWalk.js'

/** The choice for a place that holds one of `members`. */
export const storeChosen = (
  members: ReadonlyArray<SchemaAST.AST>,
): { readonly takes: ReadonlyArray<(value: unknown) => boolean>; readonly store: StoreChosen } => {
  const place = new SchemaAST.Union(members)
  const alternatives = members.map(member => {
    const type = SchemaAST.toType(member)
    return { any: declaresNothing(member), admits: (value: unknown) => takesHeld(type, value) }
  })
  const store = storeChoice(alternatives, {
    guide: () => keptGuides.get(place),
    meant: value => toLogicalValue(value, 'path', { allowNonFinite: true }),
    read: stored => readWhole(place, stored),
    isRefusal,
    apart: () => new Refusal({ reason: 'unsupported', at: 'path', detail: readApart() }),
    same,
  })
  const direct = directHeld(members)
  return {
    takes: alternatives.map(({ admits }) => admits),
    store:
      direct === undefined ? store : (value, hold) => (direct(value) ? value : store(value, hold)),
  }
}
