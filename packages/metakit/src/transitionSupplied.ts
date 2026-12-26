/** Whether a step needs values its caller supplies: one answer for every host that has none to give. */
import { ownTransition } from './transitionMade.js'
import type { Transition } from './transitionShape.js'
import type { Check } from './valueCheck.js'

/** Whether a check asks for nothing: a struct with no field, index signature or check of its own. */
const asksNothing = (check: Check): boolean => check._tag === 'Struct' && check.fields.length === 0

/**
 * Whether `transition` declares supplied values, which a host that supplies
 * none cannot run it without. False only where that is certain: it declares
 * none, or a struct with no fields. A supplied Schema of any other kind counts,
 * and so does what a definition loaded without its Schemas recorded.
 */
export const declaresSupplied = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition<State, Input, Emit, Supplied, InputServices>,
): boolean => ownTransition(transition).accepts.supplied.some(check => !asksNothing(check))
