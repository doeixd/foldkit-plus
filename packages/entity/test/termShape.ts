import { Node, Path } from '@doeixd/metakit'
import type { Ordering } from '../src/index.js'

/**
 * An ordering as plain data, its expressions as their metakit keys: two
 * orderings built apart are equal exactly when their shapes are, which
 * `toEqual` cannot say of the nodes inside them.
 */
export const shapeOf = (ordering: Ordering) =>
  ordering._tag === 'Term'
    ? { ...ordering, expr: Node.key(Path.nodeOf(ordering.expr)) }
    : {
        ...ordering,
        sort: Node.key(Path.nodeOf(ordering.sort)),
        choices: Object.fromEntries(
          Object.entries(ordering.choices).map(([name, expr]) => [
            name,
            Node.key(Path.nodeOf(expr)),
          ]),
        ),
      }

export const shapesOf = (orderings: ReadonlyArray<Ordering>) => orderings.map(shapeOf)
