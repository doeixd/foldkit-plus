/**
 * What a path reads of a value: each step taken by the read's forms, and the
 * value it ends at entered into the logical domain. It walks values and sees
 * no term, so evaluation asks it of an environment, and a definition asks it
 * of a value it is given in place of a read (`readLiteral.ts`).
 */
import { Option } from 'effect'
import { type Copying, fieldOnce, isStop, Stop } from './copyWalk.js'
import { formAt, heldAt } from './heldRead.js'
import { toLogicalValue } from './logicalDomain.js'
import { isList, isPart, isTable, PARTIAL_LIST } from './loweredTable.js'
import * as Node from './node.js'
import { rowAtSegment } from './pathStore.js'
import { descriptorOf, hasOwn } from './platform.js'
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
    return Node.rootOf(env)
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

/**
 * One step of a path read: a held list's row by index, else an own property;
 * null where absent. The value stepped from is first read as `form` says
 * (`heldAt`). In lazy mode (`reads`), each own property is read once by its
 * descriptor (`fieldOnce`) and any other object is read off its copy.
 */
export const readSegment = (
  current: unknown,
  segment: string,
  reads?: Copying,
  form: Node.HeldRead = 'storage',
): unknown => {
  const held = reads === undefined ? current : settled(current, reads)
  if (Node.isRefusal(held)) return held
  const value = safeHeldAt(held, form, reads)
  if (Node.isRefusal(value)) return value
  if (isTable(value)) {
    return isPart(value) ? partialList() : Option.getOrNull(rowAtSegment(value, segment))
  }
  if (value === null || value === undefined || typeof value !== 'object') return null
  if (reads === undefined) {
    try {
      const desc = descriptorOf(value, segment)
      if (desc === undefined || !desc.enumerable) return null
      if (!hasOwn(desc, 'value')) return unreadable(new Stop([], undefined))
      return desc.value
    } catch {
      return unreadable(throwingStop())
    }
  }
  const read = fieldOnce<unknown>(value, segment, reads)
  if (read === undefined) return null
  return isStop<unknown>(read) ? unreadable(read) : read.value
}

/**
 * The value at `segments`: null where a step is absent, and held values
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
    current = readSegment(current, segments[at]!, reads, formAt(forms, at))
    if (current === null || Node.isRefusal(current)) return current
  }
  if (reads !== undefined) current = whole(current, reads, rows)
  if (Node.isRefusal(current)) return current
  const leaf = safeHeldAt(current, formAt(forms, segments.length), reads)
  if (Node.isRefusal(leaf)) return leaf
  return isPart(leaf) ? partialList() : leaf
}

/**
 * `value`, which a path's read ended at, as a value of the logical domain:
 * the one way a read with no Schema (`forms` left out) enters a term, asked by
 * evaluation, the prepared interpreter and partial evaluation. A non-finite
 * number is let through for the operators to refuse. A read whose Schema says
 * how it is held retains nested storage while normalizing its text.
 */
export const enterRead = (value: unknown, forms?: Node.ReadPlan, reads?: Copying): unknown => {
  if (forms === undefined || forms.terminal === 'logical')
    return toLogicalValue(value, 'path', { allowNonFinite: true, shape: reads?.reads?.shape })
  return readDeclared(value, reads)
}

export const readSegments = (
  env: unknown,
  segments: ReadonlyArray<string>,
  reads?: Copying,
  forms?: Node.ReadPlan,
  rows = false,
): unknown => {
  const raw = readSegmentsRaw(env, segments, reads, forms?.positions, rows)
  if (Node.isRefusal(raw)) return raw
  // A set's members are converted before it is a list: two texts may read as one member.
  return rows && isList(raw) ? raw : enterRead(raw, forms, reads)
}

/** The row an operator takes of a list read by its positions (`readsRows`), as the list's own whole read gives it. */
export const enterRow =
  (forms: Node.PathNode['forms'], reads: Copying) =>
  (row: unknown): unknown =>
    // The list's forms end at the list: a row is read in storage, by the domain its path reads in.
    readSegments(row, [], reads, { positions: [], terminal: forms.terminal })

/** Whether `rows` are of a list its path reads with no Schema, so a row of it is read with none too. */
const ofFreeList = ({ over }: Node.Rows): boolean =>
  Node.RowsOver.$is('List')(over) &&
  Node.$is('Path')(over.list) &&
  over.list.forms.terminal === 'logical'

/** A fold source is lazy. Only rows that become the answer enter the term, as the list's own whole read gives them. */
export const readFoldResult = (
  rows: Node.Rows,
  result: unknown,
  reads?: Copying,
  whole?: (part: unknown) => unknown,
): unknown => {
  const single = (rows.fold.id === 'find' || rows.fold.id === 'the') && Option.isNone(rows.value)
  if ((!single && rows.fold.id !== 'keep') || Node.isRefusal(result)) return result
  const value = whole === undefined ? result : whole(result)
  if (Node.isRefusal(value)) return value
  const leaf = single ? heldAt(value, 'storage', reads?.reads?.shape) : value
  if (Node.isRefusal(leaf)) return leaf
  return ofFreeList(rows) ? enterRead(leaf, undefined, reads) : readDeclared(leaf, reads)
}
