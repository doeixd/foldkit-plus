/**
 * What the solver may say of a read from the place it names. It holds one
 * variable for each place a Schema describes, which is the value held there; a
 * read that evaluation converts (`enterRead`) can give another.
 */
import { Option } from 'effect'
import { formsAsDeclared, heldRead } from '../abstract/readers.js'
import { keptLogically, opensOnce, readsLogically } from '../logicalSchema.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import { readName } from './lowerTypes.js'
import type { PathInfo, Shape } from './shape.js'

/** Whether `path`, a read of `info`'s place, gives the value held there. */
const givesHeld = (shape: Shape, path: Node.PathNode, info: PathInfo): boolean =>
  path.forms.terminal === 'logical'
    ? keptLogically(info.declared)
    : formsAsDeclared(path, segments => {
        const at = shape.paths.get(Path.format(segments))
        // A storage read opens an Option at every level, and the declared one once.
        if (at !== undefined) return opensOnce(at.declared) ? Option.some(at.declared) : undefined
        // Above every slice stands the record that holds them.
        const inside = segments.some((_, end) =>
          shape.paths.has(Path.format(segments.slice(0, end))),
        )
        return inside ? undefined : Option.none()
      })

/** The place `path` reads the held value of: none where no Schema describes it, or the read gives another value. */
export const heldAt = (shape: Shape, path: Node.PathNode): PathInfo | undefined => {
  const info = shape.paths.get(readName(path))
  return info !== undefined && givesHeld(shape, path, info) ? info : undefined
}

/** The solver's name for what `path` gives: the place's for the value held there, the read's own for any other. */
export const valueName = (shape: Shape, path: Node.PathNode): string =>
  heldAt(shape, path) === undefined ? `read:${readName(path)}${Node.termKey(path)}` : readName(path)

/** Whether a read of a described place that gives another value than the one held there can be refused. */
export const mayRefuse = (shape: Shape, path: Node.PathNode): boolean => {
  const info = shape.paths.get(readName(path))
  return info !== undefined && !(path.forms.terminal === 'logical' && readsLogically(info.declared))
}

/** Operators that ask nothing of what is inside the value they are given. */
const INSIDE_UNREAD: ReadonlySet<string> = new Set(['null.isNull', 'arr.count'])

/** `node`, an operand of `id`, as a read of the held value where `id` answers the same of both. */
export const asHeld = (shape: Shape, id: string, node: Node.Node): Node.Node => {
  if (!INSIDE_UNREAD.has(id) || !Node.$is('Path')(node) || node.bound !== undefined) return node
  const info = shape.paths.get(readName(node))
  return info !== undefined &&
    node.forms.terminal === 'logical' &&
    readsLogically(info.declared) &&
    opensOnce(info.declared)
    ? heldRead(node.segments)
    : node
}
