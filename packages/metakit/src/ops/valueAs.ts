/**
 * `value.as`: a value of a term, read as the place it is put in declares it.
 * Composing functions, migrations or policies puts a term where a read was,
 * and the read's Schema says which fields it gives; the term's value may hold
 * others. `replaceReads.ts` alone builds this call, and only where the term is
 * not known to give those fields and no more (`enter.ts`).
 */
import { toLogicalValue } from '../logicalDomain.js'
import * as Node from '../node.js'
import { guidedBy, guidedHeld, isAsPlace } from '../placeGuided.js'
import { coreOp, screensNone } from './coreOp.js'
import type { AsGuides } from './enteredAs.js'

/** The operator, which also gives evaluation the guides of the place, to hold the value as a reading of it. */
interface AsOp extends Node.Op<'value.as'> {
  readonly guidesOf: (place: unknown) => AsGuides | undefined
}

/**
 * `value.as(value, place)`: `value` with the fields `place` declares and no
 * other, null for one it lacks, at every depth; null for null. Refused where
 * `value` is of another kind than the place, or no alternative of a union
 * there is for it. Evaluation's own reader does it, so what a function gives
 * composed is what it gives run.
 */
export const asOp: AsOp = /* @__PURE__ */ coreOp<AsOp>({
  id: 'value.as',
  returns: 'operand',
  nulls: 'strict',
  givesNull: 'ifAnyOperand',
  screens: screensNone,
  evaluate: ([value, place]) =>
    isAsPlace(place)
      ? toLogicalValue(value, 'value.as', { guide: guidedBy(place), allowNonFinite: true })
      : Node.illTyped('value.as', 'the guide of a place', place),
  guidesOf: place =>
    isAsPlace(place) ? { again: guidedBy(place), held: guidedHeld(place) } : undefined,
  properties: {},
})
