/**
 * Concrete evaluation of a `Node` against a complete environment.
 *
 * Null-strict, as SQL is: an absent key reads as null, an operator over a null
 * operand gives null unless it says otherwise (`Node.Op.nulls`), and a
 * null condition chooses neither branch. Using each call's `op.evaluate`
 * keeps unused operators out of the bundle.
 */
import { ifArm } from '../ifArm.js'
import { Option, type SchemaAST } from 'effect'
import { fieldList, literalFields } from '../recordFields.js'
import { type Authentic, isAuthentic } from '../made.js'
import * as Node from '../node.js'
import { argumentOf } from './foreignArgument.js'
import { askNode } from '../nodeTree.js'
import { givenTable } from '../optionReads.js'
import { literalGives, toLogicalValue } from '../logicalDomain.js'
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
import { comparesWhole, comparisonOf } from '../readOnce.js'
import { listCall } from '../listEdit.js'
import { at } from './rows.js'
import { isList, readFields } from '../loweredTable.js'
import type { Position } from '../readWhole.js'
import { type AsGuides, enteredAs } from './enteredAs.js'
import { isReading } from '../placeReading.js'
import { givenTo, isUnopened, itemsMade, madeOf, openedWhole } from '../termValue.js'
import { applyForeign, frameOf, EMPTY_FOREIGN } from '../implementationTable.js'
import { askPlaceReaders } from '../keptSchemas.js'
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

/**
 * The read `op` takes its list from by its positions, as a fold does
 * (`arr.count`, `arr.isEmpty`, `arr.at`): a row it does not read is not
 * converted and refuses nothing. None for any other operator, and for a list
 * that is no read: that one is a term, whole.
 */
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
      map(values, value => {
        const copy = comparisonOf(value, traversal)
        return isStop<unknown>(copy) ? unreadable(copy) : copy
      }),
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
      withRows(checked, row => given.element(row)),
    )
  const reads = traversal ?? reading()
  const list = readsRows(op, args)
  return Node.applying(op, [openedWhole(given), ...others], checked =>
    list === undefined || readsMade(list, reads)
      ? op.evaluate(checked)
      : withRows(checked, enterRow(list, reads, positionIn(checked))),
  )
}

export { EVALUATION_VERSION } from '../evaluationVersion.js'

/** A step already holds its environment. A deciding reader needs a view over the caller's. */
type OpaqueRead = 'held' | 'view'

/** Only an opaque term carries a view. Its nested terms share this traversal. */
export const runOpaque = (
  node: Node.Opaque,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
  opaque: OpaqueRead = 'view',
): unknown => {
  if (node.gives.kind === 'state') return storedState(node)
  if (opaque === 'held')
    return toLogicalValue(
      node.run(env, foreign, (body, at) => openedWhole(evalRead(body, at, foreign, reads))),
      'opaque',
    )
  const answer = node.gives.view(node.run, env, foreign, reads, (body, at) =>
    evalNode(body, at, foreign, reads, 'view'),
  )
  return isStop<unknown>(answer) ? unreadable(answer) : answer
}

/**
 * Evaluate `node` against a concrete `env`: a value, null, or a
 * `Node.Refusal`. A foreign call runs the implementation `foreign` gives.
 * The caller's `env` is read once (rule of the deciding readers): each own
 * property on a path by its descriptor, so an accessor is refused unrun, and
 * each value a path ends at off a copy made once (`reading`). An `Opaque`
 * term's function reads `env` itself, or what `opaque` gives it.
 */
export const evalNode = (
  node: Node.Node,
  env: unknown,
  foreign: Node.ForeignImplementations = EMPTY_FOREIGN,
  reads: Copying = reading(),
  opaque: OpaqueRead = 'held',
): unknown => {
  const asked = askNode(node)
  if (Node.isRefusal(asked)) return asked
  const table = givenTable(foreign)
  return Node.isRefusal(table) ? table : openedWhole(evalRead(asked, env, table, reads, opaque))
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
    if (listCall(node)) return evalRead(node, env, foreign, reads, 'held', true)
    const each: Node.Evaluate = (body, at, taken) => evalAs(taken, body, at, foreign, reads)
    if (Node.$is('Opaque')(node) && node.gives.kind === 'state') return node.run(env, foreign, each)
    // A patch that is the whole of a write writes its rows, so the fields it sets take one too.
    if (Node.$is('Rows')(node)) return evalRows(node, env, foreign, reads, 'held', each, true)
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
const readPath = (path: Node.PathNode, env: unknown, reads: Copying, rows = false): unknown => {
  const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)
  if (Node.isRefusal(base)) return base
  // Rows a term made are values of a term: a Schema says how a stored one is read, and no more of these.
  if (readsMade(path, reads)) return readMade(base, path, reads, rows)
  return readHeld(base, path, reads, rows)
}

/** Whether `op` takes a reading as it is: it gives an operand back, or a part of one, and looks at nothing inside. */
export const takesReading = (op: Node.AnyOp, operand: number): boolean =>
  !Node.isForeign(op) &&
  (op.id === 'null.coalesce' ||
    op.id === 'null.isNull' ||
    (op.id === 'arr.at' && operand === 0) ||
    op.id === 'rec.get' ||
    // Its first operand is the list of the fields' names.
    (op.id === 'rec.make' && operand > 0) ||
    op.id === 'arr.append' ||
    (op.id === 'value.as' && operand === 0))

/**
 * Whether evaluation may answer a call of `op` though one of `values`, read whole, is refused: the
 * refusal is of a part inside a value `op` only passes on or looks beside. A reader that reads its
 * operands whole asks evaluation then.
 */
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
  const [list, ...item] = values
  const made = itemsMade(list)
  const items = made ?? (Array.isArray(list) && isUnopened(item[0]) ? list : undefined)
  if (items === undefined || item.length !== 1)
    return applyHeld(op, values.map(openedWhole), args, reads)
  // The items before it were taken by an append of their own.
  return madeOf(undefined, [...items, item[0]], parts =>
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
  const index = op.id === 'arr.with' ? given[0] : undefined
  const read =
    op.id === 'arr.append' && given.length > 1
      ? readFields(given[0], op.id, given.length - 1)
      : undefined
  const names = read?.ok === true ? Array.from(read.fields) : []
  const leaves = read?.ok === true ? leavesOf(names, args.slice(2)) : undefined
  const places = (): ReadonlyArray<unknown> => {
    const { elementPlace, fieldPlace } = askPlaceReaders()
    const row = elementPlace(args[0]!, typeof index === 'number' ? index : undefined)
    const left = new Set(leaves?.(row))
    return read?.ok === true
      ? given.map((value, at) =>
          at === 0
            ? fieldList(
                names.slice(0, given.length - 1),
                names.slice(given.length - 1).filter(name => !left.has(name)),
              )
            : givenTo(value, fieldPlace(row, read.fields[at - 1]!), undefined),
        )
      : given.map((value, at) => (at === given.length - 1 ? givenTo(value, row, undefined) : value))
  }
  // Only what a path read by a Schema gives, and a field given nothing, is stored by the place it goes to.
  const values = leaves !== undefined || given.some(isUnopened) ? places() : given
  // The members of a set are a list only as they are read.
  const over = isReading(list) && Option.isNone(list.list()) ? openedWhole(list) : list
  return applyHeld(op, [over, ...values], args, reads)
}

const evalRead = (
  node: Node.Node,
  env: unknown,
  foreign: Authentic<Node.ForeignImplementations>,
  reads: Copying,
  opaque: OpaqueRead = 'held',
  edit = false,
): unknown =>
  Node.$match(node, {
    Lit: ({ value }) => {
      const held = valueOf(value)
      return edit ? held : literalGives(held)
    },
    Path: path => readPath(path, env, reads, edit),
    Call: ({ op, args }) => {
      const byRows = edit || readsRows(op, args) !== undefined
      const values = args.map((arg, i) => {
        const value = evalRead(arg, env, foreign, reads, opaque, byRows && i === 0)
        if (Node.isForeign(op)) return argumentOf(op, i, value)
        return takesReading(op, i) || (edit && putsRow(op)) ? value : openedWhole(value)
      })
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
      const taken = ifArm(node, openedWhole(evalRead(node.cond, env, foreign, reads, opaque)))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaque, edit) : taken.value
    },
    Match: node => {
      const taken = matchArm(node, openedWhole(evalRead(node.on, env, foreign, reads, opaque)))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaque) : taken.value
    },
    Opaque: node => runOpaque(node, env, foreign, reads, opaque),
    Rows: rows =>
      evalRows(rows, env, foreign, reads, opaque, (body, each) =>
        openedWhole(evalRead(body, each, foreign, reads, opaque)),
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
  opaque: OpaqueRead,
  each: Node.Evaluate,
  stored = false,
): unknown => {
  const source = Node.rowsSource(rows.over)
  // A list the fold takes its rows from is read by its positions; the fold reads each row.
  const ofList = Node.RowsOver.$is('List')(rows.over)
  const byPath = ofList && Node.$is('Path')(source)
  const over = byPath
    ? readPath(source, env, reads, true)
    : evalRead(source, env, foreign, reads, opaque)
  if (Node.RowsOver.$is('Related')(rows.over) && isReading(over) && over.isRecord()) {
    const misplaced = over.misplaced(rows.over.relation)
    if (Option.isSome(misplaced))
      return new Node.Refusal({ reason: 'ill-typed', at: at(rows), detail: misplaced.value })
  }
  const list = isReading(over) ? Option.getOrUndefined(over.list()) : undefined
  const made = byPath ? readsMade(source, reads) : ofList && list === undefined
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
          taken === 'term' ? evalRead(body, at, foreign, reads, opaque) : each(body, at, taken),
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
