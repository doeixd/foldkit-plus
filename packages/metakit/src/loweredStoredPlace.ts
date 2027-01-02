/**
 * A target's stored path in a lowered state (a keyed row by its key, an
 * array's element by its position) and prefix matching over stored paths.
 * Kept apart from `loweredPlaces.ts` so a flat page keeps no multi-owner
 * traversal code. It imports nothing of Effect.
 */
import type { Segment } from './loweredBase.js'
import { tableRead } from './loweredWrittenTable.js'
import { append, asText, every, isArray } from './platform.js'
import { priorAt, readOr } from './stateCopy.js'

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
export const storedPlace = (
  state: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (let each = 0; each < target.length; each++) {
    const name = target[each]!
    const table = readOr(() => tableRead(current), undefined)
    if (table !== undefined) {
      const row = table.rows()[+name]
      append(at, { _tag: 'Key', key: priorAt(row, asText(table.keyField)) })
      current = row
    } else if (readOr(() => isArray(current), false)) {
      append(at, { _tag: 'Index', index: +name })
      current = priorAt(current, name)
    } else {
      append(at, { _tag: 'Field', name })
      current = priorAt(current, name)
    }
  }
  return at
}

const nameOf = (segment: Segment): string => {
  switch (segment._tag) {
    case 'Field':
      return asText(segment.name)
    case 'Index':
      return asText(segment.index)
    case 'Key':
      return asText(segment.key)
  }
}

/** Whether `path` begins with `prefix`, its segments compared by what they name. */
export const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length &&
  every(prefix, (segment, at) => nameOf(segment) === nameOf(path[at]!))
