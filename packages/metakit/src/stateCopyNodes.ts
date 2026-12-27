/**
 * The type nodes the Effect side's copy (`stateCopyForms.ts`) is guided by
 * at a place, and the kinds a module that makes values of its own registers
 * a copy for (a keyed list, by `keyedList.ts`), so a page whose state holds
 * none carries none of their code.
 */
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

const structs = facts<Nodes, ReadonlyArray<SchemaAST.Objects>>() // state: the structs among a place's type nodes, asked of every row; dies with them

export const structsOf = (nodes: Nodes): ReadonlyArray<SchemaAST.Objects> => {
  let found = structs.get(nodes)
  if (found === undefined) structs.set(nodes, (found = filter(nodes, SchemaAST.isObjects)))
  return found
}

const roots = facts<SchemaAST.AST, Nodes>() // state: the type nodes of one declaration, made once

/** `flat` of one declaration, which every copy of a row starts from. */
export const rootOf = (ast: SchemaAST.AST): Nodes => {
  let found = roots.get(ast)
  if (found === undefined) roots.set(ast, (found = flat([ast])))
  return found
}

const declarations = facts<Nodes, ReadonlyArray<SchemaAST.Declaration>>() // state: the declarations among a place's type nodes, asked of every value; dies with them

export const declarationsOf = (nodes: Nodes): ReadonlyArray<SchemaAST.Declaration> => {
  let found = declarations.get(nodes)
  if (found === undefined) declarations.set(nodes, (found = filter(nodes, SchemaAST.isDeclaration)))
  return found
}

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
