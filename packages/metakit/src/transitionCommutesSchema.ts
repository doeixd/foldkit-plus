/** The Schema walks `Transition.commutes` reads: a node's type side, its parts, and what it checks. */
import { Option, SchemaAST } from 'effect'
import { checksBeyondKind } from './passes/shapeSchema.js'
import * as Path from './path.js'

/** `ast`'s type side past unchecked suspensions and `Option`s. */
export const unwrapped = (ast: SchemaAST.AST): SchemaAST.AST => {
  let node = SchemaAST.toType(ast)
  for (;;) {
    if ((node.checks ?? []).length > 0) return node
    if (SchemaAST.isSuspend(node)) {
      node = SchemaAST.toType(node.thunk())
      continue
    }
    const inner = Path.optionInner(node)
    if (Option.isNone(inner)) return node
    node = SchemaAST.toType(inner.value)
  }
}

/** The list a held form (a keyed list, a declared set) holds its items in; none for any other declaration. */
const heldListOf = (ast: SchemaAST.Declaration): Option.Option<SchemaAST.Arrays> =>
  Option.orElse(
    Option.map(Path.keyedListOf(ast), ({ list }) => list),
    () => Option.map(Path.setListOf(ast), ({ list }) => list),
  )

const nonKeyedCheck = (checks: SchemaAST.AST['checks']): boolean =>
  (checks ?? []).some(check => !Path.isKeyedCheckId(check.annotations?.representation?.id))

/**
 * Whether a node's own check can read more than one place under it: its own
 * filters (other than a number's kind, which an integer `add` keeps), a
 * union's choice of member, an index signature, a held list's own rules (its
 * keys aside, which a write that would repeat one refuses before this stage),
 * or a declaration MetaKit cannot see into.
 */
export const checksAcross = (ast: SchemaAST.AST): boolean => {
  if (SchemaAST.isDeclaration(ast)) {
    return Option.match(heldListOf(ast), {
      onNone: () => true,
      onSome: list => nonKeyedCheck(ast.checks) || nonKeyedCheck(list.checks),
    })
  }
  return (
    SchemaAST.isUnion(ast) ||
    (SchemaAST.isObjects(ast) && ast.indexSignatures.length > 0) ||
    checksBeyondKind(ast)
  )
}

/** The nodes `ast` holds its parts under: fields, positions, a held list's items. */
const partsOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  if (SchemaAST.isObjects(ast)) return ast.propertySignatures.map(property => property.type)
  if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest]
  if (SchemaAST.isDeclaration(ast)) {
    return Option.match(heldListOf(ast), { onNone: () => [], onSome: partsOf })
  }
  return []
}

/** The node of `ast` at `segment`, where the walk knows it: a field, or an item of a list of one kind. */
export const childOf = (ast: SchemaAST.AST, segment: string): Option.Option<SchemaAST.AST> => {
  if (SchemaAST.isObjects(ast)) {
    return Option.fromNullishOr(ast.propertySignatures.find(p => p.name === segment)?.type)
  }
  const list = SchemaAST.isDeclaration(ast) ? Option.getOrUndefined(heldListOf(ast)) : ast
  if (
    list !== undefined &&
    SchemaAST.isArrays(list) &&
    list.rest.length === 1 &&
    list.elements.length === 0
  ) {
    return Option.some(list.rest[0]!)
  }
  return Option.none()
}

/** Whether any node of the tree under `ast` checks across places (`checksAcross`). */
export const checkedWithin = (
  ast: SchemaAST.AST,
  seen: Set<SchemaAST.AST> = new Set(),
): boolean => {
  const node = unwrapped(ast)
  if (seen.has(node)) return false
  seen.add(node)
  return checksAcross(node) || partsOf(node).some(part => checkedWithin(part, seen))
}
