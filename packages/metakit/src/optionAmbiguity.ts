/** Whether a plain value at a Schema position could be either a stored Option or its neighbour. */
import { SchemaAST } from 'effect'
import { containsOption, flatUnion, keyOmitted } from './absenceShape.js'
import { namedByEffect } from './checkIdentity.js'
import { madeCollection } from './collectionOrigin.js'
import { create, find, objectProto, some } from './platform.js'
import { typeAdmits } from './typeAdmits.js'

const ProxyOf = Proxy // at load

/** What a parser may not ask of a value it is to be shown to refuse for its class alone. */
const refusesUnread = (ast: SchemaAST.Declaration, proto: object | null): boolean => {
  let read = false
  const asked = (key: PropertyKey): void => {
    if (key === '_tag' || key === 'value') read = true
  }
  const plain = new ProxyOf(create(proto), {
    get: (_, key) => asked(key),
    has: (_, key) => {
      asked(key)
      return false
    },
    getOwnPropertyDescriptor: (_, key) => {
      asked(key)
      return undefined
    },
    ownKeys: () => {
      read = true
      return []
    },
  })
  try {
    return !typeAdmits(ast)(plain) && !read
  } catch {
    return false
  }
}

/**
 * Whether `ast` is one of Effect's own classes of value, `Schema.Date` among
 * them, whose parser refuses a plain object without reading a tag or a value
 * of it. Such a parser refuses every plain Some and None, whatever they hold.
 * Its name alone shows nothing, since anyone can write it on a parser of their
 * own; a parser with no such name is never run.
 */
const refusesPlain = (ast: SchemaAST.Declaration): boolean =>
  namedByEffect(ast) && refusesUnread(ast, objectProto) && refusesUnread(ast, null)

// A refinement can narrow a declaration. Its annotations alone cannot prove
// that the underlying parser excludes a plain Some or None.
const opaque = (member: SchemaAST.AST): boolean => {
  if (SchemaAST.isVoid(member)) return true
  if (!SchemaAST.isDeclaration(member) || containsOption(member)) return false
  return !madeCollection(member) && !refusesPlain(member)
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
