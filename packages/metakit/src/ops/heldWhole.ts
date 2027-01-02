/**
 * Whether a value is all of what its Schema describes, for the readers of a
 * partly known environment (`partial.ts`). One may hold some of a struct's
 * fields, so a plain object is whole only against a struct Schema (or a
 * tagged-union variant pinned by its literal tag) whose every declared key it
 * holds. A missing optional key still leaves the read open to a completion that
 * supplies it. A list, `Option`, `Keyed` list, or `Set` is whole only where
 * each of its held values is: data decoded from the wire may hold an element in
 * part.
 */
import { Option, Redacted, SchemaAST } from 'effect'
import { declaresNothing } from '../declaresNothing.js'
import { membersDroppingChecks } from '../absenceShape.js'
import { classFields } from '../classFields.js'
import { type Copying, fieldOnce, isStop } from '../copyWalk.js'
import { isEffectRedacted } from '../effectValue.js'
import { isPart, listRows } from '../loweredTable.js'
import { readerAst } from '../pathSchema.js'
import { openedInTerm } from '../pathStore.js'
import { descriptorOf, hasOwn, isArray, isPlainObject, ownKeys } from '../platform.js'
import { mapOf, redactedInner } from '../wholeCheckForms.js'

const isPlainSafe = (value: unknown): value is Readonly<Record<string, unknown>> => {
  try {
    return isPlainObject(value)
  } catch {
    return false
  }
}

const ownData = (
  value: object,
  key: PropertyKey,
  reads?: Copying,
):
  | { readonly present: true; readonly value: unknown; readonly enumerable?: boolean | undefined }
  | { readonly present: false }
  | 'bad' => {
  if (reads !== undefined) {
    const read = fieldOnce<unknown>(value, key, reads)
    if (read === undefined) return { present: false }
    return isStop<unknown>(read)
      ? 'bad'
      : { present: true, value: read.value, enumerable: read.enumerable }
  }
  try {
    const d = descriptorOf(value, key)
    if (d === undefined) return { present: false }
    if (!hasOwn(d, 'value')) return 'bad'
    return { present: true, value: d.value, enumerable: d.enumerable === true }
  } catch {
    return 'bad'
  }
}

const structWhole = (
  value: object,
  struct: SchemaAST.Objects,
  open: Set<object>,
  reads?: Copying,
): boolean =>
  // A Record declares no keys, so no partial value can be known to hold them all.
  struct.indexSignatures.length === 0 &&
  struct.propertySignatures.every(property => {
    if (typeof property.name !== 'string') return false
    const read = ownData(value, property.name, reads)
    return (
      read !== 'bad' &&
      read.present &&
      read.value !== undefined &&
      isWhole(read.value, Option.some(property.type), open, reads)
    )
  })

const narrowsToVariant = (
  value: object,
  structs: ReadonlyArray<SchemaAST.Objects>,
  reads?: Copying,
): Option.Option<SchemaAST.Objects> => {
  const compatible = structs.filter(struct =>
    struct.propertySignatures.every(property => {
      if (typeof property.name !== 'string') return true
      if (!SchemaAST.isLiteral(property.type)) return true
      const read = ownData(value, property.name, reads)
      if (read === 'bad') return false
      if (!read.present) return true
      return read.value === property.type.literal
    }),
  )
  if (compatible.length !== 1) return Option.none()
  const only = compatible[0]!
  const pinnedByLiteral = only.propertySignatures.some(property => {
    if (typeof property.name !== 'string' || !SchemaAST.isLiteral(property.type)) return false
    const read = ownData(value, property.name, reads)
    return read !== 'bad' && read.present && read.value === property.type.literal
  })
  return pinnedByLiteral ? Option.some(only) : Option.none()
}

const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

/** Whether `ast` is an open/opaque member we cannot see into (Unknown, Any, Object, unknown Declaration, or cyclic Suspend). */
const isOpaqueMember = (ast: SchemaAST.AST): boolean => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current)) {
    if (seen.has(current)) return true
    seen.add(current)
    current = current.thunk()
  }
  return (
    SchemaAST.isUnknown(current) ||
    SchemaAST.isAny(current) ||
    SchemaAST.isObjectKeyword(current) ||
    SchemaAST.isDeclaration(current)
  )
}

/** The Schema of a list's element by its index, where `ast` describes one list and no opaque union member. */
const elementAsts = (
  ast: Option.Option<SchemaAST.AST>,
): ((index: number) => Option.Option<SchemaAST.AST>) => {
  const members = Option.match(ast, {
    onNone: () => [],
    onSome: list => membersDroppingChecks(list).map(readerAst),
  })
  if (members.some(isOpaqueMember)) return () => Option.none()
  const lists = members.map(unwrapSuspend).filter(SchemaAST.isArrays)
  // Where no list is declared nothing describes one, nor the parts in it (`partsWhole`).
  if (lists.length === 0) return () => ast
  if (lists.length > 1) return () => Option.none()
  const { elements, rest } = lists[0]!
  const after = rest.length === 1 ? Option.some(rest[0]!) : Option.none()
  return index => (index < elements.length ? Option.some(elements[index]!) : after)
}

/**
 * Whether every set of related rows `row` holds (`{ rows, whole }` under a
 * relation's symbol, which its Schema does not declare; every symbol key is
 * asked, since nothing leads from a symbol to a relation) is held whole: both
 * keys present and each row whole. No Schema describes a related row here,
 * so one that is a plain object is never known whole; a fold over them reads
 * the slot itself (`partialRows`), judging each row by its body's reads.
 */
const relatedWhole = (row: object, open: Set<object>, reads?: Copying): boolean => {
  let keys: ReadonlyArray<PropertyKey>
  try {
    keys = ownKeys(row)
  } catch {
    return false
  }
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (typeof key !== 'symbol') continue
    const read = ownData(row, key, reads)
    if (read === 'bad') return false
    if (!read.present || read.value === undefined) continue
    const slot = read.value
    if (!isPlainSafe(slot)) return false
    const rowsRead = ownData(slot, 'rows', reads)
    const wholeRead = ownData(slot, 'whole', reads)
    if (
      rowsRead === 'bad' ||
      !rowsRead.present ||
      !isArray(rowsRead.value) ||
      wholeRead === 'bad' ||
      !wholeRead.present ||
      wholeRead.value !== true ||
      !isWhole(rowsRead.value, Option.none(), open, reads)
    ) {
      return false
    }
  }
  return true
}

const listWhole = (
  rows: ReadonlyArray<unknown>,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
  reads?: Copying,
): boolean => {
  const elementAt = elementAsts(ast)
  for (let index = 0; index < rows.length; index++) {
    const read = ownData(rows, `${index}`, reads)
    if (read === 'bad' || !read.present || !isWhole(read.value, elementAt(index), open, reads))
      return false
  }
  return true
}

const membersOf = (ast: Option.Option<SchemaAST.AST>): ReadonlyArray<SchemaAST.AST> =>
  Option.match(ast, {
    onNone: () => [],
    onSome: a => membersDroppingChecks(a).map(m => unwrapSuspend(readerAst(m))),
  })

const redactedInnerAst = (ast: Option.Option<SchemaAST.AST>): Option.Option<SchemaAST.AST> => {
  const members = membersOf(ast)
  if (members.some(m => declaresNothing(m) || SchemaAST.isSuspend(m))) return Option.none()
  const inners = members.flatMap(m => Option.toArray(redactedInner(m)))
  return inners.length === 1 ? Option.some(inners[0]!) : Option.none()
}

const mapAsts = (
  ast: Option.Option<SchemaAST.AST>,
): { readonly key: Option.Option<SchemaAST.AST>; readonly value: Option.Option<SchemaAST.AST> } => {
  const members = membersOf(ast)
  if (members.some(m => declaresNothing(m) || SchemaAST.isSuspend(m))) {
    return { key: Option.none(), value: Option.none() }
  }
  const forms = members.flatMap(m => Option.toArray(mapOf(m)))
  return forms.length === 1
    ? { key: Option.some(forms[0]!.key), value: Option.some(forms[0]!.value) }
    : { key: Option.none(), value: Option.none() }
}

/**
 * Whether every part `value` holds is whole, where no member of `ast` describes an object: nothing is
 * left to learn of one there, nor of the parts in it, and evaluation answers of it as it is.
 */
const partsWhole = (
  value: object,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
  reads?: Copying,
): boolean => {
  let keys: ReadonlyArray<PropertyKey>
  try {
    keys = ownKeys(value)
  } catch {
    return false
  }
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (typeof key !== 'string') continue
    const read = ownData(value, key, reads)
    if (read === 'bad') return false
    if (!read.present || read.enumerable === false) continue
    if (!isWhole(read.value, ast, open, reads)) return false
  }
  return true
}

const classInstanceWhole = (
  value: object,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
  reads?: Copying,
): boolean => {
  const members = membersOf(ast)
  const structs = members.flatMap(m => {
    const fields = Option.map(classFields(m), unwrapSuspend)
    return Option.isSome(fields) && SchemaAST.isObjects(fields.value) ? [fields.value] : []
  })
  if (structs.length > 0) {
    if (members.some(m => Option.isNone(classFields(m)) && isOpaqueMember(m))) return false
    if (!relatedWhole(value, open, reads)) return false
    if (structs.length === 1) return structWhole(value, structs[0]!, open, reads)
    return Option.exists(narrowsToVariant(value, structs, reads), struct =>
      structWhole(value, struct, open, reads),
    )
  }
  if (ArrayBuffer.isView(value)) return true
  // A member that names parts may describe an instance held in part; a text or number member
  // describes no object, so an instance there is the whole of what is held.
  if (members.some(m => SchemaAST.isObjects(m) || SchemaAST.isArrays(m))) return false
  return partsWhole(value, ast, open, reads)
}

/**
 * Whether `value` is all of what `ast` describes; `open` holds the values
 * the walk is inside. A value that holds itself is never known whole, as no
 * reader walks one forever: the read-once walk refuses a plain one, and reads a `Map` or a
 * class instance in place, so the walk here stops at one it is already in,
 * and evaluation reads it and answers.
 */
export const isWhole = (
  value: unknown,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
  reads?: Copying,
): boolean => {
  if (value === null || typeof value !== 'object') return true
  if (open.has(value)) return false
  open.add(value)
  const whole = objectWhole(value, ast, open, reads)
  open.delete(value)
  return whole
}

const objectWhole = (
  given: object,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
  reads?: Copying,
): boolean => {
  try {
    const value = reads?.reads?.snapshots?.get(given) ?? given
    const option = reads?.reads?.options?.get(given)
    if (option?.read === 'accessor') return false
    if (option?.read === 'none') return true
    const unwrapped = option === undefined ? openedInTerm(value) : option.held
    if (!Object.is(unwrapped, value)) return isWhole(unwrapped, ast, open, reads)
    if (isEffectRedacted(value))
      return isWhole(Redacted.value(value), redactedInnerAst(ast), open, reads)
    if (isPart(value)) return false
    const rows = listRows(value)
    if (rows !== undefined) return listWhole(rows, ast, open, reads)
    if (value instanceof Set) {
      const elementAt = elementAsts(ast)
      for (const element of value) {
        if (!isWhole(element, elementAt(0), open, reads)) return false
      }
      return true
    }
    if (value instanceof Map) {
      const { key: keyAst, value: valueAst } = mapAsts(ast)
      for (const [k, v] of value) {
        if (!isWhole(k, keyAst, open, reads) || !isWhole(v, valueAst, open, reads)) return false
      }
      return true
    }
    if (!isPlainSafe(value)) return classInstanceWhole(value, ast, open, reads)
    if (!relatedWhole(value, open, reads)) return false
    if (Option.isNone(ast)) return false
    const members = membersDroppingChecks(ast.value).map(readerAst)
    if (members.some(isOpaqueMember)) return false
    const structs = members.map(unwrapSuspend).filter(SchemaAST.isObjects)
    if (structs.length === 1) return structWhole(value, structs[0]!, open, reads)
    if (structs.length > 1) {
      return Option.exists(narrowsToVariant(value, structs, reads), struct =>
        structWhole(value, struct, open, reads),
      )
    }
    return partsWhole(value, ast, open, reads)
  } catch {
    // A value whose own reading throws is not known whole, so what is asked of it stays unknown.
    return false
  }
}
