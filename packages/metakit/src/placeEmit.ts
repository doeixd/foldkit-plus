import { Option, Result } from 'effect'
import { illTyped, isRefusal } from './nodeOps.js'
import { NothingStood } from './placeBefore.js'
import type { EmitDestination } from './transitionDestination.js'
import { holdWrite } from './writeHoldRun.js'

// Only the evaluator's record enters placement. A caller-supplied value must first
// pass through the step's snapshot and evaluation, as for the value of a write.
export const placeEmit = ({ hold, test }: EmitDestination, value: unknown): unknown => {
  if (isRefusal(value)) return value
  const plan = Option.getOrUndefined(hold)?.writeHolds
  const placed = holdWrite(value, NothingStood, undefined, plan)
  if (isRefusal(placed)) return placed
  const checked = test(undefined, placed)
  return Result.isSuccess(checked)
    ? checked.success
    : illTyped('emit', 'a record of the declared Schema', placed)
}
