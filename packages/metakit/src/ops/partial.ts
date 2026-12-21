/**
 * Reading a partly known environment, for the readers of one
 * (`residualizeNode`, `judgeNode`): a value is known only where the
 * environment holds it whole.
 */
import { Option, Redacted, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { readValue } from '../nodeText.js'
import { formAt, heldAt } from '../heldRead.js'
import * as Path from '../path.js'
import { readerAst } from '../pathSchema.js'
import { isHeldList, rowAtSegment } from '../pathStore.js'
import { isPlainObject } from '../plain.js'
import { copyRead, onTheWay } from '../readOnce.js'
import { type Copying, fieldOnce, isStop } from '../copyWalk.js'
import { normalizeRead, unreadable } from './eval.js'
import { present } from '../schemaAdmits.js'

const ownField = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined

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
  value: Readonly<Record<string, unknown>>,
  struct: SchemaAST.Objects,
  open: Set<object>,
): boolean =>
  // A Record declares no keys, so no partial value can be known to hold them all.
  struct.indexSignatures.length === 0 &&
  struct.propertySignatures.every(property => {
    if (typeof property.name !== 'string') return false
    const held = Object.hasOwn(value, property.name) ? value[property.name] : undefined
    return held !== undefined && isWhole(held, Option.some(property.type), open)
  })

const narrowsToVariant = (
  value: Readonly<Record<string, unknown>>,
  structs: ReadonlyArray<SchemaAST.Objects>,
): Option.Option<SchemaAST.Objects> => {
  const compatible = structs.filter(struct =>
    struct.propertySignatures.every(property => {
      if (typeof property.name !== 'string') return true
      if (!SchemaAST.isLiteral(property.type)) return true
      if (!Object.hasOwn(value, property.name)) return true
      return value[property.name] === property.type.literal
    }),
  )
  if (compatible.length !== 1) return Option.none()
  const only = compatible[0]!
  const pinnedByLiteral = only.propertySignatures.some(
    property =>
      typeof property.name === 'string' &&
      SchemaAST.isLiteral(property.type) &&
      Object.hasOwn(value, property.name) &&
      value[property.name] === property.type.literal,
  )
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
    onSome: list => present(list).map(readerAst),
  })
  if (members.some(isOpaqueMember)) return () => Option.none()
  const lists = members.map(unwrapSuspend).filter(SchemaAST.isArrays)
  if (lists.length !== 1) return () => Option.none()
  const { elements, rest } = lists[0]!
  const after = rest.length === 1 ? Option.some(rest[0]!) : Option.none()
  return index => (index < elements.length ? Option.some(elements[index]!) : after)
}

const relatedPrefix = Node.relatedSegment('')

/**
 * Whether every set of related rows `row` holds (`{ rows, whole }` under a
 * `<relation>` key, which its Schema does not declare) is held whole: both
 * keys present and each row whole. No Schema describes a related row here,
 * so one that is a plain object is never known whole; a fold over them reads
 * the slot itself (`partialRows`), judging each row by its body's reads.
 */
const relatedWhole = (row: Readonly<Record<string, unknown>>, open: Set<object>): boolean =>
  Object.keys(row).every(key => {
    if (!key.startsWith(relatedPrefix) || row[key] === undefined) return true
    const slot = row[key]
    return (
      isPlainObject(slot) &&
      Array.isArray(slot['rows']) &&
      slot['whole'] === true &&
      isWhole(slot['rows'], Option.none(), open)
    )
  })

const listWhole = (
  rows: ReadonlyArray<unknown>,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
): boolean => {
  const elementAt = elementAsts(ast)
  for (let index = 0; index < rows.length; index++) {
    if (!Object.hasOwn(rows, index) || !isWhole(rows[index], elementAt(index), open)) return false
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
    onSome: a => present(a).map(m => unwrapSuspend(readerAst(m))),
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
): boolean => {
  const members = membersOf(ast)
  const structs = members.flatMap(m => {
    const fields = Option.map(classFields(m), unwrapSuspend)
    return Option.isSome(fields) && SchemaAST.isObjects(fields.value) ? [fields.value] : []
  })
  if (structs.length > 0) {
    if (members.some(m => Option.isNone(classFields(m)) && isOpaqueMember(m))) return false
    const record = value as Readonly<Record<string, unknown>>
    if (!relatedWhole(record, open)) return false
    if (structs.length === 1) return structWhole(record, structs[0]!, open)
    return Option.exists(narrowsToVariant(record, structs), struct =>
      structWhole(record, struct, open),
    )
  }
  if (ArrayBuffer.isView(value)) return true
  const record = value as Readonly<Record<string, unknown>>
  return Object.keys(record).every(key => isWhole(record[key], Option.none(), open))
}

/**
 * Whether `value` is all of what `ast` describes; `open` holds the values
 * the walk is inside. A value that holds itself is never known whole, as no
 * reader walks one forever: the read-once walk refuses a plain one, and reads a `Map` or a
 * class instance in place, so the walk here stops at one it is already in,
 * and evaluation reads it and answers.
 */
const isWhole = (value: unknown, ast: Option.Option<SchemaAST.AST>, open: Set<object>): boolean => {
  if (value === null || typeof value !== 'object') return true
  if (open.has(value)) return false
  open.add(value)
  const whole = objectWhole(value, ast, open)
  open.delete(value)
  return whole
}

const objectWhole = (
  value: object,
  ast: Option.Option<SchemaAST.AST>,
  open: Set<object>,
): boolean => {
  const unwrapped = Path.readable(value)
  if (!Object.is(unwrapped, value)) return isWhole(unwrapped, ast, open)
  if (Redacted.isRedacted(value)) return isWhole(Redacted.value(value), redactedInnerAst(ast), open)
  if (Array.isArray(value)) return listWhole(value, ast, open)
  if (isHeldList(value)) return value.whole && listWhole(value.toArray(), ast, open)
  if (value instanceof Set) {
    const elementAt = elementAsts(ast)
    for (const element of value) {
      if (!isWhole(element, elementAt(0), open)) return false
    }
    return true
  }
  if (value instanceof Map) {
    const { key: keyAst, value: valueAst } = mapAsts(ast)
    for (const [k, v] of value) {
      if (!isWhole(k, keyAst, open) || !isWhole(v, valueAst, open)) return false
    }
    return true
  }
  if (!isPlainObject(value)) return classInstanceWhole(value, ast, open)
  if (!relatedWhole(value, open)) return false
  if (Option.isNone(ast)) return false
  const members = present(ast.value).map(readerAst)
  if (members.some(isOpaqueMember)) return false
  const structs = members.map(unwrapSuspend).filter(SchemaAST.isObjects)
  if (structs.length === 1) return structWhole(value, structs[0]!, open)
  if (structs.length > 1) {
    return Option.exists(narrowsToVariant(value, structs), struct =>
      structWhole(value, struct, open),
    )
  }
  return false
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
      const held = onTheWay(current, reads)
      if (isStop<unknown>(held)) return Option.some(unreadable(held))
      current = held
    }
    // A form the Schema contradicts refuses as evaluation does.
    current = heldAt(current, formAt(forms, at))
    if (Node.isRefusal(current)) return Option.some(current)
    // A none is a value: what is read through it is null.
    if (current === null) return Option.some(null)
    if (isHeldList(current)) {
      // The index of a row among the known rows of a longer list is not its index.
      if (!current.whole) return Option.none()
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
    const copy = copyRead(current, reads)
    if (isStop<unknown>(copy)) return Option.some(unreadable(copy))
    current = copy
  }
  current = heldAt(current, formAt(forms, segments.length))
  if (Node.isRefusal(current)) return Option.some(current)
  if (current === undefined) return Option.none()
  return raw || isWhole(current, ast, new Set())
    ? Option.some(raw ? normalizeRead(current) : readValue(current))
    : Option.none()
}

/** `owner`'s own property `segment`, read once by its descriptor where `reads` is given; undefined where it holds none, or the path refusal where no copy reads it. */
const ownAt = (owner: object, segment: string, reads: Copying | undefined): unknown => {
  if (reads === undefined)
    return Object.hasOwn(owner, segment) ? (owner as Record<string, unknown>)[segment] : undefined
  const read = fieldOnce<unknown>(owner, segment, reads)
  if (read === undefined) return undefined
  return isStop<unknown>(read) ? unreadable(read) : read.value
}

const readPartial = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying | undefined,
  raw = false,
): Option.Option<unknown> =>
  path.bound === undefined
    ? lookupPartial(Node.rootOf(partial), path.segments, path.ast, raw, reads, path.forms)
    : Option.flatMap(Node.held(partial, path.bound), element =>
        lookupPartial(element, path.segments, path.ast, raw, reads, path.forms, true),
      )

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
 * The value `partial` holds whole where `path` reads: of the element its
 * binder holds, for a bound read. Given `reads`, each part is read once
 * (`readOnce.ts`) and what is found is a copy.
 */
export const lookupRead = (
  partial: unknown,
  path: Node.PathNode,
  reads?: Copying,
): Option.Option<unknown> => {
  const found = readPartial(partial, path, reads)
  return path.set === undefined ? found : Option.map(found, path.set.read)
}
