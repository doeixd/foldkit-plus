import type { OwnShape } from './plainOption.js'
import { hasOwn, isInteger, same, seen } from './platform.js'
import { positionOf } from './stateCopyMarks.js'

export const BAD_LENGTH = 'an array whose length cannot be read'
export const INCONSISTENT_INDEX = 'an array whose own keys disagree with its index descriptors'

export interface ArrayLayout {
  readonly size: PropertyDescriptor
  readonly length: number
  readonly keys: ReadonlyArray<PropertyKey>
  readonly extra: PropertyKey | undefined
  /** The length of the dense prefix. Visit it before refusing the first missing key. */
  readonly end: number
}

/**
 * Reflect.ownKeys returns unique keys, including the array's nonconfigurable length.
 * Count valid indices instead of trusting the claimed length as a loop bound.
 * Only an incomplete list needs an index to locate its first gap.
 */
export const arrayLayout = (
  value: ReadonlyArray<unknown>,
  shape: OwnShape,
): ArrayLayout | undefined => {
  const size = shape.descriptor(value, 'length')
  if (size === undefined || !hasOwn(size, 'value')) return undefined
  const length: unknown = size.value
  if (
    typeof length !== 'number' ||
    !isInteger(length) ||
    length < 0 ||
    length > 0xffff_ffff ||
    same(length, -0)
  )
    return undefined
  const keys = shape.ownKeys(value)
  let extra: PropertyKey | undefined
  let count = 0
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (key === 'length') continue
    const index = positionOf(key)
    if (index === undefined || index >= length) extra ??= key
    else count++
  }
  let end = count
  if (count < length) {
    const present = seen()
    for (let i = 0; i < keys.length; i++) present.add(keys[i])
    for (let i = 0; i < count; i++) {
      if (!present.has(`${i}`)) {
        end = i
        break
      }
    }
  }
  return { size, length, keys, extra, end }
}

/** A union can only rank a complete list. A sparse length is never a loop bound. */
export const denseLayout = (
  value: ReadonlyArray<unknown>,
  shape: OwnShape,
): ArrayLayout | undefined => {
  const layout = arrayLayout(value, shape)
  return layout !== undefined && layout.end === layout.length && layout.extra === undefined
    ? layout
    : undefined
}
