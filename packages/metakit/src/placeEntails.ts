/**
 * Whether every value one declaration takes another takes too, so that the
 * first alone says what a place holds. An answer of no may mean only that it
 * was not shown. No Suspend is opened and no check of the caller's is run.
 */
import { Option, SchemaAST } from 'effect'
import { keyOmitted, optionInner } from './absenceShape.js'
import { identityOf, sameDomain, sameNamed, type Annotated } from './checkIdentity.js'
import { flatChecks } from './flatChecks.js'
import { isPlainStringIndex } from './indexSignatures.js'
import { holdsFinite, isFiniteCheck } from './intCheck.js'
import { every, find, some } from './platform.js'
import { typeAdmits } from './typeAdmits.js'

const JSON_ID = 'effect/schema/Json'

const idOf = (of: Annotated): string | undefined => Option.getOrUndefined(identityOf(of))?.id

/** Known by what it is called and given, never by its function, which may read the node it stands on. */
const sameKnown = (a: Annotated, b: Annotated): boolean => {
  const mine = Option.getOrUndefined(identityOf(a))
  const theirs = Option.getOrUndefined(identityOf(b))
  return (
    mine !== undefined &&
    theirs !== undefined &&
    sameNamed(mine, theirs) &&
    every(mine.schemas, (schema, at) => schema === theirs.schemas[at])
  )
}

const isFinite = (ast: SchemaAST.AST): boolean => some(flatChecks(ast.checks), holdsFinite)

/** Whether each check of `to` is one of `from`'s, or follows from one. */
const holdsKnown = (from: SchemaAST.AST, to: SchemaAST.AST): boolean =>
  every(
    flatChecks(to.checks),
    need =>
      some(flatChecks(from.checks), check => sameKnown(check, need)) ||
      (isFiniteCheck(need) && SchemaAST.isNumber(from) && isFinite(from)),
  )

/** A struct may hold a key of any value beside its fields, so none is shown to be JSON. */
const isJson = (ast: SchemaAST.AST): boolean => {
  if (ast.encoding !== undefined) return false
  if (SchemaAST.isUnion(ast)) return every(ast.types, isJson)
  if (SchemaAST.isArrays(ast)) return every(ast.elements, isJson) && every(ast.rest, isJson)
  if (SchemaAST.isNumber(ast)) return isFinite(ast)
  return (
    SchemaAST.isString(ast) ||
    SchemaAST.isBoolean(ast) ||
    SchemaAST.isNull(ast) ||
    SchemaAST.isTemplateLiteral(ast) ||
    (SchemaAST.isLiteral(ast) && typeof ast.literal !== 'bigint')
  )
}

/** A place under each: one that may be left out does not entail one that may not. */
const placeEntails = (from: SchemaAST.AST, to: SchemaAST.AST): boolean =>
  (!keyOmitted(from) || keyOmitted(to)) && entails(from, to)

/** Every key is under a signature of any text, the named ones too, so one of those answers for the whole record. */
const signaturesEntail = (from: SchemaAST.Objects, to: SchemaAST.Objects): boolean =>
  every(
    to.indexSignatures,
    need =>
      isPlainStringIndex(need) &&
      some(from.indexSignatures, own => isPlainStringIndex(own) && entails(own.type, need.type)),
  )

const structEntails = (from: SchemaAST.Objects, to: SchemaAST.Objects): boolean =>
  every(to.propertySignatures, ({ name, type }) => {
    const own = find(from.propertySignatures, field => field.name === name)
    return own !== undefined && placeEntails(own.type, type)
  }) && signaturesEntail(from, to)

const listEntails = (from: SchemaAST.Arrays, to: SchemaAST.Arrays): boolean =>
  from.elements.length === to.elements.length &&
  from.rest.length === to.rest.length &&
  every(from.elements, (element, at) => placeEntails(element, to.elements[at]!)) &&
  every(from.rest, (element, at) => entails(element, to.rest[at]!))

const literalEntails = (literal: SchemaAST.LiteralValue, to: SchemaAST.AST): boolean =>
  (SchemaAST.isString(to) || SchemaAST.isNumber(to) || SchemaAST.isBoolean(to)) &&
  every(flatChecks(to.checks), check => idOf(check) !== undefined) &&
  typeAdmits(to)(literal)

/** Whether every value `from` takes, `to` takes, and both read and write it alike. Whether a key may be left out is the caller's to ask. */
export const entails = (from: SchemaAST.AST, to: SchemaAST.AST): boolean => {
  if (from === to) return true
  if (from.encoding !== undefined || to.encoding !== undefined) return false
  if ((SchemaAST.isUnknown(to) || SchemaAST.isAny(to)) && to.checks === undefined) return true
  if (!sameDomain(from, to)) return false
  if (SchemaAST.isUnion(from)) {
    return from.types.length > 0 && every(from.types, member => entails(member, to))
  }
  if (SchemaAST.isLiteral(from) && literalEntails(from.literal, to)) return true
  if (!holdsKnown(from, to)) return false
  if (SchemaAST.isUnion(to)) {
    return to.options?.mode !== 'oneOf' && some(to.types, member => entails(from, member))
  }
  if (SchemaAST.isDeclaration(to)) {
    if (idOf(to) === JSON_ID) return isJson(from)
    if (!SchemaAST.isDeclaration(from)) return false
    const inner = optionInner(from)
    const needed = optionInner(to)
    if (Option.isSome(inner) && Option.isSome(needed)) return entails(inner.value, needed.value)
    return (
      from.typeParameters.length === 0 &&
      to.typeParameters.length === 0 &&
      from.run === to.run &&
      sameKnown(from, to)
    )
  }
  if (SchemaAST.isObjects(to)) return SchemaAST.isObjects(from) && structEntails(from, to)
  if (SchemaAST.isArrays(to)) return SchemaAST.isArrays(from) && listEntails(from, to)
  if (SchemaAST.isLiteral(to)) return SchemaAST.isLiteral(from) && from.literal === to.literal
  if (SchemaAST.isString(to)) return SchemaAST.isString(from) || SchemaAST.isTemplateLiteral(from)
  return (
    from._tag === to._tag &&
    (SchemaAST.isNumber(to) ||
      SchemaAST.isBoolean(to) ||
      SchemaAST.isBigInt(to) ||
      SchemaAST.isNull(to) ||
      SchemaAST.isUndefined(to))
  )
}
