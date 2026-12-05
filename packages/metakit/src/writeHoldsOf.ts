/**
 * Where a value written at a target of the state holds a keyed list, read
 * once from the state Schema when a transition is assembled, so the step
 * holds a list written there by its key (`writeHolds.ts`) and reads no
 * Schema. `Arr.keyed`'s declaration carries this module in its annotation,
 * and `transitionAssemble` calls what a state's keyed list carries, so a
 * transition over a state with no keyed list loads none of it.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'
import type { VariantTag } from './transitionShape.js'
import { hold, type Holds, type WriteHolds } from './writeHolds.js'

/**
 * The members of `ast` that can hold a keyed list: its structs and
 * declarations, through a union; a null or a scalar beside them holds none,
 * and `hold` leaves any value that is not a record as it is.
 */
const members = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const at = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isUnion(at)) return at.types.flatMap(members)
  return SchemaAST.isObjects(at) || SchemaAST.isDeclaration(at) ? [at] : []
}

/** The key field and the function `Arr.keyed` annotates its declaration with, which holds rows by that key. */
const keyedOf = (ast: SchemaAST.AST): Option.Option<Holds> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const keyed: unknown = ast.annotations?.[KEYED_ANNOTATION_KEY]
  return typeof keyed === 'object' &&
    keyed !== null &&
    'rows' in keyed &&
    'field' in keyed &&
    typeof keyed.field === 'string'
    ? Option.some({
        _tag: 'Keyed',
        field: keyed.field,
        // cast: `Arr.keyed` stores the function that holds its rows by their key here
        keyed: keyed.rows as (rows: ReadonlyArray<unknown>) => unknown,
      })
    : Option.none()
}

const literalOf = (property: SchemaAST.PropertySignature): Option.Option<VariantTag> =>
  SchemaAST.isLiteral(property.type) &&
  (typeof property.type.literal === 'string' ||
    typeof property.type.literal === 'number' ||
    typeof property.type.literal === 'boolean')
    ? Option.some(property.type.literal)
    : Option.none()

/** The field that tells `structs` apart, each holding its own literal there, `_tag` first. */
const tagOf = (structs: ReadonlyArray<SchemaAST.Objects>): Option.Option<string> => {
  const names = structs[0]!.propertySignatures.flatMap(property =>
    typeof property.name === 'string' ? [property.name] : [],
  )
  const ordered = names.includes('_tag') ? ['_tag', ...names.filter(n => n !== '_tag')] : names
  return Option.fromUndefinedOr(
    ordered.find(name => {
      const tags = structs.flatMap(member =>
        member.propertySignatures.flatMap(property =>
          property.name === name ? Option.toArray(literalOf(property)) : [],
        ),
      )
      return tags.length === structs.length && new Set(tags).size === tags.length
    }),
  )
}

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
  if (Option.isSome(optionInner(ast))) return Option.none()
  const present = members(ast)
  const [only] = present
  if (present.length === 1) {
    const keyed = keyedOf(only!)
    if (Option.isSome(keyed)) return keyed
  }
  const structs = present.filter(SchemaAST.isObjects)
  if (structs.length === 0) return Option.none()
  if (structs.length === 1) return fieldsOf(structs[0]!)
  return Option.flatMap(tagOf(structs), tag => {
    const held = structs.flatMap(member =>
      Option.toArray(
        Option.flatMap(
          Option.fromUndefinedOr(member.propertySignatures.find(property => property.name === tag)),
          literalOf,
        ).pipe(
          Option.flatMap(value => Option.map(fieldsOf(member), holds => [value, holds] as const)),
        ),
      ),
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
    const declaring = members(ast)
      .filter(SchemaAST.isObjects)
      .flatMap(member => member.propertySignatures.filter(property => property.name === segment))
    const types = new Set(declaring.map(property => property.type))
    const [only] = types
    if (only === undefined || types.size > 1) return Option.none()
    ast = only
  }
  return Option.some(ast)
}

/**
 * What the step does to a value written at `target` of a state of Schema
 * `state`: hold each list where a keyed list is declared by its key. None
 * where no keyed list is declared there. The empty target gives where the
 * whole state holds keyed lists.
 */
export const holdsOf = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Option.Option<WriteHolds> =>
  Option.map(Option.flatMap(astAt(state, target), holdsAt), plan => ({
    plan,
    hold: (value: unknown) => hold(value, plan),
  }))
