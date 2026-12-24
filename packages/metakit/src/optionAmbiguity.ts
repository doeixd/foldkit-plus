/** Whether a plain value at a Schema position could be either a stored Option or its neighbour. */
import { SchemaAST } from 'effect'
import { containsOption, flatUnion, keyOmitted } from './absenceShape.js'
import { keyedDeclarations } from './keySelection.js'
import { setDeclarations } from './pathSchemaLists.js'
import { find, some } from './platform.js'

// A refinement can narrow a declaration. Its annotations alone cannot prove
// that the underlying parser excludes a plain Some or None.
const opaque = (member: SchemaAST.AST): boolean => {
  if (SchemaAST.isVoid(member)) return true
  if (!SchemaAST.isDeclaration(member) || containsOption(member)) return false
  const { run } = member
  return keyedDeclarations.get(run) === undefined && !setDeclarations.has(run)
}

const tagAdmitsOption = (ast: SchemaAST.AST): boolean =>
  some(
    flatUnion(ast),
    member =>
      opaque(member) ||
      SchemaAST.isString(member) ||
      SchemaAST.isUnknown(member) ||
      SchemaAST.isAny(member) ||
      SchemaAST.isTemplateLiteral(member) ||
      (SchemaAST.isLiteral(member) && (member.literal === 'None' || member.literal === 'Some')) ||
      (SchemaAST.isEnum(member) &&
        some(member.enums, pair => pair[1] === 'None' || pair[1] === 'Some')),
  )

/** An Effect Option also has an _id. Its plain codec leaves that key out. */
export const requiresOutsideOption = (ast: SchemaAST.Objects, form: 'plain' | 'effect'): boolean =>
  some(
    ast.propertySignatures,
    prop =>
      prop.name !== '_tag' &&
      prop.name !== 'value' &&
      (form === 'plain' || (typeof prop.name === 'string' && prop.name !== '_id')) &&
      !keyOmitted(prop.type),
  )

const structAdmitsOptionTag = (ast: SchemaAST.Objects): boolean => {
  const tag = find(ast.propertySignatures, prop => prop.name === '_tag')
  if (tag !== undefined) return tagAdmitsOption(tag.type)
  // Schema.is permits extra properties, including an undeclared _tag.
  return ast.indexSignatures.length > 0 || !requiresOutsideOption(ast, 'plain')
}

/** Why a reader cannot decide whether to open an Option at one of these alternatives. */
export const optionAmbiguity = (asts: ReadonlyArray<SchemaAST.AST>): string | undefined => {
  if (!some(asts, containsOption)) return undefined
  const admits = (test: (member: SchemaAST.AST) => boolean) =>
    some(asts, ast => some(flatUnion(ast), test))
  if (admits(member => SchemaAST.isObjects(member) && structAdmitsOptionTag(member)))
    return 'a union mixing Option with a struct tagged Some or None'
  if (admits(member => SchemaAST.isUnknown(member) || SchemaAST.isAny(member)))
    return 'a union mixing Option with Unknown or Any'
  if (admits(member => SchemaAST.isObjectKeyword(member) || opaque(member)))
    return 'a union mixing Option with a value whose shape is unknown'
  return undefined
}
