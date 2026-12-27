/**
 * The Schema a term's record was made by. `rec.make` lists its fields and says nothing of how a
 * Schema holds them; a place that declares nothing cannot say it either, so the write that would
 * store the record there asks here, and refuses (`ops/passedOn.ts`). A rewrite moves it to the node
 * it gives, as it does a note.
 */
import type { SchemaAST } from 'effect'
import type { Node } from './nodeTree.js'

const makers = new WeakMap<Node, SchemaAST.AST>() // state: the Schema each made record was given, read when a term that writes it is built; it dies with the node

/** `node`, a value made for `ast`. */
export const noteMade = (node: Node, ast: SchemaAST.AST): Node => {
  makers.set(node, ast)
  return node
}

/** The Schema `node` was made by, where a builder said one. */
export const madeBy = (node: Node): SchemaAST.AST | undefined => makers.get(node)
