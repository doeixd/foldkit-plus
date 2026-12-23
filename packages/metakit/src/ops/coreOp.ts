/**
 * What makes a core operator: evaluation runs an operator's functions only
 * where this copy of the package made it (`made.ts`), so a copy of one that
 * holds another `evaluate` answers for nothing.
 */
import { made } from '../made.js'
import type { Op } from '../nodeOps.js'
import { freeze } from '../platform.js'

/** `value` with every record and list in it frozen; for a value written in this package, which holds itself nowhere. */
const fixed = <A>(value: A): A => {
  if (Object(value) === value) Object.values(value as object).forEach(fixed)
  return freeze(value)
}

/** The core operator `op` declares, frozen to its depth and recorded as one this copy made. */
export const coreOp = <O extends Op>(op: O): O => {
  Object.values(op).forEach(fixed)
  return made('op', op)
}
