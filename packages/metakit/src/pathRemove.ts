/**
 * A key taken out of a stored value, copied along the spine: how a step
 * stores the `Absent` an opaque write or a hold plan leaves (`transitionStep.ts`).
 */
import { Option } from 'effect'
import { isRefusal } from './nodeOps.js'
import { isHeldList, rowAtSegment } from './pathStore.js'
import { concat, isArray, isInteger, put, sliced } from './platform.js'

/** `current` without the key at `target` from `index` on, copied along the spine; the parent checks found every parent holds a record. */
export const removeAt = (
  current: unknown,
  target: ReadonlyArray<string>,
  index: number,
): unknown => {
  const key = target[index]!
  if (isHeldList(current)) {
    const row = rowAtSegment(current, key)
    if (Option.isNone(row)) return current
    const idx = +key
    // held list's method: a `Keyed`'s, frozen, or a caller's, whose answer the `Written` stage's
    // copy refuses (it rebuilds only a `Keyed`)
    const rows = current.toArray()
    const next =
      index === target.length - 1
        ? current.rebuild(concat(sliced(rows, 0, idx), sliced(rows, idx + 1))) // held list's method
        : current.setAt(idx, removeAt(row.value, target, index + 1)) // held list's method
    if (isRefusal(next)) throw next
    return next
  }
  const record = current as Readonly<Record<string, unknown>>
  if (index === target.length - 1) {
    if (isArray(current)) {
      const idx = +key
      return isInteger(idx) && idx >= 0 && idx < current.length
        ? concat(sliced(current, 0, idx), sliced(current, idx + 1))
        : current
    }
    // An object spread copies own enumerable data and calls no built-in a caller can replace.
    const rest: Record<string, unknown> = { ...record }
    delete rest[key]
    return rest
  }
  const child = removeAt(record[key], target, index + 1)
  if (isArray(current)) {
    const next = sliced(current, 0)
    put(next, +key, child)
    return next
  }
  return { ...record, [key]: child }
}
