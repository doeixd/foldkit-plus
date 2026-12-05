/**
 * The part of the kernel's reading of absence that a path needs: whether a Schema AST
 * holds an `Option`, and of what. `absenceOf` (`absence.ts`) builds its answer from
 * `optionShape`, so the two cannot disagree; a page that only reads paths keeps this
 * module and not the null-write policy.
 */
import { Option, Predicate, SchemaAST } from 'effect'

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

export const flatUnion = (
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

export const containsOption = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): boolean => {
  const [current, nextSeen] = unwrapSuspend(ast, seen)
  return (
    Option.isSome(optionInner(current)) ||
    (SchemaAST.isUnion(current) && current.types.some(member => containsOption(member, nextSeen)))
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

/** How `ast` holds an `Option`, and what remains once every `Option`, `Null` and `Undefined` layer is stripped. */
export interface OptionShape {
  /** Unwrapped inner AST with `Option`, `Null`, and `Undefined` stripped. */
  readonly inner: SchemaAST.AST
  readonly isOption: boolean
  /** `Option<Option<T>>` (two absences that would collapse into one `null`). */
  readonly isNestedOption: boolean
  /** `Option<T | null | undefined>` (none and some-of-null would read alike). */
  readonly isNullableOption: boolean
}

export const optionShape = (ast: SchemaAST.AST): OptionShape => {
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

  return { inner: current, isOption, isNestedOption, isNullableOption }
}
