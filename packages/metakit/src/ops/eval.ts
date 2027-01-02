/** Absent keys read as null. A null condition chooses neither branch. Each call carries its own evaluator. */
import { ifArm } from '../ifArm.js'
import { Option, type SchemaAST } from 'effect'
import { fieldList, literalFields } from '../recordFields.js'
import { type Authentic, isAuthentic } from '../made.js'
import * as Node from '../node.js'
import { argumentOf } from './foreignArgument.js'
import { askNode } from '../nodeTree.js'
import { givenTable } from '../optionReads.js'
import { literalGives } from '../logicalDomain.js'
import {
  enterHeld,
  enterRead,
  enterRow,
  readsMade,
  readFoldResult,
  readHeld,
  readMade,
  safeRootOf,
  takesOne,
  unreadable,
  whole,
} from '../pathRead.js'
import { type Copying, isObject, isStop, reading } from '../copyWalk.js'
import { append, map } from '../platform.js'
import { comparingFields } from '../plainOption.js'
import { comparesWhole, comparisonOf } from '../readOnce.js'
import { listCall } from '../listEdit.js'
import { at } from './rows.js'
import { isList, readFields, unorderedList } from '../loweredTable.js'
import type { Position } from '../readWhole.js'
import { type AsGuides, enteredAs } from './enteredAs.js'
import { isReading } from '../placeReading.js'
import { givenTo, isUnopened, itemsMade, madeOf, openedWhole } from '../termValue.js'
import { applyForeign, frameOf, EMPTY_FOREIGN } from '../implementationTable.js'
import { askPlaceReaders } from '../keptSchemas.js'
import { readOperands, rowsOpened } from './operands.js'
import { matchArm } from './matchArm.js'

export const normalizeRead = (value: unknown): unknown => (Object.is(value, -0) ? 0 : value)

/** What a literal node's value reads as: `undefined` is null, `-0` is 0. */
export const valueOf = (value: unknown): unknown =>
  value === undefined ? null : normalizeRead(value)

export type { ForeignImplementation, ForeignImplementations } from '../node.js'

type CallAwareOp = Node.Op & {
  /** `value.as`: the guides of `place`, by which it reads a value. The operator brings what makes them, so a page without it holds none. */
  readonly guidesOf?: (place: unknown) => AsGuides | undefined
  readonly evaluateRows?: (
    values: ReadonlyArray<unknown>,
    enter: (row: unknown) => unknown,
  ) => unknown
}

/** The source path for a positional list read. Unvisited rows never undergo conversion. */
export const readsRows = (
  op: Node.AnyOp,
  args: ReadonlyArray<Node.Node>,
): Node.PathNode | undefined => {
  if (Node.isForeign(op) || (op as CallAwareOp).evaluateRows === undefined) return undefined
  const list = args[0]
  if (list !== undefined && Node.$is('Path')(list)) return list
  return undefined
}

/** Apply `op` to evaluated `values`, converting the row `arr.at` gives of a list `args` read. */
export const applyCallOp = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads?: Copying,
): unknown => openedWhole(applyHeld(op, values, args, reads))

/** The position a call of `list` at `index` names; none for an operator that takes no index. */
const positionIn = ([list, index]: ReadonlyArray<unknown>): Position | undefined =>
  isList(list) && typeof index === 'number' ? { index: index + 0, length: list.length } : undefined

const compared = (value: unknown, traversal: Copying): unknown => {
  if (Node.isRefusal(value)) return value
  const copy = comparisonOf(value, traversal)
  return isStop<unknown>(copy) ? unreadable(copy) : copy
}

/** A Match screens the same declared symbol fields as equality before choosing an arm. */
export const matchSubject = (
  read: (reads: Copying) => unknown,
  reads: Copying = reading(),
): unknown => {
  const shape = reads.reads?.shape
  const value = comparingFields(shape, () => openedWhole(read(reads)))
  return shape?.fields?.declared === undefined ? value : compared(value, reads)
}

/** Only a traversal owns a snapshot. Direct callers supply evaluated operands. */
const applyHeld = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  traversal?: Copying,
): unknown => {
  const { evaluateRows: withRows } = op as CallAwareOp
  if (traversal && comparesWhole(op.id) && (isObject(values[0]) || isObject(values[1])))
    return Node.apply(
      op,
      map(values, value => compared(value, traversal)),
    )
  if (withRows === undefined) return Node.apply(op, values)
  if (!isAuthentic('op', op)) return Node.unmadeOp(op)
  const [given, ...others] = values
  const made = itemsMade(given)
  if (made !== undefined)
    return Node.applying(op, [made, ...others], checked => withRows(checked, row => row))
  const held = isReading(given) ? Option.getOrUndefined(given.list()) : undefined
  // A list a term only passes on is read by its place still, a row at a time.
  if (isReading(given) && held !== undefined)
    return Node.applying(op, [held, ...others], checked =>
      withRows(checked, row => given.element(row, positionIn(checked))),
    )
  const reads = traversal ?? reading()
  const list = readsRows(op, args)
  return Node.applying(op, [openedWhole(given), ...others], checked =>
    list === undefined || rowsOpened(given, list, reads)
      ? op.evaluate(checked)
      : withRows(checked, enterRow(list, reads, positionIn(checked))),
  )
}

export { EVALUATION_VERSION } from '../evaluationVersion.js'

/** Only an opaque term carries a view. Its nested terms share this traversal. */
export const runOpaque = (
  node: Node.Opaque,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
): unknown => {
  if (node.gives.kind === 'state') return storedState(node)
  const answer = node.gives.view(node.run, env, foreign, reads, (body, at) =>
    evalNode(body, at, foreign, reads),
  )
  return isStop<unknown>(answer) ? unreadable(answer) : answer
}

/** Evaluate to a value, null or a refusal. Paths and opaque views share a single traversal that rejects accessors without invoking them. */
export const evalNode = (
  node: Node.Node,
  env: unknown,
  foreign: Node.ForeignImplementations = EMPTY_FOREIGN,
  reads: Copying = reading(),
): unknown => {
  const asked = askNode(node)
  if (Node.isRefusal(asked)) return asked
  const table = givenTable(foreign)
  return Node.isRefusal(table) ? table : openedWhole(evalRead(asked, env, table, reads))
}

/**
 * The evaluation a step runs by (`stepWith`), with `foreign`: `evalNode` at
 * a place that takes a term, and at one that takes a stored state, what a
 * node that gives one leaves there, as it is stored.
 */
export const evaluateWith = (
  foreign: Node.ForeignImplementations = EMPTY_FOREIGN,
  reads?: Copying,
): Node.Evaluate => {
  const table = givenTable(foreign)
  if (Node.isRefusal(table)) return () => table
  return (node, env, takes) => {
    const asked = askNode(node)
    return Node.isRefusal(asked) ? asked : evalAs(takes, asked, env, table, reads ?? reading())
  }
}

const evalAs = (
  takes: Node.OpaqueGives['kind'] | undefined,
  node: Node.Node,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
): unknown => {
  if (takes === 'state') {
    if (Node.$is('Lit')(node)) return valueOf(node.value)
    if (listCall(node)) return evalRead(node, env, foreign, reads, true)
    const each: Node.Evaluate = (body, at, taken) => evalAs(taken, body, at, foreign, reads)
    if (Node.$is('Opaque')(node) && node.gives.kind === 'state') return node.run(env, foreign, each)
    // A patch that is the whole of a write writes its rows, so the fields it sets take one too.
    if (Node.$is('Rows')(node)) return evalRows(node, env, foreign, reads, each, true)
  }
  const value = evalRead(node, env, foreign, reads)
  // A write names what its place takes, and holds a reading as what it reads (`givenTo`).
  return takes === undefined ? openedWhole(value) : value
}

/** The refusal of a node that gives a stored state (`Node.OpaqueGives`) where a term is read, whichever operator, fold or reader reads it. */
const storedState = (node: Node.Opaque): Node.Refusal =>
  new Node.Refusal({
    reason: 'unsupported',
    at: 'opaque',
    detail: `"${node.name}" gives a stored state, which only a step's write takes whole`,
  })

/** What `path` reads in `env`; `rows` where it is the list a fold takes its rows from. */
const heldPath = (path: Node.PathNode, env: unknown, reads: Copying, rows = false): unknown => {
  const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)
  // A bound element is still raw. Only safeRootOf can have failed here.
  if (path.bound === undefined && Node.isRefusal(base)) return base
  // Rows a term made are values of a term: a Schema says how a stored one is read, and no more of these.
  if (readsMade(path, reads)) return readMade(base, path, reads, rows)
  return readHeld(base, path, reads, rows)
}

/**
 * Read an authenticated path as a value, preserving a refusal at the root.
 * Use `rows` for the list operand identified by `readsRows`. Pass that operand
 * intact to `applyCallOp`, which opens a set before selecting its member.
 */
export const readPath = (
  path: Node.PathNode,
  env: unknown,
  reads: Copying = reading(),
  rows = false,
): unknown => {
  const checked = askNode(path)
  if (Node.isRefusal(checked)) return checked
  if (!Node.$is('Path')(checked)) return Node.illTyped('path', 'a path', checked)
  const operand = heldPath(checked, env, reads, rows)
  return rows ? operand : openedWhole(operand)
}

/** Whether `op` takes a reading as it is: it gives an operand back, or a part of one, and looks at nothing inside. */
export const takesReading = (op: Node.AnyOp, operand: number): boolean =>
  isAuthentic('op', op) &&
  !Node.isForeign(op) &&
  (op.id === 'null.coalesce' ||
    op.id === 'null.isNull' ||
    (op.id === 'arr.at' && operand === 0) ||
    op.id === 'rec.get' ||
    // Its first operand is the list of the fields' names.
    (op.id === 'rec.make' && operand > 0) ||
    op.id === 'arr.append' ||
    (op.id === 'value.as' && operand === 0))

/** Whether a refusal inside an operand might be irrelevant. Readers with whole operands must defer to evaluation in that case. */
export const passesRefusal = (op: Node.AnyOp, values: ReadonlyArray<unknown>): boolean =>
  values.some((value, at) => isRefusedRead(value) && takesReading(op, at))

/** Whether `value` is a place's refusal, which may be of a part inside it that no one looks at. */
export const isRefusedRead = (value: unknown): boolean =>
  Node.isRefusal(value) && value.at === 'path'

/** The record a `rec.make` makes, with each field a term only passes on kept as it was read. */
const recordOf = (
  op: Node.Op,
  [spec, ...fields]: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads: Copying,
): unknown => {
  const make = (parts: ReadonlyArray<unknown>) => applyCallOp(op, [spec, ...parts], args, reads)
  const read = readFields(spec, 'rec.make', fields.length)
  if (!read.ok) return make(fields.map(openedWhole))
  const names = Array.from(read.fields)
  const leaves = leavesOf(names, args.slice(1))
  return madeOf(names.slice(0, fields.length), fields, make, leaves)
}

/** What of `names`, of which the first are given `values`, a write leaves out of a place; none where each is given one. */
const leavesOf = (names: ReadonlyArray<string>, values: ReadonlyArray<Node.Node>) => {
  if (names.length === values.length) return undefined
  const given = literalFields(names, values)
  return (place: Option.Option<SchemaAST.AST>) =>
    names
      .slice(values.length)
      .filter(name => Option.isNone(place) || askPlaceReaders().leavesOut(place, given, name))
}

/** The list an `arr.append` makes of a list a term made, with each item a term only passes on kept as it was read. */
const appendedTo = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads: Copying,
): unknown => {
  const [list, item] = values
  const made = itemsMade(list)
  const items = made ?? (Array.isArray(list) && isUnopened(item) ? list : undefined)
  if (items === undefined || values.length !== 2 || unorderedList(items))
    return applyHeld(op, values.map(openedWhole), args, reads)
  // The items before it were taken by an append of their own.
  return madeOf(undefined, [...items, item], parts =>
    applyCallOp(op, [parts.slice(0, -1), parts.at(-1)], args, reads),
  )
}

/** A value read as another place declares it: itself, as it was read, where that changes nothing of it. */
const readAs = (
  op: Node.Op,
  [value, place]: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads: Copying,
): unknown => {
  const opened = openedWhole(value)
  const entered = applyHeld(op, [opened, place], args, reads)
  if (Node.isRefusal(entered)) return entered
  const guides = (op as CallAwareOp).guidesOf?.(place)
  return guides === undefined ? entered : enteredAs(value, opened, entered, guides)
}

/** Whether `op` puts a value in a list a write edits. */
const putsRow = (op: Node.AnyOp): op is Node.Op =>
  !Node.isForeign(op) && (op.id === 'arr.append' || op.id === 'arr.with')

/** The list an edit writes: what the term read for the row it puts there goes in as it is stored. */
const editOf = (
  op: Node.Op,
  [list, ...given]: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads: Copying,
): unknown => {
  const last = given.length - 1
  const index = op.id === 'arr.with' ? given[0] : undefined
  const read = op.id === 'arr.append' && last > 0 ? readFields(given[0], op.id, last) : undefined
  const names = read?.ok ? Array.from(read.fields) : undefined
  const leaves = names && leavesOf(names, args.slice(2))
  // A new row can alias a stored one. Project it before identity can mark it as untouched.
  if (leaves !== undefined || given.some(isUnopened)) {
    const { elementPlace, fieldPlace } = askPlaceReaders()
    const row = elementPlace(args[0]!, typeof index === 'number' ? index : undefined)
    if (!names) {
      given[last] = givenTo(given[last], row, undefined, 'row')
    } else {
      const left = new Set(leaves?.(row))
      given[0] = fieldList(
        names.slice(0, last),
        names.slice(last).filter(name => !left.has(name)),
      )
      for (let at = 1; at < given.length; at++)
        given[at] = givenTo(given[at], fieldPlace(row, names[at - 1]!), undefined)
    }
  }
  // The members of a set are a list only as they are read.
  const over = isReading(list) && Option.isNone(list.list()) ? openedWhole(list) : list
  return applyHeld(op, [over, ...given], args, reads)
}

const evalRead = (
  node: Node.Node,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
  edit = false,
): unknown =>
  Node.$match(node, {
    Lit: ({ value }) => {
      const held = valueOf(value)
      return edit ? held : literalGives(held)
    },
    Path: path => heldPath(path, env, reads, edit),
    Call: ({ op, args }) => {
      const byRows = edit || readsRows(op, args) !== undefined
      const operands = () =>
        args.map((arg, i) => {
          const value = evalRead(arg, env, foreign, reads, byRows && i === 0)
          if (Node.isForeign(op)) return argumentOf(op, i, value)
          return takesReading(op, i) || (edit && putsRow(op)) ? value : openedWhole(value)
        })
      const values = readOperands(op, reads, operands)
      return Node.isForeign(op)
        ? applyForeign(op, values, foreign, frameOf(foreign, reads), true)
        : op.id === 'rec.make'
          ? recordOf(op, values, args, reads)
          : edit && putsRow(op)
            ? editOf(op, values, args, reads)
            : op.id === 'value.as'
              ? readAs(op, values, args, reads)
              : op.id === 'arr.append'
                ? appendedTo(op, values, args, reads)
                : applyHeld(op, values, args, reads)
    },
    If: node => {
      const taken = ifArm(node, openedWhole(evalRead(node.cond, env, foreign, reads)))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, edit) : taken.value
    },
    Match: node => {
      const target = matchSubject(walk => evalRead(node.on, env, foreign, walk), reads)
      const taken = matchArm(node, target)
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads) : taken.value
    },
    Opaque: node => runOpaque(node, env, foreign, reads),
    Rows: rows =>
      evalRows(rows, env, foreign, reads, (body, each) =>
        openedWhole(evalRead(body, each, foreign, reads)),
      ),
  })

/**
 * The rows a patch gives of the rows `before`, which a term made. A patch holds what it writes as its place
 * does, for a write: a term is given those fields read, and the rest of the row as it was.
 */
const writtenRead = (
  { set }: Node.Rows,
  before: unknown,
  after: unknown,
  reads: Copying,
): unknown => {
  if (after === before || !Array.isArray(before) || !Array.isArray(after)) return after
  const out: Array<unknown> = []
  for (let index = 0; index < after.length; index++) {
    const row = after[index]
    if (row === before[index]) {
      append(out, row)
      continue
    }
    const read: Record<string, unknown> = { ...row }
    for (const [field] of set) {
      const value = enterRead(row[field], undefined, reads)
      if (Node.isRefusal(value)) return value
      read[field] = value
    }
    append(out, read)
  }
  return out
}

/** `rows` folded, its bodies evaluated by `each`. */
const evalRows = (
  rows: Node.Rows,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
  each: Node.Evaluate,
  stored = false,
): unknown => {
  const source = Node.rowsSource(rows.over)
  // A list the fold takes its rows from is read by its positions; the fold reads each row.
  const ofList = Node.RowsOver.$is('List')(rows.over)
  const byPath = ofList && Node.$is('Path')(source)
  const over = byPath ? heldPath(source, env, reads, true) : evalRead(source, env, foreign, reads)
  if (Node.RowsOver.$is('Related')(rows.over) && isReading(over) && over.isRecord()) {
    const misplaced = over.misplaced(rows.over.relation)
    if (Option.isSome(misplaced))
      return new Node.Refusal({ reason: 'ill-typed', at: at(rows), detail: misplaced.value })
  }
  const list = isReading(over) ? Option.getOrUndefined(over.list()) : undefined
  const made = ofList && list === undefined && (!byPath || rowsOpened(over, source, reads))
  const computed = (reads.computed ??= new Set())
  if (made) computed.add(rows.binder)
  else computed.delete(rows.binder)
  const one = takesOne(rows)
  const elements = list ?? openedWhole(over)
  const result = rows.fold.evaluate(
    rows,
    elements,
    env,
    !one
      ? each
      : (body, at, taken) =>
          taken === 'term' ? evalRead(body, at, foreign, reads) : each(body, at, taken),
    foreign,
    frameOf(foreign, reads),
  )
  if (stored && (rows.fold.id === 'keep' || rows.fold.id === 'patch')) return result
  if (Node.isRefusal(result)) return result
  const single = one && Option.isNone(rows.value)
  // A patch holds what it writes as its place does, for a write; a term is given it read.
  const patched = rows.fold.id === 'patch'
  if (single || patched || rows.fold.id === 'keep') {
    if (isReading(over) && list !== undefined)
      return single
        ? result === null
          ? null
          : over.element(result)
        : typeof result === 'object' && result !== null
          ? over.over(result)
          : result
    if (byPath && !made) {
      const copy = whole(result, reads)
      if (Node.isRefusal(copy)) return copy
      return single ? enterRow(source, reads)(copy) : enterHeld(copy, source, reads)
    }
    if (patched)
      return made ? writtenRead(rows, elements, result, reads) : enterRead(result, undefined, reads)
  }
  return made ? result : readFoldResult(rows, result, reads, value => whole(value, reads))
}
