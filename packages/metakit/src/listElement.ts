/**
 * The Schema of an element of a list's Schema. A leaf: a step's write asks it, and must not reach
 * the modules that build and walk terms (`test/check-builtins.test.ts`).
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks, optionInner } from './absenceShape.js'
import { keyedListOf } from './pathSchemaLists.js'
import { append, includes, isInteger } from './platform.js'

/** A keyed declaration contributes its checked list alongside ordinary arrays and tuples. */
const listsOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Arrays> => {
  const members = membersDroppingChecks(ast)
  const arrays: Array<SchemaAST.Arrays> = []
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    const keyed = keyedListOf(member)
    const list = Option.isSome(keyed) ? keyed.value.list : member
    if (SchemaAST.isArrays(list)) append(arrays, list)
  }
  return arrays
}

/** A position-independent element. Other lists need their selected branch or position. */
export const repeatingRow = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const lists = listsOf(ast)
  const list = lists[0]
  return lists.length === 1 &&
    list !== undefined &&
    list.elements.length === 0 &&
    list.rest.length === 1
    ? Option.some(list.rest[0]!)
    : Option.none()
}

/** Element AST of a list/tuple/keyed AST (at fixed position `index` when given, or rest element otherwise). */
export const elementAstOfList = (
  ast: SchemaAST.AST,
  index?: number,
): Option.Option<SchemaAST.AST> => {
  const arrays = listsOf(ast)
  // A union of lists (a conditional's join among them) holds an element of any of them.
  const elements: Array<SchemaAST.AST> = []
  for (let at = 0; at < arrays.length; at++) {
    const list = arrays[at]!
    const element =
      index !== undefined && isInteger(index) && index >= 0 && index < list.elements.length
        ? list.elements[index]
        : list.rest.length === 1
          ? list.rest[0]
          : undefined
    if (element === undefined) return Option.none()
    if (!includes(elements, element)) append(elements, element)
  }
  if (elements.length === 0) return Option.none()
  return Option.some(elements.length === 1 ? elements[0]! : new SchemaAST.Union(elements))
}

/**
 * The Schema of any row of the list `ast` declares: every position of every list it may be, since a
 * row is one of them (`elementAstOfList` answers the repeating element alone). None where `ast`
 * declares no list; never where the lists it declares have no position, as `Schema.Tuple([])` has.
 */
export const rowAstOfList = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  const lists = listsOf(ast)
  const rows: Array<SchemaAST.AST> = []
  for (let at = 0; at < lists.length; at++) {
    const list = lists[at]!
    for (let i = 0; i < list.elements.length; i++)
      if (!includes(rows, list.elements[i]!)) append(rows, list.elements[i]!)
    for (let i = 0; i < list.rest.length; i++)
      if (!includes(rows, list.rest[i]!)) append(rows, list.rest[i]!)
  }
  if (lists.length === 0) return Option.none()
  if (rows.length === 0) return Option.some(SchemaAST.never)
  return Option.some(rows.length === 1 ? rows[0]! : new SchemaAST.Union(rows))
}

/** The type of position `index` of a list of `length`: those after a variable part are counted from its end. */
export const positionOf = (
  { elements, rest }: SchemaAST.Arrays,
  length: number,
  index: number,
): Option.Option<SchemaAST.AST> => {
  if (!isInteger(index) || index < 0) return Option.none()
  if (index < elements.length) return Option.some(elements[index]!)
  const fromEnd = index - (length - (rest.length - 1))
  return Option.fromUndefinedOr(rest[fromEnd >= 0 ? fromEnd + 1 : 0])
}

/** A position identifies its place only when there is one list declaration. */
const singleList = (ast: SchemaAST.AST): Option.Option<SchemaAST.Arrays> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return singleList(inner.value)
  const lists = listsOf(ast)
  return lists.length === 1 ? Option.some(lists[0]!) : Option.none()
}

/** Only a fixed prefix or suffix can change how a fold reads one position from the next. */
export const positionalList = (ast: SchemaAST.AST): Option.Option<SchemaAST.Arrays> =>
  Option.filter(singleList(ast), list => list.elements.length > 0 || list.rest.length > 1)

/** The place of item `index` of a list of `length` made for a place of `ast`. */
export const itemPlace = (
  ast: SchemaAST.AST,
  length: number,
  index: number,
): Option.Option<SchemaAST.AST> =>
  Option.flatMap(singleList(ast), list => positionOf(list, length, index))
