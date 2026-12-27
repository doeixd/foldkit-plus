import { Option, SchemaAST } from 'effect'
import { append, seen } from './platform.js'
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

/** The literal each of `structs` declares at `tag`, in their order: none where one declares no literal, or two the same. */
const tagsAt = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  tag: string,
): Option.Option<ReadonlyArray<VariantTag>> => {
  const tags: Array<VariantTag> = []
  const taken = seen()
  for (let at = 0; at < structs.length; at++) {
    const own = Option.flatMap(propertyOf(structs[at]!, tag), prop => literalTagOf(prop.type))
    if (Option.isNone(own) || taken.has(own.value)) return Option.none()
    taken.add(own.value)
    append(tags, own.value)
  }
  return Option.some(tags)
}

export const tagsOfStructs = (structs: ReadonlyArray<SchemaAST.Objects>): Option.Option<Tagged> => {
  const first = structs[0]
  if (first === undefined || structs.length < 2) return Option.none()
  const taggedBy = (tag: string): Option.Option<Tagged> =>
    Option.map(tagsAt(structs, tag), tags => ({ members: structs, tag, tags }))
  // `_tag` goes before every other field, wherever it is declared.
  let found = taggedBy('_tag')
  for (let at = 0; at < first.propertySignatures.length && Option.isNone(found); at++) {
    const { name } = first.propertySignatures[at]!
    if (typeof name === 'string') found = taggedBy(name)
  }
  return found
}
