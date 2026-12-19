/**
 * A write's target as a stored path (`Path.Segment`s): what the `Written`
 * stage and the observed step name as the place a refusal is at.
 */
import { Option } from 'effect'
import { isHeldList } from './pathStore.js'
import { append, isArray, matches } from './platform.js'
import { priorAt } from './stateCopy.js'
import { Segment } from './storedPath.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const toNumber = Number // at load

/**
 * `target` as a stored path of `candidate`: a held list's row by its key, an
 * array's element by its position. A value the caller built is read only by
 * its own data properties (`priorAt`), so naming a place refused for its
 * getter does not run it.
 */
export const storedPlace = (
  candidate: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = candidate
  for (let place = 0; place < target.length; place++) {
    const name = target[place]!
    if (isHeldList(current)) {
      // held list's method: a `Keyed`'s, frozen, or a caller's, run only to name a refused place
      const row = matches(ARRAY_INDEX, name) ? current.at(toNumber(name)) : Option.none()
      const value = Option.getOrUndefined(row)
      append(
        at,
        Segment.Key({
          key:
            typeof value === 'object' && value !== null
              ? (value as Record<string, unknown>)[current.keyField]
              : name,
        }),
      )
      current = value
    } else if (isArray(current)) {
      append(at, Segment.Index({ index: toNumber(name) }))
      current = priorAt(current, name)
    } else {
      append(at, Segment.Field({ name }))
      current = priorAt(current, name)
    }
  }
  return at
}
