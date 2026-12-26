/**
 * Reading a partly known environment, for the readers of one
 * (`residualizeNode`, `judgeNode`): a value is known only where the
 * environment holds it whole.
 */
import { Option, Redacted, SchemaAST } from 'effect'
import { isEffectRedacted } from '../effectValue.js'
import * as Node from '../node.js'
import { formAt } from '../heldRead.js'
import * as Path from '../path.js'
import { readerAst } from '../pathSchema.js'
import { isTable, isPart, listRows } from '../loweredTable.js'
import { rowAtSegment } from '../pathStore.js'
import { descriptorOf, hasOwn, isArray, isPlainObject, ownKeys } from '../platform.js'
import { copyRead, listRead } from '../readOnce.js'
import { type Copying, fieldOnce, isStop, Stop } from '../copyWalk.js'
import { normalizeRead } from './eval.js'
import {
  checkLeafReadable,
  enterRead,
  safeHeldAt,
  safeOnTheWay,
  safeRootOf,
  unreadable,
} from '../pathRead.js'
import { membersDroppingChecks } from '../absenceShape.js'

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

const ownField = (value: unknown, key: string): unknown => {
  if (typeof value !== 'object' || value === null) return undefined
  const read = ownData(value, key)
  return read !== 'bad' && read.present ? read.value : undefined
}

const representationId = (ast: SchemaAST.Declaration): unknown =>
  ownField(ownField(ast.annotations, 'representation'), 'id')

const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ownField(ast.annotations, '~constructor') !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()

const redactedInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  representationId(ast) === 'effect/schema/Redacted' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

const mapOf = (
  ast: SchemaAST.AST,
): Option.Option<{ readonly key: SchemaAST.AST; readonly value: SchemaAST.AST }> =>
  SchemaAST.isDeclaration(ast) &&
  representationId(ast) === 'effect/schema/ReadonlyMap' &&
  ast.typeParameters.length === 2
    ? Option.some({ key: ast.typeParameters[0]!, value: ast.typeParameters[1]! })
    : Option.none()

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
  if (lists.length !== 1) return () => Option.none()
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

/**
 * Whether `value` is all of what `ast` describes. A partial environment may
 * hold some of a struct's fields, so a plain object is whole only against a
 * struct Schema (or a tagged-union variant pinned by its literal tag) whose
 * every declared key it holds. A missing optional key still leaves the read
 * open to a completion that supplies it. A list, `Option`, `Keyed` list, or
 * `Set` is whole only where each of its held values is: data decoded from the
 * wire may hold an element in part.
 */
const membersOf = (ast: Option.Option<SchemaAST.AST>): ReadonlyArray<SchemaAST.AST> =>
  Option.match(ast, {
    onNone: () => [],
    onSome: a => membersDroppingChecks(a).map(m => unwrapSuspend(readerAst(m))),
  })

const isOpenOpaque = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast)

const redactedInnerAst = (ast: Option.Option<SchemaAST.AST>): Option.Option<SchemaAST.AST> => {
  const members = membersOf(ast)
  if (members.some(m => isOpenOpaque(m) || SchemaAST.isSuspend(m))) return Option.none()
  const inners = members.flatMap(m => Option.toArray(redactedInner(m)))
  return inners.length === 1 ? Option.some(inners[0]!) : Option.none()
}

const mapAsts = (
  ast: Option.Option<SchemaAST.AST>,
): { readonly key: Option.Option<SchemaAST.AST>; readonly value: Option.Option<SchemaAST.AST> } => {
  const members = membersOf(ast)
  if (members.some(m => isOpenOpaque(m) || SchemaAST.isSuspend(m))) {
    return { key: Option.none(), value: Option.none() }
  }
  const forms = members.flatMap(m => Option.toArray(mapOf(m)))
  return forms.length === 1
    ? { key: Option.some(forms[0]!.key), value: Option.some(forms[0]!.value) }
    : { key: Option.none(), value: Option.none() }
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
    if (!isWhole(read.value, Option.none(), open, reads)) return false
  }
  return true
}

/**
 * Whether `value` is all of what `ast` describes; `open` holds the values
 * the walk is inside. A value that holds itself is never known whole, as no
 * reader walks one forever: the read-once walk refuses a plain one, and reads a `Map` or a
 * class instance in place, so the walk here stops at one it is already in,
 * and evaluation reads it and answers.
 */
const isWhole = (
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
    const unwrapped = option === undefined ? Path.readable(value) : option.held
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
    return false
  } catch {
    // A value whose own reading throws is not known whole, so what is asked of it stays unknown.
    return false
  }
}

/**
 * The value `partial` holds at `segments`, where it holds it whole; `raw`
 * takes what is held as it is, for a value no Schema describes (the related
 * rows under a row, `{ rows, whole }`, which says itself whether it is all).
 */
export const lookupPartial = (
  partial: unknown,
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
  raw = false,
  reads?: Copying,
  forms?: ReadonlyArray<Node.HeldRead>,
  bound = false,
): Option.Option<unknown> => {
  // A missing or non-object partial environment root is unknown, never a fabricated null.
  if (!bound && segments.length > 0 && (partial === null || typeof partial !== 'object')) {
    return Option.none()
  }
  let current: unknown = partial
  for (let at = 0; at < segments.length; at++) {
    const segment = segments[at]!
    // Reading once (`reads`): a part no copy reads (an accessor, cycle, throw) refuses as evaluation does.
    if (reads !== undefined) {
      const held = safeOnTheWay(current, reads)
      if (isStop<unknown>(held)) return Option.some(unreadable(held))
      current = held
    }
    // A form the Schema contradicts refuses as evaluation does.
    current = safeHeldAt(current, formAt(forms, at), reads)
    if (Node.isRefusal(current)) return Option.some(current)
    // A none is a value: what is read through it is null.
    if (current === null) return Option.some(null)
    if (isTable(current)) {
      // The index of a row among the known rows of a longer list is not its index.
      if (isPart(current)) return Option.none()
      const row = rowAtSegment(current, segment)
      if (Option.isNone(row)) return Option.some(null)
      current = row.value
      continue
    }
    if (current === undefined || typeof current !== 'object') return Option.none()
    const next = ownAt(current, segment, reads)
    if (Node.isRefusal(next)) return Option.some(next)
    if (next === undefined) return Option.none()
    current = next
  }
  if (reads !== undefined) {
    // A list looked at raw is read by its positions: a row no reader opens refuses nothing.
    const copy = raw ? listRead(current, reads) : copyRead(current, reads)
    // A hole is a position not known yet, as a missing key is; evaluation, given the whole, refuses one.
    if (isStop<unknown>(copy)) return copy.missing ? Option.none() : Option.some(unreadable(copy))
    const leafBad = checkLeafReadable(copy, reads)
    if (leafBad !== undefined) return Option.some(leafBad)
    current = copy
  }
  current = safeHeldAt(current, formAt(forms, segments.length), reads)
  if (Node.isRefusal(current)) return Option.some(current)
  if (current === undefined) return Option.none()
  return raw || isWhole(current, ast, new Set(), reads)
    ? Option.some(raw ? normalizeRead(current) : current)
    : Option.none()
}

/** `owner`'s own property `segment`, read once by its descriptor where `reads` is given; undefined where it holds none, or the path refusal where no copy reads it. */
const ownAt = (owner: object, segment: string, reads: Copying | undefined): unknown => {
  if (reads === undefined) {
    try {
      const d = descriptorOf(owner, segment)
      if (d === undefined) return undefined
      return hasOwn(d, 'value') ? d.value : unreadable(new Stop([], undefined))
    } catch {
      return unreadable(new Stop([], 'a value whose reading throws'))
    }
  }
  const read = fieldOnce<unknown>(owner, segment, reads)
  if (read === undefined) return undefined
  return isStop<unknown>(read) ? unreadable(read) : read.value
}

const readPartial = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying | undefined,
  raw = false,
): Option.Option<unknown> => {
  const found = heldAtPath(partial, path, reads, raw)
  return raw ? found : Option.map(found, value => enterRead(value, path.forms, reads))
}

/** An opaque dependency needs evidence that a value is present, without entering it as a term. */
const heldAtPath = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying | undefined,
  raw: boolean,
): Option.Option<unknown> => {
  if (path.bound === undefined) {
    const root = safeRootOf(partial)
    if (Node.isRefusal(root)) return Option.some(root)
    return lookupPartial(root, path.segments, path.ast, raw, reads, path.forms.positions)
  }
  return Option.flatMap(Node.held(partial, path.bound), element =>
    lookupPartial(element, path.segments, path.ast, raw, reads, path.forms.positions, true),
  )
}

/**
 * What `partial` holds where `path` reads, whole or not, read through the
 * path's forms as evaluation reads it: a list a fold reads in part, or the row
 * related rows hang from (`Node.Fold`'s `lookup`).
 */
export const lookupHeld = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying,
): Option.Option<unknown> => readPartial(partial, path, reads, true)

/**
 * Whether `list`, which an operator or a fold reads by its positions, is
 * refused only for a row: evaluation then answers unless it reads that row, so
 * what `partial` holds of the list settles nothing.
 */
export const refusedForRow = (
  partial: unknown,
  list: Node.PathNode,
  found: unknown,
  reads: Copying,
): boolean =>
  Node.isRefusal(found) && !Option.exists(lookupHeld(partial, list, reads), Node.isRefusal)

/**
 * The value `partial` holds whole where `path` reads: of the element its
 * binder holds, for a bound read. Given `reads`, each part is read once
 * (`readOnce.ts`) and what is found is a copy.
 */
export const lookupRead = (
  partial: unknown,
  path: Node.PathNode,
  reads?: Copying,
): Option.Option<unknown> => readPartial(partial, path, reads)
