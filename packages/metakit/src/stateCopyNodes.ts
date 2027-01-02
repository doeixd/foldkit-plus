/**
 * The type nodes the Effect side's copy (`stateCopyForms.ts`) is guided by
 * at a place, and the kinds a module that makes values of its own registers
 * a copy for (a keyed list, by `keyedList.ts`), so a page whose state holds
 * none carries none of their code.
 */
import { memoized } from './memoized.js'
import { SchemaAST } from 'effect'
import { add, facts, filter, includes, scratch } from './platform.js'
import type { Copy, Copying } from './stateCopy.js'
import { unwrap } from './wholeCheckPath.js'

/** The type nodes a place may hold a value of: a union's members, each past any suspension. */
export type Nodes = ArrayLike<SchemaAST.AST>

export const NONE: Nodes = []

export const flat = (asts: ArrayLike<SchemaAST.AST>): Nodes => {
  const out = scratch<SchemaAST.AST>()
  const visit = (ast: SchemaAST.AST): void => {
    const node = unwrap(ast)
    if (SchemaAST.isUnion(node)) {
      for (let at = 0; at < node.types.length; at++) visit(node.types[at]!)
    } else if (!includes(out, node)) add(out, node)
  }
  for (let at = 0; at < asts.length; at++) visit(asts[at]!)
  return out
}

// Each index lives as long as the immutable nodes guiding the copy.
export const structsOf = /* @__PURE__ */ memoized((nodes: Nodes) =>
  filter(nodes, SchemaAST.isObjects),
)
export const rootOf = /* @__PURE__ */ memoized((ast: SchemaAST.AST) => flat([ast]))
export const declarationsOf = /* @__PURE__ */ memoized((nodes: Nodes) =>
  filter(nodes, SchemaAST.isDeclaration),
)

/** A copy of a value of a kind its module registers, under the type nodes of its place. */
export type KindCopy = (
  nodes: Nodes,
  value: object,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
) => unknown

/** The copies of kinds a module registers, by the prototype its values hold; each registered once, when its module loads. */
export const kindCopiers = facts<object, KindCopy>() // state: grows as modules load; a prototype's copy never changes
