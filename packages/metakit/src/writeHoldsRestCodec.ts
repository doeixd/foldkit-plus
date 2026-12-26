/**
 * An artifact can describe which index signatures hold which values.
 * Only the receiver's matched Schema can supply their key tests.
 */
import { Option } from 'effect'
import { dataOf, ownKeys } from './platform.js'
import { isPlainRecord } from './writeHoldRun.js'
import type { HoldPlan, HoldPlanDescriptor, RestDescriptor, RestPlans } from './writeHolds.js'
import { noRest } from './writeHoldsShape.js'

type Rest = Extract<HoldPlanDescriptor, { readonly _tag: 'Fields' }>['rest']

/** A single plan for every key keeps its original descriptor, never a singleton list. */
export const validateRest = (
  raw: unknown,
  validate: (raw: unknown) => Option.Option<HoldPlanDescriptor>,
): Option.Option<Rest> => {
  if (raw === null) return Option.some(null)
  if (!Array.isArray(raw)) return validate(raw)
  if (raw.length === 0 || ownKeys(raw).length !== raw.length + 1) return Option.none()
  const signatures: Array<RestDescriptor> = []
  for (let at = 0; at < raw.length; at++) {
    const each = dataOf(raw, at)
    if (!isPlainRecord(each) || ownKeys(each).length !== 2 || Object.keys(each).length !== 2)
      return Option.none()
    const keys = dataOf(each, 'keys')
    if (keys !== null && typeof keys !== 'string') return Option.none()
    const inner = dataOf(each, 'plan')
    if (inner === null) {
      signatures.push({ keys, plan: null })
      continue
    }
    if (raw.length === 1 && keys === null) return Option.none()
    const plan = validate(inner)
    if (Option.isNone(plan)) return Option.none()
    signatures.push({ keys, plan: plan.value })
  }
  return Option.some(signatures)
}

const bySignature = (rest: Rest): rest is ReadonlyArray<RestDescriptor> => Array.isArray(rest)

/** Hydration without the receiver's plan cannot recover the key tests from their names. */
export const hydrateRest = (
  rest: Rest,
  hydrate: (desc: HoldPlanDescriptor) => Option.Option<HoldPlan>,
): Option.Option<RestPlans> => {
  if (rest === null) return Option.some(noRest)
  if (bySignature(rest)) return Option.none()
  return Option.map(hydrate(rest), plan => ({
    signatures: [{ keys: Option.none(), plan: Option.some(plan) }],
    at: key => (typeof key === 'string' ? Option.some(plan) : undefined),
  }))
}
