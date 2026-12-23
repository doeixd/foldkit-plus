/**
 * How a Schema place reads for a hold plan (`writeHoldsOf.ts`): its tagged
 * union's members and tags, the inner of its `Option`, the members that are
 * not absence, and the type of its undeclared keys. The plan's own questions,
 * asked of the Schema alone.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner, membersDroppingChecks } from './absenceShape.js'
import { propertyOf, unwrapSuspend } from './schemaAdmits.js'
import type { VariantTag } from './transitionShape.js'

const literalTagOf = (ast: SchemaAST.AST): Option.Option<VariantTag> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isOptional(current) || !SchemaAST.isLiteral(current)) return Option.none()
  const v = current.literal
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? Option.some(v)
    : Option.none()
}

export const taggedUnion = (
  structs: ReadonlyArray<SchemaAST.Objects>,
): Option.Option<{
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  readonly tags: ReadonlyArray<VariantTag>
}> => {
  const [first] = structs
  if (
    first === undefined ||
    structs.length < 2 ||
    structs.some(member => member.indexSignatures.length > 0)
  ) {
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

/** The inner AST where `ast` declares an `Option` (directly, via `optionalKey`, `optional`, or `NullOr`). */
export const optionTargetInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  const direct = optionInner(current)
  if (Option.isSome(direct)) return direct
  if (SchemaAST.isUnion(current)) {
    const nonEmpty = current.types.filter(member => membersDroppingChecks(member).length > 0)
    if (nonEmpty.length === 1) return optionTargetInner(nonEmpty[0]!)
  }
  return Option.none()
}

/** Non-nullish members of `ast` without unwrapping `Option` declarations. */
export const nonNullMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const current = unwrapSuspend(ast)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(nonNullMembers)
  return membersDroppingChecks(current).length > 0 ? [current] : []
}

export const indexRestType = (member: SchemaAST.Objects): Option.Option<SchemaAST.AST> => {
  const types = member.indexSignatures
    .filter(sig => !SchemaAST.isSymbol(unwrapSuspend(sig.parameter)))
    .map(sig => sig.type)
  if (types.length === 0) return Option.none()
  return Option.some(types.length === 1 ? types[0]! : new SchemaAST.Union(types))
}
