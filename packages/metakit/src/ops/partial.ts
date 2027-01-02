/**
 * Reading a partly known environment, for the readers of one
 * (`residualizeNode`, `judgeNode`): a value is known only where the
 * environment holds it whole.
 */
import { Option, type SchemaAST } from 'effect'
import * as Node from '../node.js'
import { formAt, observed } from '../heldRead.js'
import * as Path from '../path.js'
import { isList, isPart, isTable } from '../loweredTable.js'
import { rowAtSegment } from '../pathStore.js'
import { isArray, some } from '../platform.js'
import { isUndeclared } from '../logicalGuide.js'
import { positionalList } from '../listElement.js'
import { elementOf } from '../readWhole.js'
import { fitsLiteral } from '../unheld.js'
import { copyRead, listRead, onTheWay } from '../readOnce.js'
import { type Copying, isStop } from '../copyWalk.js'
import { applyCallOp, evaluateWith, normalizeRead, passesRefusal, readsRows } from './eval.js'
import { argumentOf } from './foreignArgument.js'
import { someNode } from './waits.js'
import { isReading, storedRows } from '../placeReading.js'
import { openedWhole } from '../termValue.js'
import {
  checkLeafReadable,
  enterRead,
  asMade,
  needsRowRead,
  readsMade,
  ownAt,
  safeHeldAt,
  safeRootOf,
  undeclaredStep,
  unreadable,
} from '../pathRead.js'
import { isWhole } from './heldWhole.js'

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
    current = safeHeldAt(current, formAt(forms, at), reads)
    if (Node.isRefusal(current)) return Option.some(current)
    // A none is a value: what is read through it is null.
    if (current === null) return Option.some(null)
    if (isTable(current)) {
      // The index of a row among the known rows of a longer list is not its index.
      if (isPart(current)) return Option.none()
      const row = rowAtSegment(current, segment)
      if (Option.isNone(row)) return Option.some(null)
      current = observed(row.value)
      if (Node.isRefusal(current)) return Option.some(current)
      continue
    }
    if (current === undefined || typeof current !== 'object') return Option.none()
    const refused = undeclaredStep(current, reads)
    if (refused !== undefined) return Option.some(refused)
    const next = ownAt(current, segment, reads, undefined)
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

const readPartial = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying | undefined,
  raw = false,
): Option.Option<unknown> => {
  // Rows a term made are values of a term: a Schema says how a stored one is read, and no more of these.
  const isMade = readsMade(path, reads)
  const positions = isMade ? asMade(path) : path.forms.positions
  const found = heldAtPath(partial, path, reads, raw || isMade, positions)
  return raw || isMade
    ? found
    : Option.map(found, value => (Node.isRefusal(value) ? value : enterRead(value, path, reads)))
}

/**
 * Says for the reads of a fold's body whether its rows are ones a term made (`Copying.computed`), as
 * evaluation does: those of any list but one `partial` holds as it is stored, which its rows are read
 * from by their Schema. A list a fact settles is a term's.
 */
export const noteRows = (
  rows: Node.Rows,
  partial: unknown,
  foreign: Node.ForeignImplementations,
  reads: Copying,
): void => {
  if (!Node.RowsOver.$is('List')(rows.over)) return
  const list = Node.rowsSource(rows.over)
  const computed = (reads.computed ??= new Set())
  const lookup = lookupSource(partial, foreign, reads)
  const isStored = Option.exists(
    lookup(list),
    held => Option.isSome(storedRows(held)) || needsRowRead(list),
  )
  if (isStored) computed.delete(rows.binder)
  else computed.add(rows.binder)
}

/**
 * The answer of `op` over `values`, all known. An operator that takes a row of a list by its position
 * is given the list as stored. Sets order their members after conversion, so only a member that
 * stayed as held needs the path to read it.
 */
export const applyKnown = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  partial: unknown,
  reads: Copying,
): unknown => {
  const list = readsRows(op, args)
  if (list === undefined || Node.isRefusal(values[0])) return applyCallOp(op, values, args, reads)
  const stored = readsMade(list, reads)
    ? Option.none()
    : Option.filter(lookupHeld(partial, list, reads), isList)
  return Option.match(stored, {
    onNone: () =>
      applyCallOp(
        op,
        values,
        needsRowRead(list) ? args : [Node.Lit({ value: values[0] }), ...args.slice(1)],
        reads,
      ),
    onSome: held => applyCallOp(op, [held, ...values.slice(1)], args, reads),
  })
}

/** What evaluation gives for `node`, a reading where it gives one; none where `partial` lacks part of what it reads. */
const evaluated = (
  node: Node.Node,
  partial: unknown,
  foreign: Node.ForeignImplementations,
  reads: Copying,
): Option.Option<unknown> => {
  // The rows of a fold inside `node` are part of its list, which is asked whole.
  const inside = new Set<Node.Binder>()
  const isInner = ({ bound }: Node.PathNode): boolean => bound !== undefined && inside.has(bound)
  const isLacking = (at: Node.Node): boolean => {
    if (Node.$is('Path')(at)) return !isInner(at) && Option.isNone(lookupRead(partial, at, reads))
    if (!Node.$is('Rows')(at)) return Node.$is('Opaque')(at)
    // A fold is met before what is in it.
    inside.add(at.binder)
    return Node.RowsOver.$is('Related')(at.over)
  }
  return someNode(node, isLacking)
    ? Option.none()
    : Option.some(evaluateWith(foreign, reads)(node, partial, 'term'))
}

/**
 * What an implementation is given for argument `index` of a call of `op`, where that argument is
 * declared as a class: what evaluation hands it. None where `partial` lacks part of what `arg` reads.
 */
export const heldArgument = (
  op: Node.ForeignOp,
  index: number,
  arg: Node.Node,
  partial: unknown,
  foreign: Node.ForeignImplementations,
  reads: Copying,
): Option.Option<unknown> =>
  Option.map(evaluated(arg, partial, foreign, reads), value => argumentOf(op, index, value))

/**
 * What evaluation gives for the call of `op` where one of its operands, known as `values`, is refused for a
 * part the operator does not look at (`passesRefusal`). None where `partial` lacks part of it, and
 * where evaluation refuses it too.
 */
export const answeredBeside = (
  op: Node.AnyOp,
  args: ReadonlyArray<Node.Node>,
  values: ReadonlyArray<unknown>,
  partial: unknown,
  foreign: Node.ForeignImplementations,
  reads: Copying,
): Option.Option<unknown> =>
  passesRefusal(op, values)
    ? Option.filter(
        Option.map(evaluated(Node.Call({ op, args }), partial, foreign, reads), openedWhole),
        value => !Node.isRefusal(value),
      )
    : Option.none()

/** An opaque dependency needs evidence that a value is present, without entering it as a term. */
const heldAtPath = (
  partial: unknown,
  path: Node.PathNode,
  reads: Copying | undefined,
  raw: boolean,
  positions: ReadonlyArray<Node.HeldRead>,
): Option.Option<unknown> => {
  if (path.bound === undefined) {
    const root = safeRootOf(partial)
    if (Node.isRefusal(root)) return Option.some(root)
    return lookupPartial(root, path.segments, path.ast, raw, reads, positions)
  }
  return Option.flatMap(Node.held(partial, path.bound), element =>
    lookupPartial(element, path.segments, path.ast, raw, reads, positions, true),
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
 * `lookupHeld` for any source of a fold. A term that passes a list on (`keep`, an `If`) gives its
 * rows as they are stored, so its reading is asked of evaluation, where `partial` holds all it reads.
 */
export const lookupSource =
  (partial: unknown, foreign: Node.ForeignImplementations, reads: Copying) =>
  (source: Node.Node): Option.Option<unknown> => {
    if (!Node.$is('Path')(source))
      return Option.filter(evaluated(source, partial, foreign, reads), isReading)
    // A list inside a row a term made is already read, for the fold's body and its result alike.
    return readsMade(source, reads) ? Option.none() : lookupHeld(partial, source, reads)
  }

/**
 * Whether `list`, which an operator or a fold reads by its positions, is
 * refused only for a row: evaluation then answers unless it reads that row, so
 * what `partial` holds of the list settles nothing. A set is refused whole.
 */
export const refusedForRow = (
  partial: unknown,
  list: Node.PathNode,
  found: unknown,
  reads: Copying,
): boolean => Node.isRefusal(found) && Option.exists(lookupHeld(partial, list, reads), isList)

/** A path in place of a whole list would read a row by its position, which may refuse an undeclared Option. */
export const addsRowRead = (op: Node.AnyOp, path: Node.PathNode): boolean =>
  readsRows(op, [path]) !== undefined &&
  Option.exists(path.ast, ast => Option.isSome(positionalList(ast)) || isUndeclared(elementOf(ast)))

// A choice can pass on a list without reading it as a path does at the head of a fold.
export const addsFoldRead = (rows: Node.Rows, source: Node.Node): boolean =>
  Node.RowsOver.$is('List')(rows.over) && !Node.$is('Path')(rows.over.list) && needsRowRead(source)

/** An open index still needs its path if a row the list holds cannot be a literal on its own. */
export const losesRowRead = (value: unknown): boolean =>
  isArray(value) && some(value, row => !fitsLiteral(row))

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
