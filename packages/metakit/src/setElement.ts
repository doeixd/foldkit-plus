/** What a set a Schema declares holds, by `Sets.of` or as Effect declares one, asked without refusing either. */
import { Option, SchemaAST } from 'effect'
import { declaredSetInfoOf } from './collectionOrigin.js'
import { heldKindOf } from './heldKind.js'

/**
 * The element of a set, by `Sets.of` or as Effect declares one: for a walk over a whole
 * Schema, since a record may hold a set of the second kind, which `setListOf` refuses.
 */
export const setElementOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const made = declaredSetInfoOf(ast)
  if (made !== undefined) return Option.some(made.element)
  return heldKindOf(ast) === 'Set' ? Option.fromNullishOr(ast.typeParameters[0]) : Option.none()
}
