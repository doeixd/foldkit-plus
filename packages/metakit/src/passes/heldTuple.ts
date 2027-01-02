/** Positional row bindings used only when a lowering writes a tuple scan. */
import { Option, type SchemaAST } from 'effect'
import { positionalList } from '../listElement.js'
import type * as Node from '../node.js'
import { tupleBody } from '../ops/tupleBody.js'
import type { Places } from './heldAsts.js'

type Read = (node: Node.Node) => Node.Node

/** Prefix in order, the repeating place (empty for a fixed tuple), then suffix counted from the end. */
export interface TupleLayout {
  readonly prefix: number
  readonly tail: number
  readonly callbacks: <A>(build: (read: Read, places: Places) => A) => ReadonlyArray<A>
}

/** Equal places share one specialized body, even when a tuple names the same Schema many times. */
export const tupleLayout = (ast: SchemaAST.AST, binder: Node.Binder): Option.Option<TupleLayout> =>
  Option.map(positionalList(ast), ({ elements, rest }) => {
    const slots = [...elements, rest[0], ...rest.slice(1).reverse()]
    const callbacks = <A>(build: (read: Read, places: Places) => A) => {
      const known = new Map<SchemaAST.AST, A>()
      return slots.map(place => {
        if (place === undefined) return build(node => node, [])
        if (!known.has(place)) known.set(place, build(tupleBody(binder, place), [place]))
        return known.get(place)!
      })
    }
    return { prefix: elements.length, tail: slots.length - elements.length - 1, callbacks }
  })
