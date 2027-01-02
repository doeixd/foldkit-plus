/** The field struct of a `Schema.Class`: a leaf, so that what names a Schema asks without what reads one. */
import { Option, SchemaAST } from 'effect'
import { ownValue } from './collectionOrigin.js'

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
export const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ownValue(ast.annotations, '~constructor') !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()
