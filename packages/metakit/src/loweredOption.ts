/**
 * How a lowered step's runtime knows an Effect value without importing Effect:
 * by the type id Effect's own guard tests, read along the prototype chain by
 * own keys, so a proxy's `has` trap and a getter never run. One place for the
 * lowered readers (`loweredBase`, `loweredCopy`, `loweredObservedTable`).
 */
import { descriptorOf, hasOwn, ownKeys, protoOf } from './platform.js'

/** Whether `value`, or an object on its prototype chain, has `id` as an own key. */
export const carries = (value: object, id: string): boolean => {
  for (let at: object | null = value; at !== null; at = protoOf(at)) if (hasOwn(at, id)) return true
  return false
}

/** Whether `value` carries the type id Effect's `Option.isOption` tests. */
export const isEffectOption = (value: object): boolean => carries(value, '~effect/Option')

/** What a `Some` holds, where its only own property is its data `value`, as the Effect side reads one; `undefined` otherwise (a `None`). */
export const heldBy = (value: object): { readonly value: unknown } | undefined => {
  const keys = ownKeys(value)
  const descriptor = descriptorOf(value, 'value')
  return keys.length === 1 && descriptor !== undefined && hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : undefined
}
