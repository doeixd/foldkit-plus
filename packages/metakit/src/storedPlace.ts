/**
 * A write's target as a stored path (`Path.Segment`s): what the `Written`
 * stage and the observed step name as the place a refusal is at.
 */
import { Option } from 'effect'
import { isHeldList } from './pathStore.js'
import { Segment } from './storedPath.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** `target` as a stored path of `candidate`: a held list's row by its key, an array's element by its position. */
export const storedPlace = (
  candidate: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = candidate
  for (const name of target) {
    if (isHeldList(current)) {
      const row = ARRAY_INDEX.test(name) ? current.at(Number(name)) : Option.none()
      const value = Option.getOrUndefined(row)
      at.push(
        Segment.Key({
          key:
            typeof value === 'object' && value !== null
              ? (value as Record<string, unknown>)[current.keyField]
              : name,
        }),
      )
      current = value
    } else if (Array.isArray(current)) {
      at.push(Segment.Index({ index: Number(name) }))
      current = current[Number(name)]
    } else {
      at.push(Segment.Field({ name }))
      current =
        typeof current === 'object' && current !== null
          ? (current as Record<string, unknown>)[name]
          : undefined
    }
  }
  return at
}
