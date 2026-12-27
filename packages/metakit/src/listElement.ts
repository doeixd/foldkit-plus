/**
 * The Schema of an element of a list's Schema. A leaf: a step's write asks it, and must not reach
 * the modules that build and walk terms (`test/check-builtins.test.ts`).
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks, optionInner } from './absenceShape.js'
import { keyedListOf } from './pathSchemaLists.js'
import { append, includes, isInteger } from './platform.js'

/** Element AST of a list/tuple/keyed AST (at fixed position `index` when given, or rest element otherwise). */
export const elementAstOfList = (
  ast: SchemaAST.AST,
  index?: number,
): Option.Option<SchemaAST.AST> => {
  const members = membersDroppingChecks(ast)
  const arrays: Array<SchemaAST.Arrays> = []
  for (let at = 0; at < members.length; at++) {
    const current = members[at]!
    if (SchemaAST.isArrays(current)) {
      append(arrays, current)
      continue
    }
    const keyed = keyedListOf(current)
    if (Option.isSome(keyed)) append(arrays, keyed.value.list)
  }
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
  const members = membersDroppingChecks(ast)
  const rows: Array<SchemaAST.AST> = []
  let listed = false
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    const keyed = keyedListOf(member)
    const list = Option.isSome(keyed) ? keyed.value.list : member
    if (!SchemaAST.isArrays(list)) continue
    listed = true
    for (let i = 0; i < list.elements.length; i++)
      if (!includes(rows, list.elements[i]!)) append(rows, list.elements[i]!)
    for (let i = 0; i < list.rest.length; i++)
      if (!includes(rows, list.rest[i]!)) append(rows, list.rest[i]!)
  }
  if (!listed) return Option.none()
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

/** The place of item `index` of a list of `length` made for a place of `ast`; none where that is not one list. */
export const itemPlace = (
  ast: SchemaAST.AST,
  length: number,
  index: number,
): Option.Option<SchemaAST.AST> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return itemPlace(inner.value, length, index)
  const lists: Array<SchemaAST.Arrays> = []
  const members = membersDroppingChecks(ast)
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    const keyed = keyedListOf(member)
    if (SchemaAST.isArrays(member)) append(lists, member)
    else if (Option.isSome(keyed)) append(lists, keyed.value.list)
  }
  return lists.length === 1 ? positionOf(lists[0]!, length, index) : Option.none()
}
