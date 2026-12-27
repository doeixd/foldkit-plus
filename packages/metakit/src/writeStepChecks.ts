/**
 * The checks a step makes of one write before it stores it, each giving the
 * detail of the `Unwritable` refusal it finds: `Transition.step` and
 * `Machine.each`'s row patch both run these, in the kernel's write order
 * (`writeStepOrder.ts`), so a row and a state refuse a write alike.
 */
import { matchesTag } from './portable.js'
import { Option, Result } from 'effect'
import { isEffectOption } from './effectValue.js'
import { formatValue } from './ops/format.js'
import { format, readAt } from './pathStore.js'
import { openedFor } from './openedFor.js'
import { indexWhere } from './listItems.js'
import { asJson, hasOwn, sliced, some } from './platform.js'
import type { TagWrite, VariantWrite } from './transitionShape.js'

/** The tag the union at `at` holds in `before`; none where the union holds no value, which `missingParentProblem` refuses. */
const heldTag = (before: unknown, { at, tag }: TagWrite): Option.Option<unknown> =>
  Option.flatMap(readAt(at, before), union =>
    union === null || union === undefined
      ? Option.none()
      : Option.some(
          typeof union === 'object' && hasOwn(union, tag)
            ? (union as Readonly<Record<string, unknown>>)[tag]
            : undefined,
        ),
  )

/**
 * Why `value` cannot be written to `target` under a union whose member, in
 * the state `before` the step, does not declare the field written, or to the
 * tag where it is not the tag held (`variantChecks`). A union that holds no
 * value is left to `missingParentProblem`, which refuses that too.
 */
export const variantProblem = (
  before: unknown,
  value: unknown,
  walked: Result.Result<VariantWrite, string>,
): Option.Option<string> => {
  if (Result.isFailure(walked)) return Option.some(walked.failure)
  const { checks, tagWrite } = walked.success
  if (Option.isSome(tagWrite)) {
    const held = heldTag(before, tagWrite.value)
    if (Option.isSome(held) && !matchesTag(held.value, value)) {
      return Option.some(
        `changes the variant of "${format(tagWrite.value.at)}" from ${formatValue(held.value)} to ${formatValue(openedFor(value))}: write the whole value`,
      )
    }
  }
  for (let each = 0; each < checks.length; each++) {
    const check = checks[each]!
    const { at, allowed } = check
    const held = heldTag(before, check)
    if (Option.isNone(held)) continue
    const variant = held.value
    if (some(allowed, tag => matchesTag(tag, variant))) continue
    let names = ''
    for (let tag = 0; tag < allowed.length; tag++)
      names += `${tag > 0 ? ', ' : ''}${asJson(allowed[tag])}`
    const owners =
      allowed.length === 0
        ? 'a field of no variant'
        : `a field of the variant${allowed.length > 1 ? 's' : ''} ${names} only`
    return Option.some(
      `is ${owners}, and "${format(at)}" holds the variant ${asJson(variant)}: write the whole value`,
    )
  }
  return Option.none()
}

/** Why `target` cannot be written under an `Option` the state holds above it: the Option must be replaced whole. */
export const insideOptionProblem = (
  state: unknown,
  target: ReadonlyArray<string>,
): Option.Option<string> => {
  const inside = indexWhere(sliced(target, 0, target.length - 1), (_, index) =>
    Option.exists(readAt(sliced(target, 0, index + 1), state), held => isEffectOption(held)),
  )
  return inside === -1
    ? Option.none()
    : Option.some(
        `is inside the Option at "${format(sliced(target, 0, inside + 1))}": write the whole value`,
      )
}

/** Why `target` cannot be written under a null or absent parent: the parent must be replaced whole. */
export const missingParentProblem = (
  state: unknown,
  target: ReadonlyArray<string>,
): Option.Option<string> => {
  const missing = indexWhere(sliced(target, 0, target.length - 1), (_, index) => {
    const held = readAt(sliced(target, 0, index + 1), state)
    return Option.isNone(held) || held.value === null || held.value === undefined
  })
  return missing === -1
    ? Option.none()
    : Option.some(
        `is under "${format(sliced(target, 0, missing + 1))}", which holds no value: write the whole value`,
      )
}
