/**
 * Effect `Equivalence` and `Order` derived from MetaKit's reference operators
 * (`Eq.is`, `Ord.lt`, `Str.lt`).
 *
 * Both validate the Schema AST at definition time and throw for any Schema
 * that admits a value the reference refuses (`NaN`, non-finite numbers, text
 * holding a NUL character) or, under an order, an absent value (`null`,
 * `undefined`, `Option`) or a shape with no total order (a list of any
 * length, a union of kinds). Over admitted values the
 * returned functions are total and agree with the operators on every pair.
 */
import { Option, SchemaAST } from 'effect'
import type { Equivalence, Order, Ordering, Schema } from 'effect'
import { absenceOf } from '../absence.js'
import { optionInner } from '../absenceShape.js'
import * as Node from '../node.js'
import { same } from '../nodeText.js'
import { readWhole } from '../readBySchema.js'
import { hasNul } from '../portable.js'
import { isFiniteNumber, isText } from '../schemaAdmits.js'
import { byCodePoint } from '../textOrder.js'

type OrderKind = 'number' | 'text' | 'boolean'

/** `stored` as a term reads a place of `ast`, thrown by name where the term refuses it. */
const readOrThrow = (ast: SchemaAST.AST, stored: unknown): unknown => {
  const value = readWhole(ast, stored)
  if (Node.isRefusal(value)) throw new Error(`[metakit] Eq.equivalence: ${value.detail}`)
  return value
}

const compareNumber = (a: number, b: number): Ordering.Ordering => {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

const compareText = (a: string, b: string): Ordering.Ordering =>
  compareNumber(byCodePoint(Node.wellFormed(a), Node.wellFormed(b)), 0)

const compareBoolean = (a: boolean, b: boolean): Ordering.Ordering => {
  if (a === b) return 0
  return a ? 1 : -1
}

const validateEquivalenceAst = (ast: SchemaAST.AST, seen: ReadonlySet<SchemaAST.AST>): void => {
  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) {
      throw new Error('[metakit] Eq.equivalence: cyclic Suspend schemas are not supported.')
    }
    const next = new Set(seen)
    next.add(ast)
    validateEquivalenceAst(ast.thunk(), next)
    return
  }
  if (SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) || SchemaAST.isBoolean(ast)) {
    return
  }
  if (SchemaAST.isNumber(ast)) {
    if (!isFiniteNumber(ast)) {
      throw new Error(
        '[metakit] Eq.equivalence: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',
      )
    }
    return
  }
  if (SchemaAST.isString(ast)) {
    if (!isText(ast)) {
      throw new Error(
        '[metakit] Eq.equivalence: string schema admits text holding a NUL character; use Text.schema.',
      )
    }
    return
  }
  if (SchemaAST.isLiteral(ast)) {
    const literal = ast.literal
    if (typeof literal === 'number') {
      if (!Number.isFinite(literal)) {
        throw new Error(
          '[metakit] Eq.equivalence: numeric literal must be finite (NaN and Infinity are refused).',
        )
      }
      return
    }
    if (typeof literal === 'string') {
      if (hasNul(literal)) {
        throw new Error(
          '[metakit] Eq.equivalence: string literal holds a NUL character, which Eq.is refuses.',
        )
      }
      return
    }
    if (typeof literal === 'boolean') return
    throw new Error(`[metakit] Eq.equivalence: unsupported literal of type ${typeof literal}.`)
  }
  if (SchemaAST.isDeclaration(ast)) {
    const abs = absenceOf(ast)
    if (abs.isOption) {
      if (abs.isNestedOption || abs.isNullableOption) {
        throw new Error(
          '[metakit] Eq.equivalence: nested or nullable Option schemas are not supported; Eq.is unwraps Option to null.',
        )
      }
      validateEquivalenceAst(abs.inner, seen)
      return
    }
    throw new Error(
      '[metakit] Eq.equivalence: unsupported Declaration schema; only Option declarations are supported.',
    )
  }
  if (SchemaAST.isUnion(ast)) {
    if (ast.types.length === 0) {
      throw new Error('[metakit] Eq.equivalence: empty Union schema is not supported.')
    }
    for (const member of ast.types) {
      if (Option.isSome(optionInner(member))) {
        throw new Error(
          '[metakit] Eq.equivalence: Union mixing Option with other members is not supported; Eq.is unwraps Option to null.',
        )
      }
      validateEquivalenceAst(member, seen)
    }
    return
  }
  if (SchemaAST.isObjects(ast)) {
    if (ast.indexSignatures.length > 0) {
      throw new Error(
        '[metakit] Eq.equivalence: Record / index-signature schemas are not supported.',
      )
    }
    for (const prop of ast.propertySignatures) {
      if (typeof prop.name !== 'string') {
        throw new Error('[metakit] Eq.equivalence: struct properties must have string keys.')
      }
      validateEquivalenceAst(prop.type, seen)
    }
    return
  }
  if (SchemaAST.isArrays(ast)) {
    for (const element of ast.elements) {
      validateEquivalenceAst(element, seen)
    }
    for (const rest of ast.rest) {
      validateEquivalenceAst(rest, seen)
    }
    return
  }
  throw new Error(`[metakit] Eq.equivalence: unsupported schema (${ast._tag}).`)
}

type Comparator = Order.Order<never>

const comparators: Record<OrderKind, Comparator> = {
  number: compareNumber,
  text: compareText,
  boolean: compareBoolean,
}

/** Parts compared in turn, the first that differs deciding: a tuple's elements, a struct's fields in declared order. */
const byParts =
  (parts: ReadonlyArray<readonly [PropertyKey, Comparator]>): Comparator =>
  (a, b) => {
    for (const [at, compare] of parts) {
      const ordering = compare(
        (a as Readonly<Record<PropertyKey, never>>)[at]!,
        (b as Readonly<Record<PropertyKey, never>>)[at]!,
      )
      if (ordering !== 0) return ordering
    }
    return 0
  }

const comparatorOf = (ast: SchemaAST.AST, seen: ReadonlySet<SchemaAST.AST>): Comparator => {
  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) {
      throw new Error('[metakit] Ord.order: cyclic Suspend schemas are not supported.')
    }
    const next = new Set(seen)
    next.add(ast)
    return comparatorOf(ast.thunk(), next)
  }
  // An optional field or element is absent here too: `absenceOf` reads its `omitted` form.
  if (absenceOf(ast).declaresAbsence) {
    throw new Error(
      '[metakit] Ord.order: schema admits an absent value (null, undefined, Option, or an omitted key), which has no total order.',
    )
  }
  if (SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0) {
    return byParts(
      ast.propertySignatures.map(prop => [prop.name, comparatorOf(prop.type, seen)] as const),
    )
  }
  if (SchemaAST.isArrays(ast) && ast.rest.length === 0) {
    return byParts(ast.elements.map((element, i) => [i, comparatorOf(element, seen)] as const))
  }
  return comparators[orderKindOf(ast, seen)]
}

const orderKindOf = (ast: SchemaAST.AST, seen: ReadonlySet<SchemaAST.AST>): OrderKind => {
  if (SchemaAST.isSuspend(ast)) {
    if (seen.has(ast)) {
      throw new Error('[metakit] Ord.order: cyclic Suspend schemas are not supported.')
    }
    const next = new Set(seen)
    next.add(ast)
    return orderKindOf(ast.thunk(), next)
  }
  if (SchemaAST.isNumber(ast)) {
    if (!isFiniteNumber(ast)) {
      throw new Error(
        '[metakit] Ord.order: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',
      )
    }
    return 'number'
  }
  if (SchemaAST.isString(ast)) {
    if (!isText(ast)) {
      throw new Error(
        '[metakit] Ord.order: string schema admits text holding a NUL character; use Text.schema.',
      )
    }
    return 'text'
  }
  if (SchemaAST.isBoolean(ast)) {
    return 'boolean'
  }
  if (SchemaAST.isLiteral(ast)) {
    const literal = ast.literal
    if (typeof literal === 'number') {
      if (!Number.isFinite(literal)) {
        throw new Error(
          '[metakit] Ord.order: numeric literal must be finite (NaN and Infinity are refused).',
        )
      }
      return 'number'
    }
    if (typeof literal === 'string') {
      if (hasNul(literal)) {
        throw new Error(
          '[metakit] Ord.order: string literal holds a NUL character, which Str.lt refuses.',
        )
      }
      return 'text'
    }
    if (typeof literal === 'boolean') return 'boolean'
    throw new Error(`[metakit] Ord.order: unsupported literal of type ${typeof literal}.`)
  }
  if (SchemaAST.isUnion(ast)) {
    if (ast.types.length === 0) {
      throw new Error('[metakit] Ord.order: empty Union schema is not supported.')
    }
    let kind: OrderKind | undefined
    for (const member of ast.types) {
      const memberKind = orderKindOf(member, seen)
      if (kind === undefined) {
        kind = memberKind
      } else if (kind !== memberKind) {
        throw new Error(
          `[metakit] Ord.order: union mixes incompatible scalar kinds (${kind} and ${memberKind}).`,
        )
      }
    }
    return kind!
  }
  throw new Error(
    `[metakit] Ord.order: unsupported schema (${ast._tag}); only finite numbers, NUL-free text, booleans, and tuples and structs of them have a total order.`,
  )
}

/**
 * Derive an Effect `Equivalence` matching `Eq.is` of two places of `schema`:
 * each value is read as a term reads it, so an absent field is `null` and a
 * key the Schema does not declare is left out. The equivalence throws for a
 * value a term refuses, such as one that two members of a union read apart.
 * Throws at definition time if `schema` admits `NaN`, text holding a NUL,
 * or an unsupported/cyclic shape.
 */
export const equivalence = <S extends Schema.Top>(
  schema: S,
): Equivalence.Equivalence<Schema.Schema.Type<S>> => {
  validateEquivalenceAst(schema.ast, new Set())
  return (a, b) => same(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))
}

/**
 * Derive an Effect `Order` matching `Ord.lt` (numbers), `Str.lt` (code-point
 * text), or boolean order for values of `schema`; a tuple or a struct of
 * these orders by its first part, then the next, in the order the Schema
 * declares them. Throws at definition time if `schema` admits `null`,
 * `undefined`, `Option`, `NaN`, text holding a NUL, a list of any length, an
 * optional part, or a mixed-kind union.
 */
export const order = <S extends Schema.Top>(schema: S): Order.Order<Schema.Schema.Type<S>> =>
  // cast: the comparator was built from the Schema's AST, part by part, for its values.
  comparatorOf(schema.ast, new Set()) as unknown as Order.Order<Schema.Schema.Type<S>>
