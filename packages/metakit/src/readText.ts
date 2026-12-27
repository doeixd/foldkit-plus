/**
 * How a place of a Schema is read, as one text: two reads of one place whose
 * texts agree give the same value of everything stored there. Two Schemas
 * written alike have one text. What only a function can say of a value (a
 * check of a union's member, a class) is named by the function itself, so two
 * of them are never called one.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { flatChecks } from './flatChecks.js'
import { heldKindOf } from './heldKind.js'
import { identityOf } from './objectNumber.js'
import { heldAs, keyedListOf } from './pathSchemaLists.js'
import { asJson, asText, concat, facts, filter, joined, map, sort } from './platform.js'
import { wellFormed } from './portable.js'
import { flatUnion, holdsNothing } from './schemaUnion.js'
import { setElementOf } from './setElement.js'
import { classFields } from './classFields.js'
import { ownValue } from './collectionOrigin.js'

/** How a place is read: its text, and whether a value is read there by choosing one of several members. */
interface Read {
  readonly text: string
  /** The text with what a read does not tell apart and a stored value does: a keyed list, and which absence a place holds. */
  readonly stored: string
  readonly chooses: boolean
}

/** The text of a place that holds no list, record or other object. */
export const SCALARS = '_'

/** A Schema whose Suspends give a new Schema each time has no last part. */
const PARTS = 4096

const mayBeObject = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(ast) ||
  SchemaAST.isArrays(ast) ||
  SchemaAST.isDeclaration(ast) ||
  SchemaAST.isUnknown(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isObjectKeyword(ast)

const readOf = (root: SchemaAST.AST): Read => {
  const { text, chooses } = textOf(root, false)
  return { text, chooses, stored: textOf(root, true).text }
}

const textOf = (root: SchemaAST.AST, stored: boolean): Omit<Read, 'stored'> => {
  const beside = facts<SchemaAST.AST, number>()
  const alone = facts<SchemaAST.AST, number>()
  let count = 0
  let chooses = false

  /** `apart`: inside a union of more than one object, where what a value is chosen by says how it is read. */
  const text = (ast: SchemaAST.AST, apart: boolean, top = false): string => {
    const members = map(flatUnion(ast), heldAs)
    if (apart) return oneOf(members)
    // What is no object reads as itself, whatever its type, and an absence as null.
    const objects = filter(members, mayBeObject)
    if (objects.length > 1) chooses = true
    // An object stands at the place itself, whatever else may be absent there.
    const absent =
      stored && !top ? map(filter(members, holdsNothing), member => `~${member._tag}`) : []
    const held =
      objects.length === 0
        ? SCALARS
        : objects.length === 1
          ? part(objects[0]!, false)
          : oneOf(objects)
    return joined(absent, '') + held
  }

  const oneOf = (members: ReadonlyArray<SchemaAST.AST>): string =>
    `(${joined(
      map(members, member => part(member, true)),
      '|',
    )})`

  const part = (ast: SchemaAST.AST, apart: boolean): string => {
    const known = apart ? beside : alone
    const at = known.get(ast)
    if (at !== undefined) return `@${at}`
    if (count >= PARTS) return `#${identityOf(root)}`
    known.set(ast, count++)
    const checks = apart ? map(flatChecks(ast.checks), check => `!${identityOf(check)}`) : []
    return inside(ast, apart) + joined(checks, '')
  }

  const inside = (ast: SchemaAST.AST, apart: boolean): string => {
    const option = optionInner(ast)
    if (Option.isSome(option)) return `option(${text(option.value, apart)})`
    const element = setElementOf(ast)
    if (Option.isSome(element)) return `set(${text(element.value, apart)})`
    const keyed = keyedListOf(ast)
    const list = Option.match(keyed, { onNone: () => ast, onSome: ({ list }) => list })
    if (SchemaAST.isArrays(list)) {
      const held = stored && Option.isSome(keyed) ? `keyed#${identityOf(ast)}` : ''
      const optional = (type: SchemaAST.AST) => (SchemaAST.isOptional(type) ? '?' : '')
      const elements = map(list.elements, type => text(type, apart) + optional(type))
      const rest = map(list.rest, type => text(type, apart))
      return `${held}[${joined(elements, ',')};${joined(rest, ',')}]`
    }
    // By what makes its instances: the type of a class Schema is another declaration of one class.
    if (Option.isSome(classFields(ast)))
      return `class#${identityOf(Object(ownValue(ast.annotations, '~constructor')))}`
    if (SchemaAST.isObjects(ast)) {
      // In the order of their names before a part is numbered: a part named again is named by its number.
      const named = map(ast.propertySignatures, ({ name, type }) => ({
        key: typeof name === 'string' ? asJson(wellFormed(name)) : `#${asText(name)}`,
        type,
      }))
      const inOrder = sort(concat(named, []), (a, b) =>
        a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
      )
      const fields = map(
        inOrder,
        ({ key, type }) =>
          `${key}${(apart || stored) && SchemaAST.isOptional(type) ? '?' : ''}:${text(type, apart)}`,
      )
      const rest = map(
        ast.indexSignatures,
        ({ parameter, type }) => `[${text(parameter, true)}]:${text(type, apart)}`,
      )
      return `{${joined(concat(fields, rest), ',')}}`
    }
    if (SchemaAST.isLiteral(ast))
      return typeof ast.literal === 'string'
        ? asJson(ast.literal)
        : `${typeof ast.literal}:${asText(ast.literal)}`
    if (SchemaAST.isDeclaration(ast)) return heldKindOf(ast) ?? `#${identityOf(ast)}`
    return SchemaAST.isTemplateLiteral(ast) || SchemaAST.isEnum(ast)
      ? `#${identityOf(ast)}`
      : ast._tag
  }

  const whole = text(root, false, true)
  return { text: whole, chooses }
}

const reads = /* @__PURE__ */ facts<SchemaAST.AST, Read>() // state: how each Schema is read, said once; it dies with its node

const known = (ast: SchemaAST.AST): Read => {
  let read = reads.get(ast)
  if (read === undefined) {
    read = readOf(ast)
    reads.set(ast, read)
  }
  return read
}

/** How a place of `ast` is read, as one text. It may name an object by its number in this process, so it is never stored. */
export const readTextOf = (ast: SchemaAST.AST): string => known(ast).text

/**
 * How a place of `ast` is read and held: a value stored at one of two places of one text is stored
 * at the other as it is. Never stored itself, as `readTextOf`.
 */
export const storedTextOf = (ast: SchemaAST.AST): string => known(ast).stored

/** Whether a place of `ast`, at any depth, is read by choosing one of several members. */
export const choosesMember = (ast: SchemaAST.AST): boolean => known(ast).chooses
