/**
 * Concrete evaluation of a `Node` against a complete environment.
 *
 * Null-strict, as SQL is: an absent key reads as null, an operator over a null
 * operand gives null unless it says otherwise (`Node.Op.nulls`), and a
 * condition that is null chooses neither branch. The result is a value, null,
 * or a `Node.Refusal`. Uses each `Call`'s embedded `op.evaluate` directly, so
 * evaluating an expression never pulls unused operators into a bundle.
 */
import { Option } from 'effect'
import { toLogicalValue, wellFormed } from '../logicalDomain.js'
import * as Node from '../node.js'
import { readHeld, readValue } from '../nodeText.js'
import { formAt, heldAt } from '../heldRead.js'
import { effectOption } from '../loweredOption.js'
import { isHeldList, rowAtSegment } from '../pathStore.js'
import { copyRead, listRead, onTheWay } from '../readOnce.js'
import { type Copying, fieldOnce, isStop, reading, Stop } from '../copyWalk.js'
import {
  arrayProto,
  create,
  descriptorOf,
  freeze,
  hasOwn,
  isArray,
  objectProto,
  ownKeys,
  protoOf,
} from '../platform.js'
import { EMPTY_FOREIGN, snapshotForeign } from '../readerOptions.js'
import { nodeListAst } from '../nodeListAst.js'
import { applyForeign } from './foreignCall.js'
import { formatValue } from './format.js'

export const normalizeRead = (value: unknown): unknown => (Object.is(value, -0) ? 0 : value)

/** What a literal node's value reads as: `undefined` is null, `-0` is 0. */
export const valueOf = (value: unknown): unknown =>
  value === undefined ? null : normalizeRead(value)

/** Reading a list the environment holds in part as the list: its size, order and indices are not the list's. Every evaluation of a list reads it through a path, so this is the one place that refuses it. */
const partialList = (): Node.Refusal =>
  new Node.Refusal({ reason: 'unsupported', at: 'path', detail: 'a list held in part' })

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
export const safeHeldAt = (value: unknown, form: Node.HeldRead): unknown => {
  try {
    return heldAt(value, form)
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

/** `isHeldList` guarded against throwing descriptor traps and revoked proxies. */
export const safeIsHeldList = (value: unknown): boolean | Node.Refusal => {
  try {
    return isHeldList(value)
  } catch {
    return unreadable(throwingStop())
  }
}

/** Refuse own accessors or throwing traps on non-plain leaf objects (class instances, hostile proxies). */
export const checkLeafReadable = (value: unknown): Node.Refusal | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  try {
    const proto: object | null = protoOf(value)
    if (proto === objectProto || proto === null || (isArray(value) && proto === arrayProto)) {
      return undefined
    }
    if (isHeldList(value)) return undefined
    const keys = ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const descriptor = descriptorOf(value, keys[at]!)
      if (descriptor !== undefined && !hasOwn(descriptor, 'value')) {
        return unreadable(new Stop([], undefined))
      }
    }
    return undefined
  } catch {
    return unreadable(throwingStop())
  }
}

/**
 * `value` walked once in `reads` (`readOnce.ts`), or the refusal of one no
 * walk reads: whole, or, for the list a fold takes its rows from (`rows`), by
 * its positions, its rows left to the fold.
 */
const whole = (value: unknown, reads: Copying, rows = false): unknown => {
  const copy = rows ? safeListRead(value, reads) : copyRead(value, reads)
  if (isStop<unknown>(copy)) return unreadable(copy)
  return checkLeafReadable(copy) ?? copy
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
  const value = safeHeldAt(held, form)
  if (Node.isRefusal(value)) return value
  const listFlag = safeIsHeldList(value)
  if (Node.isRefusal(listFlag)) return listFlag
  if (listFlag) {
    const list = value as import('../pathStore.js').HeldList
    return list.whole ? Option.getOrNull(rowAtSegment(list, segment)) : partialList()
  }
  if (value === null || value === undefined || typeof value !== 'object') return null
  if (reads === undefined) {
    const desc = descriptorOf(value, segment)
    if (desc === undefined || !desc.enumerable) return null
    if (!hasOwn(desc, 'value')) return unreadable(new Stop([], undefined))
    return desc.value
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
  const leaf = safeHeldAt(current, formAt(forms, segments.length))
  if (Node.isRefusal(leaf)) return leaf
  const listFlag = safeIsHeldList(leaf)
  if (Node.isRefusal(listFlag)) return listFlag
  return listFlag && !(leaf as import('../pathStore.js').HeldList).whole
    ? partialList()
    : readValue(leaf)
}

export const readSegments = (
  env: unknown,
  segments: ReadonlyArray<string>,
  reads?: Copying,
  forms?: ReadonlyArray<Node.HeldRead>,
  rows = false,
): unknown => {
  const raw = readSegmentsRaw(env, segments, reads, forms, rows)
  if (Node.isRefusal(raw)) return raw
  if (forms === undefined && !rows) return toLogicalValue(raw, 'path')
  return typeof raw === 'string' ? wellFormed(raw) : raw
}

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
  const held = Node.textIdentity(target)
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

/** The branch of `node` a condition's value takes, as `matchArm` gives a match's. */
export const ifArm = (
  node: Node.If,
  cond: unknown,
): { readonly arm: Node.Node } | { readonly value: null | Node.Refusal } => {
  if (cond === true) return { arm: node.then }
  if (cond === false) return { arm: node.otherwise }
  if (cond === null || Node.isRefusal(cond)) return { value: cond }
  return { value: Node.illTyped('if', 'a boolean', cond) }
}

export type { ForeignImplementation, ForeignImplementations } from '../node.js'

const none: Node.ForeignImplementations = {}

type CallAwareOp = Node.Op & {
  readonly evaluateCall?: (
    values: ReadonlyArray<unknown>,
    args: ReadonlyArray<Node.Node>,
  ) => unknown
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

/** Apply `op` to evaluated `values`, handing `args` nodes to Schema-aware list builders (`arr.with`, `arr.append`). */
export const applyCallOp = (
  op: Node.Op,
  values: ReadonlyArray<unknown>,
  args: ReadonlyArray<Node.Node>,
): unknown => {
  const withNodes = (op as CallAwareOp).evaluateCall
  return withNodes !== undefined
    ? Node.applying(op, values, checked => withNodes(checked, args))
    : Node.apply(op, values)
}

export { EVALUATION_VERSION } from '../evaluationVersion.js'

/**
 * Evaluate `node` against a concrete `env`: a value, null, or a
 * `Node.Refusal`. A foreign call runs the implementation `foreign` gives.
 * The caller's `env` is read once (rule of the deciding readers): each own
 * property on a path by its descriptor, so an accessor is refused unrun, and
 * each value a path ends at off a copy made once (`reading`).
 */
export const evalNode = (
  node: Node.Node,
  env: unknown,
  foreign: Node.ForeignImplementations = EMPTY_FOREIGN,
  reads: Copying = reading(),
  opaqueEnv?: (env: unknown, reads: Copying) => unknown,
): unknown => evalRead(node, env, snapshotForeign(foreign), reads, opaqueEnv)

/** What `path` reads in `env`; `rows` where it is the list a fold takes its rows from. */
const readPath = (path: Node.PathNode, env: unknown, reads: Copying, rows = false): unknown => {
  const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)
  if (Node.isRefusal(base)) return base
  return readSegments(base, path.segments, reads, path.forms, rows)
}

const evalRead = (
  node: Node.Node,
  env: unknown,
  foreign: Node.ForeignImplementations,
  reads: Copying,
  opaqueEnv?: (env: unknown, reads: Copying) => unknown,
): unknown =>
  Node.$match(node, {
    Lit: ({ value }) => valueOf(value),
    Path: path => readPath(path, env, reads),
    Call: ({ op, args }) => {
      const values = args.map(arg => evalRead(arg, env, foreign, reads, opaqueEnv))
      return Node.isForeign(op) ? applyForeign(op, values, foreign) : applyCallOp(op, values, args)
    },
    If: node => {
      const taken = ifArm(node, evalRead(node.cond, env, foreign, reads, opaqueEnv))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaqueEnv) : taken.value
    },
    Match: node => {
      const taken = matchArm(node, evalRead(node.on, env, foreign, reads, opaqueEnv))
      return 'arm' in taken ? evalRead(taken.arm, env, foreign, reads, opaqueEnv) : taken.value
    },
    Opaque: ({ run }) =>
      toLogicalValue(
        run(opaqueEnv !== undefined ? opaqueEnv(env, reads) : env, foreign, (body, at) =>
          evalRead(body, at, foreign, reads, opaqueEnv),
        ),
        'opaque',
        { allowAbsent: true },
      ),
    Rows: rows => {
      const unknown = Node.unknownFold(rows)
      if (Option.isSome(unknown)) return unknown.value
      const source = Node.rowsSource(rows.over)
      const result = rows.fold.evaluate(
        rows,
        // A list the fold takes its rows from is read by its positions; the fold reads each row.
        Node.RowsOver.$is('List')(rows.over) && Node.$is('Path')(source)
          ? readPath(source, env, reads, true)
          : evalRead(source, env, foreign, reads, opaqueEnv),
        env,
        (node, each) => evalRead(node, each, foreign, reads, opaqueEnv),
        foreign,
      )
      return rows.fold.id === 'find' && Option.isNone(rows.value) && !Node.isRefusal(result)
        ? readHeld(result)
        : result
    },
  })

const viewCache = /* @__PURE__ */ new WeakMap<Copying, WeakMap<object, object>>() // state: per-traversal read-once views for Opaque callbacks; dies with each traversal.
const blockedGetter = (): never => {
  throw new Error('[metakit] unreadable property')
}

/**
 * Read-once view of `value` backed by `walk`: plain records and arrays read
 * every own property through `fieldOnce(..., walk)` so an Opaque callback
 * observes the same snapshot as the enclosing traversal and never triggers a
 * live caller `get` trap or a second descriptor read.
 */
export const stableView = (value: unknown, walk: Copying): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (walk.fresh.has(value)) return value
  let proto: object | null
  try {
    proto = protoOf(value)
  } catch {
    return freeze(create(null))
  }
  const whole = walk.reads?.wholes.get(value)
  if (whole !== undefined && isStop(whole)) return freeze(create(null))
  const source = whole !== undefined && typeof whole === 'object' && whole !== null ? whole : value
  try {
    const opt = effectOption(source)
    if (opt !== undefined) {
      if (opt.read === 'accessor') return freeze(create(null))
      return opt.read === 'none' ? Option.none() : Option.some(stableView(opt.held, walk))
    }
  } catch {
    return freeze(create(null))
  }
  const array = isArray(source) && proto === arrayProto
  if (!array && proto !== objectProto && proto !== null) return source
  let perWalk = viewCache.get(walk)
  if (perWalk === undefined) {
    perWalk = new WeakMap()
    viewCache.set(walk, perWalk)
  }
  const cached = perWalk.get(source)
  if (cached !== undefined) return cached
  let shell: object
  if (array) {
    const lenRead = fieldOnce<unknown>(source, 'length', walk)
    const rawLen = lenRead !== undefined && !isStop(lenRead) ? lenRead.value : 0
    const len =
      typeof rawLen === 'number' && Number.isInteger(rawLen) && rawLen >= 0 && rawLen < 2 ** 32
        ? rawLen
        : 0
    shell = new Array(len)
  } else {
    shell = proto === null ? create(null) : {}
  }
  let cachedKeys: ReadonlyArray<string | symbol> | undefined
  const keysOf = (): ReadonlyArray<string | symbol> => {
    if (cachedKeys !== undefined) return cachedKeys
    try {
      const raw = ownKeys(source)
      cachedKeys = array && !raw.includes('length') ? [...raw, 'length'] : raw
    } catch {
      cachedKeys = array ? ['length'] : []
    }
    return cachedKeys
  }
  const view = new Proxy(shell, {
    get(_target, key, receiver) {
      if (array && key === 'length') return (shell as ReadonlyArray<unknown>).length
      const read = fieldOnce<unknown>(source, key, walk)
      if (read === undefined) {
        return proto === null ? undefined : Reflect.get(proto, key, receiver)
      }
      if (isStop(read)) return undefined
      return stableView(read.value, walk)
    },
    has(_target, key) {
      if (array && key === 'length') return true
      const read = fieldOnce<unknown>(source, key, walk)
      if (read !== undefined) return !isStop(read)
      return proto !== null && key in proto
    },
    getOwnPropertyDescriptor(_target, key) {
      if (array && key === 'length') return descriptorOf(shell, 'length')
      const read = fieldOnce<unknown>(source, key, walk)
      if (read === undefined) return undefined
      if (isStop(read)) {
        return { get: blockedGetter, enumerable: false, configurable: true }
      }
      return {
        value: stableView(read.value, walk),
        writable: false,
        enumerable: true,
        configurable: true,
      }
    },
    ownKeys: () => [...keysOf()],
    getPrototypeOf: () => proto,
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    setPrototypeOf: () => false,
  })
  perWalk.set(source, view)
  return view
}
