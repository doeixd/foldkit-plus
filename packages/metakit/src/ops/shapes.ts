/** What a value of a Schema may be, as a term reads it, and whether a literal may be one. */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks } from '../absenceShape.js'
import { mayHold } from '../mayHold.js'
import { heldAs } from '../pathSchemaLists.js'
import { hasOwn } from '../platform.js'
import { matchesTag } from '../portable.js'
import { partsOf } from '../placeParts.js'

/** What a value of one member of a Schema is, as a term reads it. */
export type Shape =
  | { readonly kind: 'null' | 'any' }
  | { readonly kind: 'list'; readonly items: ReadonlyArray<SchemaAST.AST> }
  | { readonly kind: 'text' | 'number' | 'boolean'; readonly only: Option.Option<unknown> }
  | { readonly kind: 'record'; readonly record: SchemaAST.Objects }

const scalarKind = (value: unknown): Shape =>
  typeof value === 'string'
    ? { kind: 'text', only: Option.some(value) }
    : typeof value === 'number'
      ? { kind: 'number', only: Option.some(value) }
      : { kind: 'any' }

const shapeOf = (member: SchemaAST.AST): Shape => {
  if (SchemaAST.isLiteral(member)) return scalarKind(member.literal)
  if (SchemaAST.isString(member) || SchemaAST.isTemplateLiteral(member))
    return { kind: 'text', only: Option.none() }
  if (SchemaAST.isNumber(member)) return { kind: 'number', only: Option.none() }
  if (SchemaAST.isBoolean(member)) return { kind: 'boolean', only: Option.none() }
  const parts = partsOf(member)
  if (parts.kind === 'set') return { kind: 'list', items: [parts.element] }
  if (parts.kind === 'list')
    return { kind: 'list', items: [...parts.list.elements, ...parts.list.rest] }
  return parts.kind === 'record' ? { kind: 'record', record: parts.record } : { kind: 'any' }
}

/** What a value read at a place of `ast` may be, its Options and unions opened. */
export const shapesOf = (ast: SchemaAST.AST): ReadonlyArray<Shape> => {
  const shapes = membersDroppingChecks(ast).map(member => shapeOf(heldAs(member)))
  return mayHold(ast).noValue ? [{ kind: 'null' }, ...shapes] : shapes
}

/**
 * Whether a literal may be a value of `ast`, a field it leaves out read as
 * null. Its checks are not asked: a literal that fails one is still written as
 * the Schema declares its fields.
 */
export const mayBe = (ast: SchemaAST.AST, literal: unknown): boolean =>
  shapesOf(ast).some(shape => {
    switch (shape.kind) {
      case 'any':
        return true
      case 'null':
        return literal === null
      case 'text':
      case 'number':
      case 'boolean':
        return (
          typeof literal === (shape.kind === 'text' ? 'string' : shape.kind) &&
          Option.match(shape.only, {
            onNone: () => true,
            onSome: only => matchesTag(only, literal),
          })
        )
      case 'list':
        return (
          Array.isArray(literal) &&
          literal.every(item => shape.items.some(element => mayBe(element, item)))
        )
      case 'record': {
        if (typeof literal !== 'object' || literal === null || Array.isArray(literal)) return false
        const { propertySignatures, indexSignatures } = shape.record
        const declared = new Set(propertySignatures.map(({ name }) => name))
        return (
          (indexSignatures.length > 0 || Object.keys(literal).every(key => declared.has(key))) &&
          propertySignatures.every(({ name, type }) =>
            mayBe(type, hasOwn(literal, name) ? Reflect.get(literal, name) : null),
          )
        )
      }
    }
  })
