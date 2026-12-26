/**
 * What converting to the logical domain (`logicalWalk.ts`) does to the values
 * a Schema holds. Every reader that gives a read with no Schema of its own the
 * one its place declares asks here, since the conversion can give another value.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { membersDroppingChecks, optionInner } from './absenceShape.js'
import { heldKindOf } from './heldKind.js'
import { keptSchemas } from './keptSchemas.js'
import { keyedListOf } from './pathSchemaLists.js'
import { concat, map, some } from './platform.js'
import { optionAmbiguity } from './optionAmbiguity.js'
import { formOf } from './pathSchema.js'
import type { ReadPlan } from './readPlan.js'
import { walkSchema } from './schemaInside.js'
import { flatUnion } from './schemaUnion.js'
import { setElementOf } from './setElement.js'

type Parts = ReadonlyArray<SchemaAST.AST>

/** What the conversion does to the value a part of a Schema holds, before what is inside it. */
type Conversion =
  | { readonly value: 'kept' | 'changed'; readonly inside: Parts }
  /** It may refuse the value, or nothing says what the value is. */
  | { readonly value: 'unknown' }

const NONE: Parts = []
const unknown: Conversion = { value: 'unknown' }
const kept = (inside: Parts): Conversion => ({ value: 'kept', inside })
const changed = (inside: Parts): Conversion => ({ value: 'changed', inside })

const declaration = (ast: SchemaAST.Declaration): Conversion => {
  const element = setElementOf(ast)
  if (Option.isSome(element)) return changed([element.value])
  if (heldKindOf(ast) !== undefined) return kept(NONE)
  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed)) return kept([keyed.value.list])
  const inner = optionInner(ast)
  return Option.isSome(inner) ? changed([inner.value]) : unknown
}

const conversionOf = (ast: SchemaAST.AST): Conversion => {
  if (SchemaAST.isSuspend(ast)) return kept([ast.thunk()])
  if (SchemaAST.isDeclaration(ast)) return declaration(ast)
  if (SchemaAST.isUnion(ast)) return kept(ast.types)
  if (SchemaAST.isArrays(ast)) return kept(concat(ast.elements, ast.rest))
  if (SchemaAST.isObjects(ast)) {
    const { propertySignatures: fields, indexSignatures: rest } = ast
    return some(fields, ({ name }) => typeof name !== 'string') ||
      some(rest, ({ parameter }) => SchemaAST.isSymbol(parameter))
      ? unknown
      : kept(
          concat(
            map(fields, ({ type }) => type),
            map(rest, ({ type }) => type),
          ),
        )
  }
  // An undefined held inside a value is given as null.
  if (SchemaAST.isUndefined(ast)) return changed(NONE)
  return SchemaAST.isString(ast) ||
    SchemaAST.isNumber(ast) ||
    SchemaAST.isBoolean(ast) ||
    SchemaAST.isNull(ast) ||
    SchemaAST.isTemplateLiteral(ast) ||
    SchemaAST.isEnum(ast) ||
    SchemaAST.isNever(ast) ||
    (SchemaAST.isLiteral(ast) && typeof ast.literal !== 'bigint')
    ? kept(NONE)
    : unknown
}

/**
 * Whether the conversion takes every value of `ast` in the domain, and refuses
 * none: a bigint, a symbol, a map and any other class instance are refused at
 * any depth. False of a Schema that says nothing of its values, as `Unknown`:
 * one of them may be anything.
 */
export const readsLogically = (ast: SchemaAST.AST): boolean =>
  walkSchema([ast], part => {
    const given = conversionOf(part)
    return given.value === 'unknown' ? undefined : given.inside
  }) === 'all'

/** What a read that ends on `ast` gives: any read opens the Option there, and gives an undefined as null. */
const endsOf = (ast: SchemaAST.AST): Parts =>
  map(flatUnion(ast), member =>
    Option.match(optionInner(member), {
      onNone: () => membersDroppingChecks(member),
      onSome: inner => [inner],
    }),
  ).flat()

/** Whether a read that ends in the conversion gives what one that ends on `ast` gives, or refuses it. */
const unchanged = (ast: SchemaAST.AST): boolean => {
  const known = keptSchemas.get(ast)
  if (known !== undefined) return known
  const answer =
    walkSchema(endsOf(ast), part => {
      const given = conversionOf(part)
      return given.value === 'kept' ? given.inside : undefined
    }) === 'all'
  keptSchemas.set(ast, answer)
  return answer
}

/**
 * The Schema of what `read` gives of a place read by `ast`: `ast` itself, unless
 * the read ends in the conversion and that gives some value of it another form.
 */
export const resultOf = (
  read: ReadPlan,
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<SchemaAST.AST> =>
  read.terminal === 'declared' ? ast : Option.filter(ast, unchanged)

/**
 * Whether a read of a place of `ast` that converts gives the value held there,
 * once the place's own Option is opened: the conversion changes no value of it,
 * and there is no Option in an Option for it to open besides.
 */
export const keptLogically = (ast: SchemaAST.AST): boolean => opensOnce(ast) && unchanged(ast)

/**
 * Whether opening an Option of `ast` once, as the Schema declares, gives what
 * opening it at every level does: it holds no Option in an Option, and beside
 * it stands no record that could be read as one.
 */
export const opensOnce = (ast: SchemaAST.AST): boolean => {
  if (formOf(ast) !== 'option') return true
  if (optionAmbiguity([ast]) !== undefined) return false
  const { isOption, inner } = absenceOf(ast)
  return (isOption ? [ast] : SchemaAST.isUnion(inner) ? inner.types : [ast]).every(member => {
    const absence = absenceOf(member)
    return absence.isOption ? !absence.isNestedOption : formOf(member) !== 'option'
  })
}
