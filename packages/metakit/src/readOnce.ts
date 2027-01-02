/**
 * How a deciding reader that is handed a caller's value with no Schema
 * beside it (an expression's environment, read by evaluation, partial
 * evaluation and a compiled expression) reads it once: in the copy's lazy
 * mode (`reading`), each own property on a path read once by its
 * descriptor and each value a path ends at walked once, whole (`copyRead`),
 * but a list a fold or a patch takes its rows from, whose positions alone are
 * read (`listRead`): the fold reads each row's parts as it reads them,
 * through the memo. Plain data the walk read (data properties only: no
 * accessor, no hole, no value that holds itself) is given back as the
 * caller's own object, so a
 * reader that compares by identity (an observed write, a footprint, `find`'s
 * element, a kept view, a resumed state) still finds it. An Effect `Option`
 * is read as Effect reads it (`effectOption`): what it holds is walked, an
 * accessor `_tag` or `value` refused. Every other kind of object (a `Map`,
 * `Set`, `Date`, keyed list, whose rows are then read one at a time, class
 * instance, `Data` value or `HashSet`) is read in place, as its own methods
 * answer for it. It builds on the plain walk alone (`copyWalk.ts`), no
 * copier of a built-in, and imports nothing of Effect.
 */
import {
  copying,
  type Copying,
  type Guide,
  isObject,
  isPlainArray,
  isPlainRecord,
  isStop,
  NOT_MINE,
  positionsOf,
  Stop,
  walkWith,
} from './copyWalk.js'
import { suppliedRefusal } from './made.js'
import { ComparedRecord } from './valueEquality.js'
import type { CoreOpId } from './nodeOps.js'
import { directShape } from './plainOption.js'
import { arrayProto, facts, hasOwn, isArray, objectProto, protoOf } from './platform.js'
import { isTable, isPart, PARTIAL_LIST } from './loweredTable.js'
import { UNDECLARED_OPTION } from './portable.js'
import { effectOption, stepsIntoOption } from './loweredOption.js'

/** The walk of a reader that reads every object neither plain nor an `Option` in place. */
const readWalk = /* @__PURE__ */ walkWith((_side, _guide, value) => value)

/** Where a refusal names a part of a value no Schema describes: its position or its key. */
export type Place =
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: unknown }

/** An Effect `Option` as Effect reads it: what a `Some` holds walked, an accessor refused unrun; the `Option` itself given back. */
const optionRead = (value: object, state: Copying, walk: (held: unknown) => unknown): unknown => {
  const read = effectOption(value, state.reads?.shape)
  if (read === undefined) return NOT_MINE
  if (read.read === 'accessor')
    return new Stop<Place>([], 'an Option whose tag or value is an accessor')
  state.reads?.options?.set(value, read)
  if (read.read === 'none') return value
  const part = walk(read.held)
  return isStop(part) ? part : value
}

const atIndex = (index: number): Place => ({ _tag: 'Index', index })
const atKey = (key: unknown): Place => ({ _tag: 'Key', key })

/** How a reader reads a value no Schema describes, once. */
const readGuide: Guide<undefined, Place> = {
  fields: () => key => ({ guide: undefined, segment: { _tag: 'Key', key } }),
  inherited: () => undefined,
  index: () => undefined,
  element: () => undefined,
  entry: () => [undefined, undefined],
  kind: (_, value, _proto, _earlier, copy, state) => {
    const issue = suppliedRefusal(value)
    if (issue !== undefined) return new Stop<Place>([], issue)
    if (!state.reads?.knownRows && isPart(value)) return new Stop<Place>([], PARTIAL_LIST)
    return optionRead(value, state, held => copy(undefined, held, undefined))
  },
  indexSegment: atIndex,
  keySegment: atKey,
}

/** `value` walked once in `state` (lazy mode, `reading`): the value itself, or the `Stop` that refuses it. */
export const copyRead = (value: unknown, state: Copying): unknown =>
  readWalk(readGuide, undefined, value, undefined, state)

export const comparesWhole = (id: CoreOpId): boolean =>
  id === 'eq.is' || id === 'eq.equals' || id === 'eq.in' || id === 'eq.among'

/** Equality screens and then compares a whole operand. Its private copy uses
 * the path's descriptors without replacing the identity returned by a path. */
export const comparisonOf = (value: unknown, state: Copying): unknown => {
  const reads = state.reads
  if (!isObject(value) || reads === undefined) return value
  if (reads.comparisons) return copyRead(value, reads.comparisons)
  const { fresh, open } = copying()
  const comparisons = (reads.comparisons = {
    fresh,
    open,
    apart: true,
    wholes: facts(),
    comparing: fields => new ComparedRecord(fields),
    reads: { ...reads, snapshots: undefined, options: undefined },
  })
  return copyRead(value, comparisons)
}

/**
 * The list a fold or a patch takes its rows from, as a reader in lazy mode
 * reads it: a plain list by its positions alone (`positionsOf`), its rows
 * left to the fold; a list a walk read whole already, as that walk gave it; any
 * other value walked whole (`copyRead`). The value, or the `Stop` that refuses it.
 */
export const listRead = (value: unknown, state: Copying): unknown => {
  try {
    if (!isPlainArray(value)) return copyRead(value, state)
    // A whole walk stops at a row no reader opens, which refuses nothing of a list read by its positions.
    const walked = state.wholes?.get(value)
    const known = isStop(walked) ? undefined : walked
    const seen = known ?? state.reads?.lists.get(value)
    if (seen !== undefined) return seen
    const read = positionsOf<Place>(value, atIndex, atKey, state)
    state.reads?.lists.set(value, read)
    return read
  } catch {
    return throwingStop()
  }
}

/**
 * A value on a path as a reader in lazy mode walks it: the caller's plain
 * record or array as it is, read a property at a time (`fieldOnce`); any
 * other object walked once (`copyRead`), or the `Stop` that refuses it.
 */
export const onTheWay = (value: unknown, state: Copying): unknown => {
  try {
    return !isObject(value) ||
      (suppliedRefusal(value) === undefined && (isPlainRecord(value) || isPlainArray(value)))
      ? value
      : copyRead(value, state)
  } catch {
    return throwingStop()
  }
}

export const throwingStop = (): Stop<Place> => new Stop([], 'a value whose reading throws')

/** Even an owner that passed the plain record check can throw on the next prototype read. */
export const stepStop = (owner: object, reads?: Copying): Stop<Place> | undefined => {
  try {
    return stepsIntoOption(owner, reads?.reads?.shape) ? new Stop([], UNDECLARED_OPTION) : undefined
  } catch {
    return throwingStop()
  }
}

/** Refuse own accessors or throwing traps on non-plain leaf objects (class instances, hostile proxies). */
export const leafStop = (value: unknown, reads: Copying): Stop<Place> | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  try {
    const proto: object | null = protoOf(value)
    if (proto === objectProto || proto === null || (isArray(value) && proto === arrayProto)) {
      return undefined
    }
    if (isTable(value)) return undefined
    const shape = reads.reads?.shape ?? directShape
    const keys = shape.ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const descriptor = shape.descriptor(value, keys[at]!)
      if (descriptor !== undefined && !hasOwn(descriptor, 'value')) {
        return new Stop([], undefined)
      }
    }
    return undefined
  } catch {
    return throwingStop()
  }
}
