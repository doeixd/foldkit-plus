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

const unwrapSuspend = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): readonly [SchemaAST.AST, ReadonlySet<SchemaAST.AST>] => {
  let current = ast
  let nextSeen = seen
  while (SchemaAST.isSuspend(current)) {
    if (nextSeen.has(current)) return [current, nextSeen]
    if (nextSeen === seen) nextSeen = new Set(seen)
    ;(nextSeen as Set<SchemaAST.AST>).add(current)
    current = current.thunk()
  }
  return [current, nextSeen]
}

/** The value's Schema, where `ast` declares an Effect `Option` (`Schema.Option`, `Schema.OptionFromNullOr`). */
export const optionInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const [current] = unwrapSuspend(ast)
  return SchemaAST.isDeclaration(current) &&
    Predicate.isObject(current.annotations?.representation) &&
    current.annotations.representation['id'] === 'effect/schema/Option' &&
    current.typeParameters.length === 1
    ? Option.some(current.typeParameters[0]!)
    : Option.none()
}

const flatUnion = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): ReadonlyArray<SchemaAST.AST> => {
  const [current, nextSeen] = unwrapSuspend(ast, seen)
  return SchemaAST.isUnion(current)
    ? current.types.flatMap(member => flatUnion(member, nextSeen))
    : [current]
}

const admitsNullOrUndefined = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): boolean => {
  const [current, nextSeen] = unwrapSuspend(ast, seen)
  return (
    SchemaAST.isNull(current) ||
    SchemaAST.isUndefined(current) ||
    (SchemaAST.isUnion(current) &&
      current.types.some(member => admitsNullOrUndefined(member, nextSeen)))
  )
}

const containsOption = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): boolean => {
  const [current, nextSeen] = unwrapSuspend(ast, seen)
  return (
    Option.isSome(optionInner(current)) ||
    (SchemaAST.isUnion(current) &&
      current.types.some(member => containsOption(member, nextSeen)))
  )
}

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
    none: isOption || containsOption(current),
  }
  const mayBeAbsent = forms.null || forms.undefined || forms.omitted || forms.none
  const nullWrite: NullWritePolicy =
    forms.null || (isOption && !forms.undefined && !isNestedOption)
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
