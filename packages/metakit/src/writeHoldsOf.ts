/**
 * Where a value written at a target of the state holds a keyed list, read
 * once from the state Schema when a transition is assembled, so the step
 * (`writeHolds.ts`) holds a list written there by its key and reads no Schema.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { keyedFromRows } from './keyedList.js'
import { declaredKeyOfAst } from './ops/arrKeyed.js'
import { present } from './schemaAdmits.js'
import { taggedUnion } from './variantWrite.js'
import type { Holds } from './writeHolds.js'

const unwrap = (ast: SchemaAST.AST): SchemaAST.AST => (SchemaAST.isSuspend(ast) ? ast.thunk() : ast)

const fieldsOf = (member: SchemaAST.Objects): Option.Option<Holds> => {
  const fields = member.propertySignatures.flatMap(property =>
    typeof property.name === 'string'
      ? Option.toArray(
          Option.map(holdsAt(property.type), holds => [property.name as string, holds] as const),
        )
      : [],
  )
  return fields.length === 0 ? Option.none() : Option.some({ _tag: 'Fields', fields })
}

/** Where a value of `ast` holds keyed lists; none where it holds none, or only inside an `Option` or a plain list. */
const holdsAt = (ast: SchemaAST.AST): Option.Option<Holds> => {
  if (absenceOf(ast).isOption) return Option.none()
  const key = declaredKeyOfAst(ast)
  if (Option.isSome(key)) {
    const field = key.value
    return Option.some({ _tag: 'Keyed', keyed: rows => keyedFromRows(field, rows) })
  }
  const members = present(unwrap(ast)).map(unwrap)
  const structs = members.filter(SchemaAST.isObjects)
  if (structs.length === 0 || structs.length !== members.length) return Option.none()
  if (structs.length === 1) return fieldsOf(structs[0]!)
  return Option.flatMap(taggedUnion(structs), ({ tag, tags, members: variants }) => {
    const held = variants.flatMap((member, index) =>
      Option.toArray(Option.map(fieldsOf(member), holds => [tags[index]!, holds] as const)),
    )
    return held.length === 0 ? Option.none() : Option.some({ _tag: 'Variants', tag, members: held })
  })
}

/** The Schema at `target` below the state Schema `state`; none where the Schema does not say. */
const astAt = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<SchemaAST.AST> => {
  let ast = state
  for (const segment of target) {
    const declaring = present(unwrap(ast))
      .map(unwrap)
      .filter(SchemaAST.isObjects)
      .flatMap(member => member.propertySignatures.filter(property => property.name === segment))
    const types = new Set(declaring.map(property => property.type))
    const [only] = types
    if (only === undefined || types.size > 1) return Option.none()
    ast = only
  }
  return Option.some(ast)
}

/** Where a value written at `target` of a state of Schema `state` holds keyed lists. */
export const holdsOf = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
): Option.Option<Holds> =>
  Option.flatMap(
    Option.flatMap(state, ast => astAt(ast, target)),
    holdsAt,
  )
