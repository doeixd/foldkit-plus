/**
 * Concrete evaluation of a `Node` against a complete environment.
 *
 * Null-strict, as SQL is: an absent key reads as null, an operator over a null
 * operand gives null unless it says otherwise (`Node.Op.nulls`), and a
 * condition that is null chooses neither branch. The result is a value, null,
 * or a `Node.Refusal`. Uses each `Call`'s embedded `op.evaluate` directly, so
 * evaluating an expression never pulls unused operators into a bundle.
 */
import { ifArm } from '../ifArm.js'
import { isList, isTable, isPart, PARTIAL_LIST } from '../loweredTable.js'
import { Option } from 'effect'
import { toLogicalValue } from '../logicalDomain.js'
import { type Authentic, isAuthentic } from '../made.js'
import * as Node from '../node.js'
import { askNode } from '../nodeTree.js'
import { givenTable } from '../optionReads.js'
import { readDeclared, readFoldResult } from '../readDeclared.js'
import { formAt, heldAt } from '../heldRead.js'
import { rowAtSegment } from '../pathStore.js'
import { copyRead, leafStop, listRead, onTheWay } from '../readOnce.js'
import { type Copying, fieldOnce, isStop, reading, Stop } from '../copyWalk.js'
import { descriptorOf, hasOwn } from '../platform.js'
import { listCall } from '../listEdit.js'
import { applyForeign, frameOf, EMPTY_FOREIGN } from '../implementationTable.js'
import { nodeListAst } from '../nodeListAst.js'
import { formatValue } from './format.js'

export const normalizeRead = (value: unknown): unknown => (Object.is(value, -0) ? 0 : value)

/** What a literal node's value reads as: `undefined` is null, `-0` is 0. */
export const valueOf = (value: unknown): unknown =>
  value === undefined ? null : normalizeRead(value)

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
const whole = (value: unknown, reads: Copying, rows = false): unknown => {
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
const enterRow =
  (forms: Node.PathNode['forms'], reads: Copying) =>
  (row: unknown): unknown =>
    // The list's forms end at the list: a row is read in storage, by the domain its path reads in.
    readSegments(row, [], reads, { positions: [], terminal: forms.terminal })

/** Keep the NUL screen for arrays whose elements refer back to them. */
const matchHoldsNul = (target: unknown): boolean => {
  if (!Array.isArray(target)) return Node.holdsNul([target])
  const pending: Array<unknown> = [target]
  const seen = new Set<ReadonlyArray<unknown>>()
  while (pending.length > 0) {
    const value = pending.pop()
    if (!Array.isArray(value)) {
      if (Node.holdsNul([value])) return true
      continue
    }
    if (seen.has(value)) continue
    seen.add(value)
    for (const item of value) pending.push(item)
  }
  return false
}

/**
 * The branch of `match` that `target` takes: null where there is no fallback
 * and the target is null, a refusal where the target is text holding a NUL
 * or no case names it.
 */
export const matchArm = (
  match: Node.Match,
  target: unknown,
): { readonly arm: Node.Node } | { readonly value: null | Node.Refusal } => {
  if (Node.isRefusal(target)) return { value: target }
  if (matchHoldsNul(target)) return { value: Node.unportable('match') }
  // A case is named by text, so what is not text is named by none: no part of it is compared, nor a set in it read.
  const held = typeof target === 'string' ? Node.wellFormed(target) : target
  for (const [value, arm] of match.cases) {
    if (held === Node.wellFormed(value)) return { arm }
  }
  if (Option.isSome(match.otherwise)) return { arm: match.otherwise.value }
  if (target === null) return { value: null }
  return {
    value: new Node.Refusal({
      reason: 'unmatched',
      at: 'match',
      detail: `no case names ${formatValue(target)}`,
    }),
  }
}

export type { ForeignImplementation, ForeignImplementations } from '../node.js'

type CallAwareOp = Node.Op & {
  readonly evaluateCall?: (
    values: ReadonlyArray<unknown>,
    args: ReadonlyArray<Node.Node>,
  ) => unknown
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

/** Whether `op` reads its argument nodes as well as their values (`arr.with`, `arr.append`: the list's Schema). */
export const readsArgNodes = (op: Node.Op): boolean =>
  (op as CallAwareOp).evaluateCall !== undefined

/**
 * Whether a call left partly known keeps its list operand as `given` in what
 * is left, in place of what is left of it (`left[0]`, seen through `view`):
 * the op writes through that operand's Schema (`readsArgNodes`), an operand is
 * still open, and what is left of the list operand is no read. A read alone
 * carries its Schema whatever is known; a value, or an open term that may
 * hold one (an `If` whose arms were read, an `arr.at` or `keep` of a known
 * list), would drop it, and the residual would write as the call does not
 * (a null a text element refuses, a set element not kept a set). A call
 * known whole folds with its given nodes (`applyCallOp`), so it is not this
 * case. Residualize and the judge both ask it, each through its own view.
 */
export const keepsGivenOperand = <T>(
  view: Node.View<T>,
  op: Node.AnyOp,
  given: ReadonlyArray<Node.Node>,
  left: ReadonlyArray<T>,
): boolean =>
  !Node.isForeign(op) &&
  readsArgNodes(op) &&
  left.length > 0 &&
  left.some(part => Option.isNone(view.known(part))) &&
  !view.isRead(left[0]!) &&
  Option.isSome(nodeListAst(given[0]!))

/** Apply `op` to evaluated `values`, handing `args` nodes to Schema-aware list builders (`arr.with`, `arr.append`) and converting the row `arr.at` gives. */
export const applyCallOp = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
  reads: Copying = reading(),
): unknown => {
  const { evaluateCall: withNodes, evaluateRows: withRows } = op as CallAwareOp
  if (withNodes === undefined && withRows === undefined) return Node.apply(op, values)
  if (!isAuthentic('op', op)) return Node.unmadeOp(op)
  const list = readsRows(op, args)
  if (withRows !== undefined && list !== undefined)
    return Node.applying(op, values, checked => withRows(checked, enterRow(list.forms, reads)))
  return Node.applying(op, values, checked =>
    withNodes === undefined ? op.evaluate(checked) : withNodes(checked, args),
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
      node.run(env, foreign, (body, at) => evalRead(body, at, foreign, reads)),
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
  return Node.isRefusal(table) ? table : evalRead(asked, env, table, reads, opaque)
}

/**
 * The evaluation a step runs by (`stepWith`), with `foreign`: `evalNode` at
 * a place that takes a term, and at one that takes a stored state, what a
 * node that gives one leaves there, as it is stored.
 */
export const evaluateWith = (
  foreign: Node.ForeignImplementations = EMPTY_FOREIGN,
): Node.Evaluate => {
  const table = givenTable(foreign)
  if (Node.isRefusal(table)) return () => table
  return (node, env, takes) => {
    const asked = askNode(node)
    return Node.isRefusal(asked) ? asked : evalAs(takes, asked, env, table, reading())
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
    if (listCall(node)) return evalRead(node, env, foreign, reads, 'held', true)
    const each: Node.Evaluate = (body, at, taken) => evalAs(taken, body, at, foreign, reads)
    if (Node.$is('Opaque')(node) && node.gives.kind === 'state') return node.run(env, foreign, each)
    // A patch that is the whole of a write writes its rows, so the fields it sets take one too.
    if (Node.$is('Rows')(node)) return evalRows(node, env, foreign, reads, 'held', each, true)
  }
  return evalRead(node, env, foreign, reads)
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
  return readSegments(base, path.segments, reads, path.forms, rows)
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
    Lit: ({ value }) => valueOf(value),
    Path: path => readPath(path, env, reads, edit),
    Call: ({ op, args }) => {
      const byRows = edit || readsRows(op, args) !== undefined
      const values = args.map((arg, i) =>
        evalRead(arg, env, foreign, reads, opaque, byRows && i === 0),
      )
      return Node.isForeign(op)
        ? applyForeign(op, values, foreign, frameOf(foreign, reads))
        : applyCallOp(op, values, args, reads)
    },
    If: node => {
      const taken = ifArm(node, evalRead(node.cond, env, foreign, reads, opaque))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaque, edit) : taken.value
    },
    Match: node => {
      const taken = matchArm(node, evalRead(node.on, env, foreign, reads, opaque))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaque) : taken.value
    },
    Opaque: node => runOpaque(node, env, foreign, reads, opaque),
    Rows: rows =>
      evalRows(rows, env, foreign, reads, opaque, (body, each) =>
        evalRead(body, each, foreign, reads, opaque),
      ),
  })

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
  const result = rows.fold.evaluate(
    rows,
    // A list the fold takes its rows from is read by its positions; the fold reads each row.
    Node.RowsOver.$is('List')(rows.over) && Node.$is('Path')(source)
      ? readPath(source, env, reads, true)
      : evalRead(source, env, foreign, reads, opaque),
    env,
    each,
    foreign,
    frameOf(foreign, reads),
  )
  if (stored && rows.fold.id === 'keep') return result
  return readFoldResult(rows, result, reads, value => whole(value, reads))
}
