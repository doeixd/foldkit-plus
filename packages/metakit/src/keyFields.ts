import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { keyDeclarationOfAst } from './keyDeclaration.js'

/**
 * Every key field declared by `Arr.keyed` across any `Option`, `Suspend`, or
 * union member of `ast`, or `Option.none()` where a member's Schema does not
 * rule out an unknown keyed list (`Schema.Unknown`, untyped declaration).
 */
export const keyFieldsOfAst = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): Option.Option<ReadonlyArray<string>> => {
  let current = ast
  const nextSeen = new Set(seen)
  while (SchemaAST.isSuspend(current)) {
    if (nextSeen.has(current)) return Option.some([])
    nextSeen.add(current)
    current = current.thunk()
  }
  const inner = optionInner(current)
  if (Option.isSome(inner)) return keyFieldsOfAst(inner.value, nextSeen)
  if (SchemaAST.isNull(current) || SchemaAST.isUndefined(current)) return Option.some([])
  if (SchemaAST.isUnion(current)) {
    const collected = new Set<string>()
    for (const member of current.types) {
      const fields = keyFieldsOfAst(member, nextSeen)
      if (Option.isNone(fields)) return Option.none()
      for (const field of fields.value) collected.add(field)
    }
    return Option.some(Array.from(collected))
  }
  const declared = keyDeclarationOfAst(current)
  if (declared !== undefined) {
    return Option.some(declared.structured?.fields ?? [declared.field])
  }
  if (SchemaAST.isArrays(current)) return Option.some([])
  return Option.none()
}
