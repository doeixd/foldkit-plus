/**
 * A write under a union of structs: the field it writes may belong to some
 * members only, and the step refuses it unless the member the state holds
 * there declares it, and a write of the tag alone refuses unless it keeps
 * the variant (`docs/semantics.md`, "Writing under a union"). Each reader
 * asks the same question of the state Schema: `variantChecks` says, for a
 * target, which tags the union at each place may hold for the write to go.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { present } from './schemaAdmits.js'
import * as Path from './path.js'
import type { TagWrite, VariantCheck, VariantTag, VariantWrite } from './transitionShape.js'

/**
 * Whether a literal written at a field of Schema `ast` leaves a value it
 * takes, with no key it does not declare: `Schema.is` ignores such a key, and
 * the step writes the literal as it is (`{ _tag: 'Closed', draft: 'x' }`).
 */
export const takesExactly = (ast: SchemaAST.AST, written: unknown): boolean =>
  Result.isSuccess(
    Schema.decodeUnknownResult(Schema.toType(Schema.make<Schema.Top>(ast)))(written, {
      onExcessProperty: 'error',
    }),
  )

/** A union of structs, each declaring the field `tag` as a literal of its own. */
export interface Tagged {
  readonly members: ReadonlyArray<SchemaAST.Objects>
  readonly tag: string
  /** Each member's tag, in the members' order. */
  readonly tags: ReadonlyArray<VariantTag>
}

const literalOf = (ast: SchemaAST.AST): Option.Option<VariantTag> =>
  SchemaAST.isLiteral(ast) &&
  !SchemaAST.isOptional(ast) &&
  (typeof ast.literal === 'string' ||
    typeof ast.literal === 'number' ||
    typeof ast.literal === 'boolean')
    ? Option.some(ast.literal)
    : Option.none()

const propertyOf = (
  member: SchemaAST.Objects,
  name: string,
): Option.Option<SchemaAST.PropertySignature> =>
  Option.fromUndefinedOr(member.propertySignatures.find(prop => prop.name === name))

/**
 * `members` as a tagged union: every one a struct with no index signature,
 * and a field each declares, required, as a literal no other member's is.
 * `_tag` is preferred where several fields would do.
 */
export const taggedUnion = (members: ReadonlyArray<SchemaAST.AST>): Option.Option<Tagged> => {
  const structs = members.filter(SchemaAST.isObjects)
  const [first] = structs
  if (
    first === undefined ||
    structs.length < 2 ||
    structs.length !== members.length ||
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
      Option.toArray(Option.flatMap(propertyOf(member, tag), prop => literalOf(prop.type))),
    )
    if (tags.length === structs.length && new Set(tags).size === tags.length) {
      return Option.some({ members: structs, tag, tags })
    }
  }
  return Option.none()
}

/**
 * The tag of each union a write of `transition` goes under to a field some
 * variants lack, or whose tag it writes, from the root of
 * `{ state, input, supplied }`, read from each write's `variant` record: the
 * step reads it to refuse the write on another variant, so a write of the
 * tag and that write do not commute.
 */
export const variantReads = (transition: {
  readonly writes: ReadonlyArray<{ readonly variant: Result.Result<VariantWrite, string> }>
}): ReadonlyArray<ReadonlyArray<string>> =>
  transition.writes.flatMap(({ variant }) =>
    Result.match(variant, {
      onFailure: () => [],
      onSuccess: ({ checks, tagWrite }) =>
        [...checks, ...Option.toArray(tagWrite)].map(({ at, tag }) => ['state', ...at, tag]),
    }),
  )

/** `variantChecks` under the state Schema `state`, or nothing to check where there is none: the record `Transition.assemble` keeps on each write. */
export const variantOf = (
  state: Option.Option<SchemaAST.AST>,
  target: ReadonlyArray<string>,
): Result.Result<VariantWrite, string> =>
  Option.match(state, {
    onNone: () => Result.succeed({ checks: [], tagWrite: Option.none() }),
    onSome: ast => variantChecks(ast, target),
  })

/**
 * The unions of structs `target` passes through, from the state Schema `state`,
 * each where `target`'s next segment is a field of some members only (where
 * every member declares it there is nothing to check), and the union whose
 * tag `target` names, if it ends at one. It fails, with why
 * the write is refused (to follow the target's name), where such a union
 * has no tag (`taggedUnion`): no reader can then tell which member the state
 * holds. The walk stops where the Schema says no
 * more (an `Option`, whose writes inside are refused anyway; a field the
 * Schema does not declare; members that declare the field with different
 * Schemas).
 */
export const variantChecks = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
): Result.Result<VariantWrite, string> => {
  const checks: Array<VariantCheck> = []
  let tagWrite = Option.none<TagWrite>()
  let ast = state
  for (const [index, field] of target.entries()) {
    if (Option.isSome(Path.optionInner(ast))) break
    const members = present(ast)
    const [only] = members
    if (only !== undefined && members.length === 1) {
      if (SchemaAST.isArrays(only)) {
        const element = only.elements[Number(field)] ?? only.rest[0]
        if (element === undefined) break
        ast = element
        continue
      }
      if (!SchemaAST.isObjects(only)) break
      const prop = propertyOf(only, field)
      if (Option.isNone(prop)) break
      ast = prop.value.type
      continue
    }
    const structs = members.filter(SchemaAST.isObjects)
    const declaring = structs.flatMap(member => Option.toArray(propertyOf(member, field)))
    if (declaring.length === 0 && structs.length === 0) break
    const at = target.slice(0, index)
    const tagged = taggedUnion(members)
    // A tag is a literal, so a target naming one ends there.
    if (Option.exists(tagged, ({ tag }) => tag === field)) {
      tagWrite = Option.some({ at, tag: field })
    }
    if (declaring.length < members.length) {
      if (Option.isNone(tagged)) {
        return Result.fail(
          `is a field of only some members of the union at "${Path.format(at)}", which no literal field tells apart: write the whole value`,
        )
      }
      const { tags, members: variants } = tagged.value
      checks.push({
        at,
        tag: tagged.value.tag,
        field,
        allowed: tags.filter((_, n) => Option.isSome(propertyOf(variants[n]!, field))),
      })
    }
    const types = new Set(declaring.map(prop => prop.type))
    const [next] = types
    if (next === undefined || types.size > 1) break
    ast = next
  }
  return Result.succeed({ checks, tagWrite })
}
