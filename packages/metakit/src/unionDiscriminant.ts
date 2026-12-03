/**
 * Single kernel discriminant finder for tagged unions (`Schema.TaggedStruct`,
 * `Schema.TaggedUnion`, or any union of structs with a required string-literal
 * discriminant field).
 */
import { Option, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import { absenceOf } from './absence.js'

/** One variant of a discriminated union: its string tag and struct AST. */
export interface UnionVariant {
  readonly tag: string
  readonly ast: SchemaAST.Objects
}

/** A discriminated union: the discriminant field name and its variants in member order. */
export interface DiscriminatedUnion {
  readonly discriminant: string
  readonly variants: ReadonlyArray<UnionVariant>
}

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (
  k: infer I,
) => void
  ? I
  : never

type IsUnion<U> = [U] extends [never]
  ? false
  : [U] extends [UnionToIntersection<U>]
    ? false
    : true

type IsSingleStringLiteral<T> = [T] extends [string]
  ? string extends T
    ? false
    : IsUnion<T> extends true
      ? false
      : true
  : false

type IsDistinctAt<All, K extends keyof All, Each extends All = All> = Each extends unknown
  ? IsSingleStringLiteral<Each[K]> extends true
    ? [Extract<Exclude<All, Each>, { readonly [P in K]: Each[K] }>] extends [never]
      ? true
      : false
    : false
  : never

type IsValidDiscriminant<U, K extends keyof U> = [IsDistinctAt<U, K>] extends [true] ? true : false

type UniqueKey<K extends string> = [K] extends [never]
  ? never
  : IsUnion<K> extends true
    ? never
    : K

type ValidDiscriminantKeys<U> = {
  [K in keyof U & string]: IsValidDiscriminant<U, K> extends true ? K : never
}[keyof U & string]

/**
 * Type-level counterpart to `discriminantOf`: for a union `U` of 2+ structs,
 * prefers `'_tag'` when it is a required, pairwise-distinct string literal on
 * every member; otherwise returns the unique key that is, or `never`.
 */
export type DiscriminantKey<U> = IsUnion<U> extends true
  ? ValidDiscriminantKeys<U> extends infer Keys extends string
    ? '_tag' extends Keys
      ? '_tag'
      : UniqueKey<Keys>
    : never
  : never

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

const flatUnion = (
  ast: SchemaAST.AST,
  seen: ReadonlySet<SchemaAST.AST> = new Set(),
): ReadonlyArray<SchemaAST.AST> => {
  const [current, nextSeen] = unwrapSuspend(ast, seen)
  return SchemaAST.isUnion(current)
    ? current.types.flatMap(member => flatUnion(member, nextSeen))
    : [current]
}

const stringLiteralOf = (ast: SchemaAST.AST): Option.Option<string> =>
  !SchemaAST.isOptional(ast) && SchemaAST.isLiteral(ast) && typeof ast.literal === 'string'
    ? Option.some(ast.literal)
    : Option.none()

const variantsForKey = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  key: string,
): Option.Option<ReadonlyArray<UnionVariant>> => {
  const variants: Array<UnionVariant> = []
  const seenTags = new Set<string>()
  for (const member of structs) {
    const prop = member.propertySignatures.find(p => p.name === key)
    if (prop === undefined) return Option.none()
    const literal = stringLiteralOf(prop.type)
    if (Option.isNone(literal) || seenTags.has(literal.value)) return Option.none()
    seenTags.add(literal.value)
    variants.push({ tag: literal.value, ast: member })
  }
  return Option.some(variants)
}

/**
 * Finds the discriminant field and variants of a union of structs.
 *
 * Unwraps `Suspend` (cycle-safe) and `Option`/`Null`/`Undefined` via `absenceOf`,
 * requires at least two struct members with no index signatures, and looks for a
 * required string-literal property present on every member with pairwise distinct
 * values. Prefers `'_tag'` when valid; otherwise requires a unique valid key.
 */
export const discriminantOf = (ast: SchemaAST.AST): Option.Option<DiscriminatedUnion> => {
  const [inner, seen] = unwrapSuspend(absenceOf(ast).inner)
  if (!SchemaAST.isUnion(inner)) return Option.none()

  const members = flatUnion(inner, seen)
  if (members.length < 2) return Option.none()

  const structs: Array<SchemaAST.Objects> = []
  for (const member of members) {
    if (!SchemaAST.isObjects(member) || member.indexSignatures.length > 0) return Option.none()
    structs.push(member)
  }

  const candidateKeys = structs[0]!.propertySignatures.flatMap(prop =>
    typeof prop.name === 'string' ? [prop.name] : [],
  )

  const matches: Array<DiscriminatedUnion> = []
  for (const key of candidateKeys) {
    const variants = variantsForKey(structs, key)
    if (Option.isSome(variants)) {
      if (key === '_tag') return Option.some({ discriminant: '_tag', variants: variants.value })
      matches.push({ discriminant: key, variants: variants.value })
    }
  }

  return matches.length === 1 ? Option.some(matches[0]!) : Option.none()
}

/** Finds the discriminant field and variants of a `Schema`. */
export const discriminantOfSchema = (schema: Schema.Top): Option.Option<DiscriminatedUnion> =>
  discriminantOf(schema.ast)
