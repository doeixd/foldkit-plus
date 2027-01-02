/**
 * What a path reads of a value: each step taken by the read's forms, and the
 * value it ends at entered into the logical domain. It walks values and sees
 * no term, so evaluation asks it of an environment, and a definition asks it
 * of a value it is given in place of a read (`readLiteral.ts`).
 */
import { Option } from 'effect'
import { type Copying, fieldOnce, isObject, isStop, shapeOnce, Stop } from './copyWalk.js'
import { formAt, heldAt, observed } from './heldRead.js'
import { toLogicalValue } from './logicalDomain.js'
import { askPlaceReaders } from './keptSchemas.js'
import { isUndeclared } from './logicalGuide.js'
import { isList, isPart, isTable, PARTIAL_LIST } from './loweredTable.js'
import { suppliedRefusal } from './made.js'
import * as Node from './node.js'
import { readValue } from './nodeText.js'
import { rowAtSegment } from './pathStore.js'
import { stepsIntoOption } from './loweredOption.js'
import { descriptorOf, hasOwn } from './platform.js'
import { UNDECLARED_OPTION } from './portable.js'
import { elementBy, enterAtEnd } from './enterPlace.js'
import { elementOf, type Position, readAtEnd, readElement } from './readWhole.js'
import { readDeclared } from './readDeclared.js'
import { copyRead, leafStop, listRead, onTheWay } from './readOnce.js'

/** Reading a list the environment holds in part as the list: its size, order and indices are not the list's. Every evaluation of a list reads it through a path, so this is the one place that refuses it. */
const partialList = (): Node.Refusal =>
  new Node.Refusal({ reason: 'unsupported', at: 'path', detail: PARTIAL_LIST })

/** The refusal of a part of the environment no copy reads: an accessor, a property no decoded value holds, a read that throws. */
export const unreadable = (stop: Stop<unknown>): Node.Refusal =>
  new Node.Refusal({
    reason: 'unsupported',
    at: 'path',
    detail: stop.kind ?? 'an accessor or a property no decoded value holds, which no reader runs',
  })

/** The refusal of a step from `owner`, where `owner` is an Option no Schema declares (`stepsIntoOption`). */
export const undeclaredStep = (owner: object, reads?: Copying): Node.Refusal | undefined => {
  try {
    return stepsIntoOption(owner, reads?.reads?.shape)
      ? new Node.Refusal({ reason: 'unsupported', at: 'path', detail: UNDECLARED_OPTION })
      : undefined
  } catch {
    return unreadable(throwingStop())
  }
}

const throwingStop = (): Stop<unknown> => new Stop([], 'a value whose reading throws')

/** `onTheWay` guarded against throwing `getPrototypeOf` traps and revoked proxies. */
export const safeOnTheWay = (value: unknown, reads: Copying): unknown => {
  try {
    return onTheWay(value, reads)
  } catch {
    return throwingStop()
  }
}

const safeListRead = (value: unknown, reads: Copying): unknown => {
  try {
    return listRead(value, reads)
  } catch {
    return throwingStop()
  }
}

/** `heldAt` guarded against throwing descriptor/prototype traps and revoked proxies. */
export const safeHeldAt = (value: unknown, form: Node.HeldRead, reads?: Copying): unknown => {
  try {
    return heldAt(value, form, reads?.reads?.shape)
  } catch {
    return unreadable(throwingStop())
  }
}

/** `Node.rootOf` guarded against revoked proxies and throwing descriptor traps. */
export const safeRootOf = (env: unknown): unknown => {
  try {
    return observed(Node.rootOf(env))
  } catch {
    return unreadable(throwingStop())
  }
}

export const checkLeafReadable = (value: unknown, reads: Copying): Node.Refusal | undefined => {
  const stop = leafStop(value, reads)
  return stop === undefined ? undefined : unreadable(stop)
}

/**
 * `value` walked once in `reads` (`readOnce.ts`), or the refusal of one no
 * walk reads: whole, or, for the list a fold takes its rows from (`rows`), by
 * its positions, its rows left to the fold.
 */
export const whole = (value: unknown, reads: Copying, rows = false): unknown => {
  const copy = rows ? safeListRead(value, reads) : copyRead(value, reads)
  if (isStop<unknown>(copy)) return unreadable(copy)
  return checkLeafReadable(copy, reads) ?? copy
}

/** A value on a path as `reads` walks it (`onTheWay`), or the refusal of one no copy reads. */
const settled = (value: unknown, reads: Copying): unknown => {
  const held = safeOnTheWay(value, reads)
  return isStop<unknown>(held) ? unreadable(held) : held
}

/** What a step finds where the value stepped from holds nothing by that name. */
const MISSING: unique symbol = Symbol('missing')

/** One step of a path read (`stepTo`), null where the place is missing. */
export const readSegment = (
  current: unknown,
  segment: string,
  reads?: Copying,
  form?: Node.HeldRead,
): unknown => {
  const next = stepTo(current, segment, reads, form)
  return next === MISSING ? null : next
}

/**
 * One step of a path read: a held list's row by index, else an own property;
 * `MISSING` where the value holds neither, null under a null. The value stepped from is first read as `form` says
 * (`heldAt`). In lazy mode (`reads`), each own property is read once by its
 * descriptor (`fieldOnce`) and any other object is read off its copy.
 */
const stepTo = (
  current: unknown,
  segment: string,
  reads?: Copying,
  form: Node.HeldRead = 'storage',
): unknown => {
  const held = reads === undefined ? observed(current) : settled(current, reads)
  if (Node.isRefusal(held)) return held
  const value = safeHeldAt(held, form, reads)
  if (Node.isRefusal(value)) return value
  if (isTable(value)) {
    return isPart(value)
      ? partialList()
      : observed(Option.getOrElse(rowAtSegment(value, segment), () => MISSING))
  }
  if (value === null || value === undefined) return null
  if (typeof value !== 'object') return MISSING
  const refused = undeclaredStep(value, reads)
  if (refused !== undefined) return refused
  return ownAt(value, segment, reads, MISSING)
}

/** Total and partial reads distinguish a missing descriptor from its value differently. */
export const ownAt = (
  value: object,
  segment: string,
  reads: Copying | undefined,
  missing: unknown,
): unknown => {
  if (reads === undefined) {
    try {
      const desc = descriptorOf(value, segment)
      if (desc === undefined) return missing
      if (!hasOwn(desc, 'value')) return unreadable(new Stop([], undefined))
      return observed(desc.value)
    } catch {
      return unreadable(throwingStop())
    }
  }
  const read = fieldOnce<unknown>(value, segment, reads)
  if (read === undefined) return missing
  return isStop<unknown>(read) ? unreadable(read) : observed(read.value)
}

/**
 * The value at `segments`: `MISSING` where a step is, and held values
 * (`Option`, `Set`) read through the single boundary, each position as
 * `forms` says (storage where it says nothing: `Node.PathNode.forms`). A
 * list held in part is refused wherever it ends the read, inside an `Option`
 * included. In lazy mode (`reads`) each part on the way is read once and the
 * value read is walked whole, but the list a fold takes its rows from
 * (`rows`), whose positions alone are read.
 */
const readSegmentsRaw = (
  env: unknown,
  segments: ReadonlyArray<string>,
  reads?: Copying,
  forms?: ReadonlyArray<Node.HeldRead>,
  rows = false,
): unknown => {
  let current: unknown = env
  for (let at = 0; at < segments.length; at++) {
    current = stepTo(current, segments[at]!, reads, formAt(forms, at))
    if (current === null || current === MISSING || Node.isRefusal(current)) return current
  }
  current = reads === undefined ? observed(current) : whole(current, reads, rows)
  if (Node.isRefusal(current)) return current
  const leaf = safeHeldAt(current, formAt(forms, segments.length), reads)
  if (Node.isRefusal(leaf)) return leaf
  return isPart(leaf) ? partialList() : leaf
}

// Standalone projections and partial fold answers may have no evaluation traversal.
const readShape = (value: unknown, reads?: Copying) =>
  reads?.reads?.shape ?? (isObject(value) ? shapeOnce(suppliedRefusal) : undefined)

/**
 * `value`, which a path's read ended at, as a value of the logical domain:
 * the one way a read with no Schema (`forms` left out) enters a term, asked by
 * evaluation, the prepared interpreter and partial evaluation. A non-finite
 * number is let through for the operators to refuse. A read whose Schema says
 * how it is held retains nested storage while normalizing its text.
 */
export const enterRead = (value: unknown, as?: ReadAs, reads?: Copying): unknown => {
  const shape = readShape(value, reads)
  if (as === undefined || as.forms.terminal === 'logical')
    return toLogicalValue(value, 'path', { allowNonFinite: true, shape })
  return Option.isSome(as.ast) ? readAtEnd(as.ast.value, value, shape) : readDeclared(value, shape)
}

/** How a path reads what it ends at: its plan, and the Schema of the place where it has one. */
type ReadAs = Pick<Node.PathNode, 'forms' | 'ast'>

/** `readSegments` with no copy, which also says that a place is missing: one reading for both, so they are of one value. */
export const readPresent = (env: unknown, path: Node.PathNode): Option.Option<unknown> => {
  const raw = readSegmentsRaw(env, path.segments, undefined, path.forms.positions)
  if (raw === MISSING) return Option.none()
  return Option.some(Node.isRefusal(raw) ? raw : enterRead(raw, path))
}

const orNull = (raw: unknown): unknown => (raw === MISSING ? null : raw)

export const readSegments = (
  env: unknown,
  segments: ReadonlyArray<string>,
  reads?: Copying,
  as?: ReadAs,
  rows = false,
): unknown => {
  const raw = orNull(readSegmentsRaw(env, segments, reads, as?.forms.positions, rows))
  if (Node.isRefusal(raw)) return raw
  // A set's members are converted before it is a list: two texts may read as one member.
  return rows && isList(raw) ? raw : enterRead(raw, as, reads)
}

/** How `path` reads a value a term made: it is read already, so nothing on the way or at the end is opened. */
export const asMade = ({ segments }: Node.PathNode): ReadonlyArray<Node.HeldRead> =>
  Array.from({ length: segments.length + 1 }, () => 'exact')

/** What `path` reads of a row a term made (`readsMade`). */
export const readMade = (
  row: unknown,
  path: Node.PathNode,
  reads: Copying,
  rows = false,
): unknown => readValue(orNull(readSegmentsRaw(row, path.segments, reads, asMade(path), rows)))

/** Whether `path` reads a row a term made: a value of a term already, and so is each part of it, which no Schema reads again. */
export const readsMade = (path: Node.PathNode, reads: Copying | undefined): boolean =>
  path.bound !== undefined && reads?.computed?.has(path.bound) === true

/** A path's read as a term holds it: a list or a record that a Schema declares, as a reading of it. */
export const readHeld = (
  env: unknown,
  path: Node.PathNode,
  reads: Copying,
  rows = false,
): unknown => {
  const raw = orNull(readSegmentsRaw(env, path.segments, reads, path.forms.positions, rows))
  return Node.isRefusal(raw) || (rows && isList(raw)) ? raw : enterHeld(raw, path, reads)
}

/** `value`, which `as` reads, as a term holds it. */
export const enterHeld = (value: unknown, as: ReadAs, reads: Copying): unknown =>
  as.forms.terminal === 'declared' && Option.isSome(as.ast)
    ? enterAtEnd(as.ast.value, value, readShape(value, reads))
    : enterRead(value, as, reads)

/** A declared place opens its own Option. At an Unknown place the guide keeps values intact,
 * so the path must refuse an Option at the row itself before handing it to the guide. */
const elementForm = (list: ReadAs, position?: Position): Node.HeldRead => {
  if (list.forms.terminal !== 'declared' || Option.isNone(list.ast)) return 'storage'
  if (isUndeclared(askPlaceReaders().openedGuideOf(list.ast.value))) return 'storage'
  return isUndeclared(elementOf(list.ast.value, position)) ? 'value' : 'exact'
}

/** The row an operator takes of a list read by its positions (`readsRows`), as the list's own whole read gives it. */
export const enterRow = (list: ReadAs, reads: Copying, position?: Position) => {
  const forms = [elementForm(list, position)]
  return (row: unknown): unknown => {
    const held = readSegmentsRaw(row, [], reads, forms)
    if (Node.isRefusal(held)) return held
    return list.forms.terminal === 'declared' && Option.isSome(list.ast)
      ? elementBy(list.ast.value, held, readShape(held, reads), position)
      : enterElement(held, list, reads)
  }
}

/** An element of the list `list` reads, which this has read already. */
const enterElement = (held: unknown, list: ReadAs, reads?: Copying): unknown =>
  list.forms.terminal === 'declared' && Option.isSome(list.ast)
    ? readElement(list.ast.value, held, readShape(held, reads))
    : enterRead(held, { forms: list.forms, ast: Option.none() }, reads)

/** The path `rows` are read through, where they are of a list a path reads. */
const listOfRows = ({ over }: Node.Rows): Node.PathNode | undefined =>
  Node.RowsOver.$is('List')(over) && Node.$is('Path')(over.list) ? over.list : undefined

/** A single selected row can pass its own reading on to a write. */
export const takesOne = (rows: Node.Rows): boolean =>
  rows.fold.id === 'find' || rows.fold.id === 'the'

/** A fold source is lazy. Only rows that become the answer enter the term, as the list's own whole read gives them. */
export const readFoldResult = (
  rows: Node.Rows,
  result: unknown,
  reads?: Copying,
  whole?: (part: unknown) => unknown,
): unknown => {
  const single = takesOne(rows) && Option.isNone(rows.value)
  const givesList = rows.fold.id === 'keep' || rows.fold.id === 'patch'
  if ((!single && !givesList) || Node.isRefusal(result)) return result
  const value = whole === undefined ? result : whole(result)
  if (Node.isRefusal(value)) return value
  const list = listOfRows(rows)
  const form = list === undefined ? 'storage' : elementForm(list)
  const leaf = single ? heldAt(value, form, reads?.reads?.shape) : value
  if (Node.isRefusal(leaf)) return leaf
  if (list === undefined) return readDeclared(leaf, readShape(leaf, reads))
  return single ? enterElement(leaf, list, reads) : enterRead(leaf, list, reads)
}
