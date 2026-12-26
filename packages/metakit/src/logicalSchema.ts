/**
 * What converting to the logical domain (`logicalDomain.ts`) does to the values
 * a Schema holds: what a reader asks of a read that carries no Schema, since
 * the conversion refuses what is outside that domain.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { HeldForm, heldFormOf } from './heldForms.js'
import { optionAmbiguity } from './optionAmbiguity.js'
import { formOf } from './pathSchema.js'
import { keyedListOf, setListOf } from './pathSchemaLists.js'

/** A Schema with more parts than this, or one whose Suspend makes new ones each time, is not read to its end. */
const MOST_PARTS = 20_000

/** The Schemas of what a value of `node` holds; undefined where the conversion may refuse the value itself. */
const partsOf = (node: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> | undefined => {
  if (SchemaAST.isSuspend(node)) return [node.thunk()]
  if (SchemaAST.isUnion(node)) return node.types
  if (SchemaAST.isArrays(node)) return [...node.elements, ...node.rest]
  if (SchemaAST.isObjects(node)) {
    return node.propertySignatures.every(p => typeof p.name === 'string') &&
      node.indexSignatures.every(s => !SchemaAST.isSymbol(s.parameter))
      ? [...node.propertySignatures.map(p => p.type), ...node.indexSignatures.map(s => s.type)]
      : undefined
  }
  if (SchemaAST.isDeclaration(node)) {
    const keyed = keyedListOf(node)
    if (Option.isSome(keyed)) return [keyed.value.list]
    const inner = optionInner(node)
    if (Option.isSome(inner)) return [inner.value]
    // Asked before `setListOf`, which throws for a set not declared by `Sets.of`; a read with no Schema takes one.
    const form = Option.getOrUndefined(heldFormOf(node))
    if (form === undefined)
      return Option.getOrUndefined(Option.map(setListOf(node), set => [set.element]))
    if (HeldForm.$is('Set')(form)) return [form.element]
    return HeldForm.$is('Timestamp')(form) ||
      HeldForm.$is('Duration')(form) ||
      HeldForm.$is('BigDecimal')(form)
      ? []
      : undefined
  }
  return SchemaAST.isString(node) ||
    SchemaAST.isNumber(node) ||
    SchemaAST.isBoolean(node) ||
    SchemaAST.isNull(node) ||
    SchemaAST.isUndefined(node) ||
    SchemaAST.isTemplateLiteral(node) ||
    SchemaAST.isEnum(node) ||
    SchemaAST.isNever(node) ||
    (SchemaAST.isLiteral(node) && typeof node.literal !== 'bigint')
    ? []
    : undefined
}

/**
 * Whether the conversion takes every value of `ast` in the domain, and refuses
 * none: a bigint, a symbol, a map and any other class instance are refused at
 * any depth. False of a Schema that says nothing of its values, as `Unknown`:
 * one of them may be anything.
 */
export const readsLogically = (ast: SchemaAST.AST): boolean => everyPart(ast, partsOf)

/**
 * Whether a read of a place of `ast` that carries no Schema gives a value its
 * declared read could give: what the place holds, once its own Option is
 * opened, is data the conversion changes only as reading its fields does (text
 * made well formed, a -0 made 0). An Option, an undefined, a set or a date
 * inside it becomes another value.
 */
export const keptLogically = (ast: SchemaAST.AST): boolean =>
  opensOnce(ast) &&
  everyPart(absenceOf(ast).inner, node =>
    SchemaAST.isDeclaration(node) || absenceOf(node).declaresUndefined ? undefined : partsOf(node),
  )

const everyPart = (ast: SchemaAST.AST, inside: typeof partsOf): boolean => {
  const seen = new Set<SchemaAST.AST>([ast])
  // A Set is read in the order it is added to, so what is added on the way is reached.
  for (const node of seen) {
    if (seen.size > MOST_PARTS) return false
    const parts = inside(node)
    if (parts === undefined) return false
    for (const part of parts) seen.add(part)
  }
  return true
}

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
