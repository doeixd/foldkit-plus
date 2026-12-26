import { Option, SchemaAST } from 'effect'
import { propertyOf, unwrapSuspend } from './schemaAdmits.js'
import type { VariantTag } from './transitionShape.js'

/** A union of structs, each declaring the field `tag` as a literal of its own. */
export interface Tagged {
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  /** Each member's tag, in the members' order. */
  readonly tags: ReadonlyArray<VariantTag>
}

export const literalTagOf = (ast: SchemaAST.AST): Option.Option<VariantTag> => {
  // A suspended literal may be required inside a field whose key can be omitted.
  if (SchemaAST.isOptional(ast)) return Option.none()
  const current = unwrapSuspend(ast)
  if (!SchemaAST.isLiteral(current)) return Option.none()
  const v = current.literal
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? Option.some(v)
    : Option.none()
}

export const tagsOfStructs = (structs: ReadonlyArray<SchemaAST.Objects>): Option.Option<Tagged> => {
  const [first] = structs
  if (first === undefined || structs.length < 2) {
    return Option.none()
  }
  const names = first.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )
  const ordered = names.includes('_tag') ? ['_tag', ...names.filter(n => n !== '_tag')] : names
  for (const tag of ordered) {
    const tags = structs.flatMap(member =>
      Option.toArray(Option.flatMap(propertyOf(member, tag), prop => literalTagOf(prop.type))),
    )
    if (tags.length === structs.length && new Set(tags).size === tags.length) {
      return Option.some({ members: structs, tag, tags })
    }
  }
  return Option.none()
}
