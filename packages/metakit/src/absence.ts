/**
 * Single kernel reading of how an Effect Schema field holds no value
 * (`Schema.Option`, `Schema.OptionFromNullOr`, `Schema.NullOr`,
 * `Schema.optionalKey`, `Schema.optional`, and their combinations).
 */
import { Option, Predicate, SchemaAST } from 'effect'

/** What writing `null` onto a field leaves: fits, fits only where the key is absent, or is refused. */
export type NullWritePolicy = 'fits' | 'whereAbsent' | 'refused'

/** The ways a field holds no value, each of which an expression reads as `null`. */
export interface AbsenceForms {
  readonly null: boolean
  readonly undefined: boolean
  /** Its key may be left out (`Schema.optionalKey`, `Schema.optional`). */
  readonly omitted: boolean
  /** It stores an `Option`, so a none, and a value inside a `Some`. */
  readonly none: boolean
}

/** Complete absence metadata for a field's Schema AST. */
export interface AbsenceInfo {
  readonly mayBeAbsent: boolean
  readonly forms: AbsenceForms
  /** Unwrapped inner AST with `Option`, `Null`, and `Undefined` stripped. */
  readonly inner: SchemaAST.AST
  readonly isOption: boolean
  /** `Option<Option<T>>` (two absences that would collapse into one `null`). */
  readonly isNestedOption: boolean
  /** `Option<T | null | undefined>` (none and some-of-null would read alike). */
  readonly isNullableOption: boolean
  readonly nullWrite: NullWritePolicy
}

/** The value's Schema, where `ast` declares an Effect `Option` (`Schema.Option`, `Schema.OptionFromNullOr`). */
export const optionInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  Predicate.isObject(ast.annotations?.representation) &&
  ast.annotations.representation['id'] === 'effect/schema/Option' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

const flatUnion = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(flatUnion) : [ast]

const admitsNullOrUndefined = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsNullOrUndefined))

const containsOption = (ast: SchemaAST.AST): boolean =>
  Option.isSome(optionInner(ast)) || (SchemaAST.isUnion(ast) && ast.types.some(containsOption))

const stripNullish = (ast: SchemaAST.AST): SchemaAST.AST => {
  const members = flatUnion(ast)
  const present = members.filter(
    member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
  )
  if (present.length === 1) return present[0]!
  if (present.length > 1 && present.length < members.length) return new SchemaAST.Union(present)
  return ast
}

/** Read how `ast` holds no value, its unwrapped inner AST, and its `null` write policy. */
export const absenceOf = (ast: SchemaAST.AST): AbsenceInfo => {
  const omitted = SchemaAST.isOptional(ast)
  const outerMembers = flatUnion(ast)
  const admitsNull = outerMembers.some(SchemaAST.isNull)
  const admitsUndefined = outerMembers.some(SchemaAST.isUndefined)

  let isOption = false
  let isNestedOption = false
  let isNullableOption = false
  let current = stripNullish(ast)

  while (true) {
    const opt = optionInner(current)
    if (Option.isSome(opt)) {
      isOption = true
      if (admitsNullOrUndefined(opt.value)) isNullableOption = true
      if (containsOption(opt.value)) isNestedOption = true
      current = stripNullish(opt.value)
      continue
    }
    break
  }

  const forms: AbsenceForms = {
    null: admitsNull,
    undefined: admitsUndefined,
    omitted,
    none: isOption,
  }
  const mayBeAbsent = forms.null || forms.undefined || forms.omitted || forms.none
  const nullWrite: NullWritePolicy =
    forms.none || forms.null
      ? 'fits'
      : forms.omitted && !forms.undefined
        ? 'whereAbsent'
        : 'refused'

  return {
    mayBeAbsent,
    forms,
    inner: current,
    isOption,
    isNestedOption,
    isNullableOption,
    nullWrite,
  }
}

/** Normalize a held value for expression reads: `Option.none()` and `undefined` become `null`, `Option.some(v)` unwraps to `v`. */
export const readAbsent = (value: unknown): unknown => {
  const unwrapped = Option.isOption(value) ? Option.getOrNull(value) : value
  return unwrapped === undefined ? null : unwrapped
}
