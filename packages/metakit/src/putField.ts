import { Absent } from './absent.js'

/**
 * `row` with `kept`, the stored form of a write of `field`, put there as a
 * step's own write puts it: the key left out for `Absent` (an opaque write's
 * deletion, and what a hold plan leaves out for a null), and `row` itself
 * where the field holds it already. Every fold that writes a row (a patch,
 * `Machine.each`'s) puts its fields here, so none stores the mark as a value. `copied` is `row` as an
 * earlier field of the write left it, which is written in place.
 */
export const putField = (
  row: Readonly<Record<string, unknown>>,
  copied: Record<string, unknown> | undefined,
  field: string,
  kept: unknown,
): Record<string, unknown> | undefined => {
  const owned = Object.hasOwn(row, field)
  if (kept === Absent ? !owned : owned && Object.is(row[field], kept)) return copied
  const next = copied ?? { ...row }
  if (kept === Absent) {
    delete next[field]
    return next
  }
  Object.defineProperty(next, field, {
    value: kept,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return next
}
