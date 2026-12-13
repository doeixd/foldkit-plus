/**
 * The places the lowered whole check (`loweredWritten.ts`) names in a state
 * a lowered step left: a write's target as a stored path, and whether one
 * place is inside another. It imports nothing of Effect.
 */
import type { Segment } from './loweredBase.js'
import { tableRead } from './loweredWrittenTable.js'
import { priorAt } from './stateCopy.js'

/** `target` as a stored path of `state`: a keyed row by its key, an array's element by its position. */
export const storedPlace = (
  state: unknown,
  target: ReadonlyArray<string>,
): ReadonlyArray<Segment> => {
  const at: Array<Segment> = []
  let current = state
  for (const name of target) {
    const table = tableRead(current)
    if (table !== undefined) {
      const row = table.rows()[Number(name)]
      at.push({ _tag: 'Key', key: priorAt(row, String(table.keyField)) })
      current = row
    } else if (Array.isArray(current)) {
      at.push({ _tag: 'Index', index: Number(name) })
      current = priorAt(current, name)
    } else {
      at.push({ _tag: 'Field', name })
      current = priorAt(current, name)
    }
  }
  return at
}

const nameOf = (segment: Segment): string => {
  switch (segment._tag) {
    case 'Field':
      return String(segment.name)
    case 'Index':
      return String(segment.index)
    case 'Key':
      return String(segment.key)
  }
}

/** Whether `path` begins with `prefix`, its segments compared by what they name. */
export const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length && prefix.every((segment, i) => nameOf(segment) === nameOf(path[i]!))
