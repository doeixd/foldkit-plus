/**
 * The wire's domain: what an observed write carries and
 * `Machine.applyObserved` gives back exactly. A JSON value (null, a boolean,
 * a number, text, an array, a plain object) anywhere; a keyed list, a
 * declared set or an `Option` only where the state Schema's observed plan
 * holds one, since only the plan revives them. A `Date`, a `Map`, a class
 * instance, a `Redacted`, a bigint, a symbol or a function is outside it:
 * JSON turns each into something else, or throws, after the step succeeded.
 */
import { Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import { optionInnerPlan, planMayBeOption } from './loweredObservedTable.js'
import { isHeldList } from './pathStore.js'
import { Segment } from './storedPath.js'
import {
  type LivePlan,
  bySignature,
  resolveVariantPlan,
  rowPlanOf,
  stepPlan,
} from './transitionObservePlan.js'
import { isPlainRecord } from './transitionObserveSchema.js'

/** `plan`, or the member of a union plan, that holds a value of `tag`'s form. */
export const holding = <Tag extends 'Keyed' | 'KeyedStructured' | 'Set'>(
  plan: LivePlan | undefined,
  tags: ReadonlyArray<Tag>,
): Extract<LivePlan, { readonly _tag: Tag }> | undefined => {
  const found = (each: LivePlan): each is Extract<LivePlan, { readonly _tag: Tag }> =>
    (tags as ReadonlyArray<string>).includes(each._tag)
  if (plan === undefined || found(plan)) return plan
  switch (plan._tag) {
    case 'Union':
      return plan.members.find(found)
    case 'Keyed':
    case 'KeyedStructured':
    case 'Set':
    case 'Option':
    case 'Array':
    case 'Tuple':
    case 'Fields':
    case 'Variants':
      return undefined
    default:
      return plan satisfies never
  }
}

const below = (
  segment: Segment,
  inner: Option.Option<ReadonlyArray<Segment>>,
): Option.Option<ReadonlyArray<Segment>> => Option.map(inner, at => [segment, ...at])

const outside: Option.Option<ReadonlyArray<Segment>> = Option.some([])

/**
 * The first place under `value` outside the wire's domain, with `plan` the
 * observed plan at `value`'s place; none where all of it is inside. A record's
 * keys are named as runtime keys, so no field name or key reaches a reason.
 */
export const outsideWire = (
  value: unknown,
  plan: LivePlan | undefined,
): Option.Option<ReadonlyArray<Segment>> => {
  switch (typeof value) {
    case 'string':
    case 'boolean':
    case 'number':
    case 'undefined':
      return Option.none()
    case 'object':
      if (value === null) return Option.none()
      break
    default:
      return outside
  }
  if (isEffectOption(value)) {
    if (!planMayBeOption(plan)) return outside
    return Option.isNone(value) ? Option.none() : outsideWire(value.value, optionInnerPlan(plan))
  }
  // A value an `Option` plan holds without its `Option` (a nullable field) is read by the inner plan.
  const resolved = resolveVariantPlan(optionInnerPlan(plan), value)
  if (isHeldList(value)) {
    const list = holding(resolved, ['Keyed', 'KeyedStructured'])
    if (list === undefined) return outside
    const row = rowPlanOf(list)
    for (const each of value.toArray()) {
      const found = outsideWire(each, row)
      if (Option.isSome(found)) {
        const key = isPlainRecord(each) ? each[value.keyField] : undefined
        return below(Segment.Key({ key }), found)
      }
    }
    return Option.none()
  }
  if (value instanceof Set) {
    const set = holding(resolved, ['Set'])
    if (set === undefined) return outside
    let index = 0
    for (const element of value) {
      const found = outsideWire(element, set.element)
      if (Option.isSome(found)) return below(Segment.Index({ index }), found)
      index++
    }
    return Option.none()
  }
  if (Array.isArray(value)) {
    for (const [index, element] of value.entries()) {
      const found = outsideWire(element, stepPlan(resolved, value, String(index), bySignature))
      if (Option.isSome(found)) return below(Segment.Index({ index }), found)
    }
    return Option.none()
  }
  if (isPlainRecord(value)) {
    for (const key of Object.keys(value)) {
      const found = outsideWire(value[key], stepPlan(resolved, value, key, bySignature))
      if (Option.isSome(found)) return below(Segment.Key({ key }), found)
    }
    return Option.none()
  }
  return outside
}
