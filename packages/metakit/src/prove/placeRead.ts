/**
 * What the solver may say of a read from the place it names. It holds one
 * variable for each place a Schema describes, which is the value held there; a
 * read that evaluation converts (`enterRead`) can give another.
 */
import { Option } from 'effect'
import { declaredUnder, formsAsDeclared, heldRead, INSIDE_UNREAD } from '../abstract/readers.js'
import { opensOnce, readsLogically } from '../logicalSchema.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import { endsAsPlace, storesAsPlace, outsideAsPlace } from '../readsPlace.js'
import { readName } from './lowerTypes.js'
import type { PathInfo, Shape } from './shape.js'

/** Whether `path` takes each position above its end in the form declared there. */
const reachesAsDeclared = (shape: Shape, path: Node.PathNode): boolean =>
  formsAsDeclared(path, segments => {
    // The nearest place above that a Schema describes says what is declared under it.
    for (let end = segments.length; end >= 0; end--) {
      const above = shape.paths.get(Path.format(segments.slice(0, end)))
      if (above === undefined) continue
      const declared = declaredUnder(above.declared, segments.slice(end))
      // A storage read opens an Option at every level, and the declared one once.
      return declared !== undefined && opensOnce(declared) ? Option.some(declared) : undefined
    }
    // Above every slice stands the record that holds them.
    return Option.none()
  })

/** The read of the place at `segments` by the Schema `shape` holds it by, as a goal of the prover's own names it. */
export const placeAt = (shape: Shape, segments: ReadonlyArray<string>): Node.PathNode =>
  heldRead(segments, Option.fromUndefinedOr(shape.paths.get(Path.format(segments))?.declared))

/** The place `path` reads the held value of: none where no Schema describes it, or the read gives another value. */
export const heldAt = (shape: Shape, path: Node.PathNode): PathInfo | undefined => {
  const info = shape.paths.get(readName(path))
  return info !== undefined && endsAsPlace(path, info.declared) && reachesAsDeclared(shape, path)
    ? info
    : undefined
}

/** The place whose held value a write of `path` stores again: none where it stores another. */
export const storedAt = (shape: Shape, path: Node.PathNode): PathInfo | undefined => {
  const info = shape.paths.get(readName(path))
  return info !== undefined && storesAsPlace(path, info.declared) && reachesAsDeclared(shape, path)
    ? info
    : undefined
}

/** The solver's name for what `path` gives: the place's for the value held there, the read's own for any other. */
export const valueName = (shape: Shape, path: Node.PathNode): string =>
  heldAt(shape, path) === undefined ? `read:${readName(path)}${Node.termKey(path)}` : readName(path)

/** Whether a read of a described place that gives another value than the one held there can be refused. */
export const mayRefuse = (shape: Shape, path: Node.PathNode): boolean => {
  const info = shape.paths.get(readName(path))
  return info !== undefined && !(path.forms.terminal === 'logical' && readsLogically(info.declared))
}

/**
 * `node`, an operand of `id`, as a read of the held value where `id` answers the same of
 * both.
 */
export const asHeld = (shape: Shape, id: string, node: Node.Node): Node.Node => {
  if (!INSIDE_UNREAD.has(id) || !Node.$is('Path')(node) || node.bound !== undefined) return node
  const info = shape.paths.get(readName(node))
  return info !== undefined && outsideAsPlace(node, info.declared) && reachesAsDeclared(shape, node)
    ? heldRead(node.segments, Option.some(info.declared))
    : node
}
