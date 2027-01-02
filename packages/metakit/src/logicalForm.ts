/**
 * The Schema of what a term reads of a place, written from the place's own: an
 * `Option` or a field to leave out is a value or null, a set or a keyed list is
 * a list, a class is the record of its fields, at every depth. What a term gives
 * as it is held, as a date or a scalar, keeps its Schema and its checks.
 */
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { heldAs, keyedListOf } from './pathSchemaLists.js'
import { facts } from './platform.js'
import { setElementOf } from './setElement.js'
import { flatUnion } from './schemaUnion.js'
import { classFields } from './classFields.js'

const forms = /* @__PURE__ */ facts<SchemaAST.AST, SchemaAST.AST>() // state: the logical form of each Schema asked for; a Schema does not change, and the fact dies with it

/** What `ast` holds, or null. */
const orNull = (ast: SchemaAST.AST): SchemaAST.AST => {
  const members = flatUnion(ast)
  return new SchemaAST.Union(
    members.some(SchemaAST.isNull) ? members : [...members, SchemaAST.null],
  )
}

/** An element of a tuple that may be left out is left out of the list a term reads too. */
const elementForm = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (!SchemaAST.isOptional(ast)) return logicalFormOf(ast)
  const form = make(ast)
  return form === ast
    ? ast
    : new SchemaAST.Union([form], undefined, undefined, undefined, undefined, ast.context)
}

/** Each of `asts` in its form; none where all are as they were. */
const formsOf = (
  asts: ReadonlyArray<SchemaAST.AST>,
  formOf = logicalFormOf,
): ReadonlyArray<SchemaAST.AST> | undefined => {
  const made = asts.map(ast => formOf(ast))
  return made.some((form, at) => form !== asts[at]) ? made : undefined
}

const listForm = (list: SchemaAST.Arrays): SchemaAST.Arrays | undefined => {
  const elements = formsOf(list.elements, elementForm)
  const rest = formsOf(list.rest)
  return elements === undefined && rest === undefined
    ? undefined
    : new SchemaAST.Arrays(list.isMutable, elements ?? list.elements, rest ?? list.rest)
}

const recordForm = (record: SchemaAST.Objects): SchemaAST.Objects | undefined => {
  const fields = formsOf(record.propertySignatures.map(({ type }) => type))
  const rest = formsOf(record.indexSignatures.map(({ type }) => type))
  return fields === undefined && rest === undefined
    ? undefined
    : new SchemaAST.Objects(
        record.propertySignatures.map(
          (field, at) => new SchemaAST.PropertySignature(field.name, fields?.[at] ?? field.type),
        ),
        record.indexSignatures.map(
          (field, at) => new SchemaAST.IndexSignature(field.parameter, rest?.[at] ?? field.type),
        ),
      )
}

const make = (read: SchemaAST.AST): SchemaAST.AST => {
  // A list a path reads in place of a set or a keyed list still takes no list: it is known by what it is held as.
  const ast = heldAs(read)
  if (SchemaAST.isUndefined(ast)) return SchemaAST.null
  if (SchemaAST.isSuspend(ast)) return new SchemaAST.Suspend(() => logicalFormOf(ast.thunk()))
  if (SchemaAST.isUnion(ast)) {
    const members = formsOf(ast.types)
    return members === undefined ? ast : new SchemaAST.Union(members)
  }
  if (SchemaAST.isArrays(ast)) return listForm(ast) ?? ast
  if (SchemaAST.isObjects(ast)) return recordForm(ast) ?? ast
  if (!SchemaAST.isDeclaration(ast)) return ast
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return orNull(logicalFormOf(inner.value))
  const element = setElementOf(ast)
  if (Option.isSome(element)) return new SchemaAST.Arrays(false, [], [logicalFormOf(element.value)])
  const keyed = keyedListOf(ast)
  if (Option.isSome(keyed)) {
    const { list } = keyed.value
    return listForm(list) ?? new SchemaAST.Arrays(false, list.elements, list.rest)
  }
  return Option.match(classFields(ast), { onNone: () => ast, onSome: logicalFormOf })
}

/**
 * The Schema of what a term reads of a place of `ast`: `ast` itself where it
 * reads each value as it is held. A check on a list or a record is of the value
 * held, so one whose parts are read in another form has none.
 */
export const logicalFormOf = (ast: SchemaAST.AST): SchemaAST.AST => {
  const known = forms.get(ast)
  if (known !== undefined) return known
  const form = make(ast)
  // A place whose key may be left out holds null where it is, and its own key is always there.
  const made = SchemaAST.isOptional(ast) ? orNull(form) : form
  forms.set(ast, made)
  return made
}
