/** What a compiled migration stores of the value its term gave (`loweredForms.ts`), on a page's own stored values. */
import {
  storeCarried,
  type CarriedHolding,
  type CarriedMark,
  type CarriedPlace,
} from './loweredForms.js'
import { ABSENT, tableRows } from './loweredBase.js'
import { optionOf } from './loweredOption.js'

/** `hold` or `holdKeyed`, as the target's plan needs. */
type Hold<Plan> = (
  value: unknown,
  plan: Plan,
  state?: unknown,
  target?: ReadonlyArray<string>,
) => unknown

const open = (value: unknown): unknown => {
  const option = optionOf(value)
  const held = option === undefined ? value : option.read === 'some' ? option.held : null
  return tableRows(held) ?? held
}

/**
 * `built` as `plan` stores it, a place of `env` it carries keeping the form of
 * absence it held where the target admits it, as `Migration.run` stores it.
 */
export const carry = <Plan>(
  hold: Hold<Plan>,
  toOption: (value: unknown) => unknown,
  built: unknown,
  plan: Plan,
  mark: CarriedMark,
  places: ReadonlyArray<CarriedPlace<Plan>>,
  env: unknown,
): unknown => {
  const holding: CarriedHolding<Plan> = {
    open,
    inOption: toOption,
    leftOut: ABSENT,
    anew: value => hold(value, plan),
    again: value => hold(value, plan, value, []),
    hold: (value, place, holder, key) => hold(value, place.plan, holder, [key]),
  }
  return storeCarried(built, mark, places, env, holding)
}
