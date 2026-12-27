/**
 * Which Schemas the whole check (`wholeCheck.ts`) can walk, asked once where
 * a Schema is bound, so a step never holds one whose decoded form it cannot
 * read.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { keyedListOf, setListOf } from './pathSchema.js'
import { concat, map, marks } from './platform.js'
import { priorAt } from './stateCopy.js'
import { mapOf, redactedInner } from './wholeCheckForms.js'
import { classFields } from './classFields.js'

/**
 * Why the whole check cannot walk `ast`, where it cannot: a declaration with
 * type parameters other than MetaKit's held forms, an `Option`, a
 * `Schema.Redacted`, a `Schema.ReadonlyMap` or `Schema.HashMap`, or a
 * `Schema.Class`, since a retained Schema node cannot show what its callback
 * validated. A Schema that holds one is declined where it is bound.
 */
export const unwalkable = (ast: SchemaAST.AST): Option.Option<string> =>
  decodedProblem(SchemaAST.toType(ast), node => {
    if (!SchemaAST.isDeclaration(node) || node.typeParameters.length === 0) return Option.none()
    const name = priorAt(node.annotations, 'identifier')
    return Option.some(
      `holds a declaration${typeof name === 'string' ? ` (${name})` : ''} whose parameters the whole check cannot walk`,
    )
  })

/** Visit the decoded form a copy can enter, including the insides of maps and classes.
 * Check each struct and any declaration whose members the copy cannot inspect. */
export const decodedProblem = (
  type: SchemaAST.AST,
  inspect: (node: SchemaAST.Objects | SchemaAST.Declaration) => Option.Option<string>,
): Option.Option<string> => {
  const seen = marks()
  const visit = (node: SchemaAST.AST): Option.Option<string> => {
    if (seen.has(node)) return Option.none()
    seen.add(node)
    if (SchemaAST.isSuspend(node)) return visit(node.thunk())
    if (SchemaAST.isDeclaration(node)) {
      const keyed = keyedListOf(node)
      if (Option.isSome(keyed)) return visit(keyed.value.list)
      const set = setListOf(node)
      if (Option.isSome(set)) return visit(set.value.element)
      const map = mapOf(node)
      if (Option.isSome(map)) {
        return Option.orElse(visit(map.value.key), () => visit(map.value.value))
      }
      const inner = optionInner(node)
      if (Option.isSome(inner)) return visit(inner.value)
      const hidden = redactedInner(node)
      if (Option.isSome(hidden)) return visit(hidden.value)
      const fields = classFields(node)
      if (Option.isSome(fields)) return visit(fields.value)
      return inspect(node)
    }
    if (SchemaAST.isObjects(node)) {
      const problem = inspect(node)
      if (Option.isSome(problem)) return problem
    }
    const children: ReadonlyArray<SchemaAST.AST> = SchemaAST.isObjects(node)
      ? concat(
          map(node.propertySignatures, p => p.type),
          map(node.indexSignatures, s => s.type),
        )
      : SchemaAST.isArrays(node)
        ? concat(node.elements, node.rest)
        : SchemaAST.isUnion(node)
          ? node.types
          : []
    for (let at = 0; at < children.length; at++) {
      const found = visit(children[at]!)
      if (Option.isSome(found)) return found
    }
    return Option.none()
  }
  return visit(type)
}
