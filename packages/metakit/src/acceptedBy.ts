/**
 * What a list of checks (`Transition.accepts`) asks of one value. A leaf
 * outside the kernel, so the step and every other reader ask it one way.
 */
import { Option } from 'effect'
import { every, freeze, hasOwn, isArray, put } from './platform.js'
import { admits, Check, type CheckOf } from './valueCheck.js'

/** Whether `value` is one every one of `checks` admits. */
export const admittedBy = (checks: ReadonlyArray<Check>, value: unknown): boolean =>
  every(checks, check => admits(check, value))

/**
 * What a caller lists of the checks a value owes, each item an object read once
 * and given as `copy` makes it; none where `given` is no list, or one with a
 * hole or an item that is no object. No list is not a list of none: read as one,
 * it would admit every value.
 */
export const listed = <A>(
  given: unknown,
  copy: (item: object, at: number) => A,
): Option.Option<ReadonlyArray<A>> => {
  if (!isArray(given)) return Option.none()
  const list: ReadonlyArray<unknown> = given
  const out: Array<A> = []
  const { length } = list
  for (let at = 0; at < length; at++) {
    const item = hasOwn(list, at) ? list[at] : undefined
    if (typeof item !== 'object' || item === null) return Option.none()
    put(out, at, copy(item, at))
  }
  return Option.some(freeze(out))
}

/** The checks a value is copied under, in order: with none kept it is still read once, as any value. */
export const copiedUnder = <Test>(
  checks: ReadonlyArray<CheckOf<Test>>,
): ReadonlyArray<CheckOf<Test>> => (checks.length === 0 ? [Check.Anything()] : checks)
