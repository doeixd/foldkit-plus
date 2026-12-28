/**
 * What a caller's own function is handed in place of a value the caller or a
 * step holds: a copy of every part that can change, so nothing the function
 * does to what it was given reaches the value held. A part that can never
 * change (`made`) is handed as it is, so a state of plain data a step made is
 * not copied; a plain object or list the caller built is copied and frozen;
 * a built-in with state of its own (a `Date`, a `Set`, a typed array) and a
 * class instance a copy built are rebuilt.
 *
 * `Node.Opaque` wraps the function it is given (`handed`), so no reader that
 * runs the node, now or later, can hand over what is held. MetaKit's own
 * functions, which run a child's terms, are the ones `handedAsHeld` names.
 * A deciding reader's view (`callerView.ts`) is handed as it is: it rebuilds
 * the same parts, by the same `rebuiltAround`.
 *
 * A value MetaKit cannot rebuild (an instance of a class no Schema declared
 * at its place, a function) is handed as it is.
 */
import { Redacted } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import type { KeyedTable } from './keyedTable.js'
import { effectOption } from './loweredOption.js'
import { readerOf } from './loweredTable.js'
import type { Node } from './nodeTree.js'
import {
  add,
  arrayProto,
  create,
  define,
  descriptorOf,
  every,
  facts,
  type Facts,
  freeze,
  hasOwn,
  isArray,
  objectProto,
  ownKeys,
  protoOf,
  put,
  same,
  scratch,
} from './platform.js'
import { apart, rebuiltAround } from './rebuiltAround.js'
import { builtinParts } from './stateCopyBuiltins.js'
import { isObject, ours, settled, views } from './stateCopyMarks.js'
import { isStop } from './stateCopyStop.js'

const isPlain = (value: object, proto: object | null): boolean =>
  isArray(value) ? proto === arrayProto : proto === objectProto || proto === null

/** What a value holds, in order: two of one prototype hold the same where these are pairwise the same. */
const partsOf = (value: object, proto: object | null): ArrayLike<unknown> => {
  const option = effectOption(value)
  if (option?.read === 'some') return [option.held]
  if (isEffectRedacted(value)) return [Redacted.value(value)]
  // cast: only a table is vouched for
  const parts = readerOf(value)?.rows(value as KeyedTable) ?? builtinParts(value, proto)
  if (parts !== undefined) return parts
  const out = scratch<unknown>()
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) add(out, descriptorOf(value, keys[at]!)?.value)
  return out
}

/** The value held that each copy was made of, and those found to hold still what it does. */
interface Copies {
  readonly held: Facts<object, object>
  readonly read: Facts<object, { readonly same: boolean }>
}

/** One call's views may return only unchanged parts a step made. Never read raw caller data again. */
export const viewOriginals = () => {
  const copies: Copies = { held: facts(), read: facts() }
  const completed = facts<object, object>()
  return {
    set(view: object, value: object) {
      if (view !== value && ours.has(value)) copies.held.set(view, value)
    },
    read(view: object, normalize: (part: object) => unknown) {
      const value = copies.held.get(view)
      const part =
        value !== undefined && (settled(value) || unchanged(view, value, copies)) ? value : view
      const prior = completed.get(part)
      if (prior !== undefined) return prior
      const result = normalize(part)
      if (isObject(result)) completed.set(part, result)
      return result
    },
  }
}

/** Whether `copy` still holds what `original` does; one met again while it is read is taken as the same. */
const unchanged = (copy: object, original: object, copies: Copies): boolean => {
  const known = copies.read.get(copy)
  if (known !== undefined) return known.same
  copies.read.set(copy, { same: true })
  const proto: object | null = protoOf(original)
  const now = partsOf(copy, protoOf(copy))
  const before = partsOf(original, proto)
  let alike = protoOf(copy) === proto && now.length === before.length
  for (let at = 0; alike && at < now.length; at++) {
    const part = now[at]
    const was = before[at]
    alike =
      same(part, was) ||
      (isObject(part) &&
        isObject(was) &&
        copies.held.get(part) === was &&
        unchanged(part, was, copies))
  }
  copies.read.set(copy, { same: alike })
  return alike
}

/**
 * `answer` with what is held in place of each copy the function left as it
 * was, so a part it did not change is the very part held and a step finds no
 * change there: in what it was handed, and in the plain objects and lists it
 * built around it.
 */
const givenBack = (answer: unknown, copies: Copies): unknown => {
  const done = facts<object, object>()
  const back = (value: unknown): unknown => {
    if (!isObject(value) || settled(value)) return value
    const original = copies.held.get(value)
    if (original !== undefined) return unchanged(value, original, copies) ? original : value
    const proto: object | null = protoOf(value)
    if (!isPlain(value, proto)) return value
    // One read already is what it became; one met inside itself is left as it is.
    const known = done.get(value)
    if (known !== undefined) return known
    done.set(value, value)
    const out: object = isArray(value) ? [] : create(proto)
    let changed = false
    const keys = ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const descriptor = descriptorOf(value, keys[at]!)!
      const part: unknown = descriptor.value
      const held = back(part)
      changed ||= !same(held, part)
      define(
        out,
        keys[at]!,
        hasOwn(descriptor, 'value') ? { ...descriptor, value: held } : descriptor,
      )
    }
    if (!changed) return value
    done.set(value, out)
    return out
  }
  try {
    return back(answer)
  } catch {
    // An answer whose reading throws is refused by whoever reads it.
    return answer
  }
}

/** What `run` answers of `value`, handed a copy of every part of it that can change. */
export const handOver = <A, B>(value: A, run: (value: A) => B): B => {
  if (!isObject(value) || settled(value) || views.has(value)) return run(value)
  const copyOf = facts<object, object>()
  const copies: Copies = { held: facts(), read: facts() }
  const state = apart()
  const copied = (original: object, copy: object): object => {
    copyOf.set(original, copy)
    if (copy !== original) copies.held.set(copy, original)
    return copy
  }
  const part = (original: unknown): unknown => {
    if (!isObject(original) || settled(original) || views.has(original)) return original
    const known = copyOf.get(original)
    if (known !== undefined) return known
    const proto: object | null = protoOf(original)
    if (!isPlain(original, proto)) {
      // One that holds itself is handed as it is there.
      copyOf.set(original, original)
      const rebuilt = rebuiltAround(original, proto, part, state)
      return isStop(rebuilt) || !isObject(rebuilt) ? original : copied(original, rebuilt)
    }
    const out = copied(original, isArray(original) ? [] : create(proto))
    const keys = ownKeys(original)
    for (let at = 0; at < keys.length; at++) {
      const key = keys[at]!
      const descriptor = descriptorOf(original, key)!
      if (hasOwn(descriptor, 'value') && descriptor.enumerable === true)
        put(out, key, part(descriptor.value))
      // An accessor, a hidden property and a list's length are carried as they are.
      else define(out, key, descriptor)
    }
    return freeze(out)
  }
  // cast: a copy answers every read as the value it is of, and what is given back holds what the answer held
  return givenBack(run(part(value) as A), copies) as B
}

/** What `run` answers of `values`, a call's arguments, each handed as `handOver` hands it; a call of values that can never change copies nothing. */
export const handArguments = <B>(
  values: ReadonlyArray<unknown>,
  run: (values: ReadonlyArray<unknown>) => B,
): B => (every(values, settled) ? run(values) : handOver(values, run))

type Run = Extract<Node, { readonly _tag: 'Opaque' }>['run']

const handing = facts<Run, Run>() // state: one wrapper for each function, so two nodes of one function stay one term; it dies with the function

/** The function an `Opaque` node over `run` holds: `run`, handed copies of what can change in its environment (`handOver`). */
export const handed = (run: Run): Run => {
  let own = handing.get(run)
  if (own === undefined) {
    own = (env, foreign, evaluate) => handOver(env, copied => run(copied, foreign, evaluate))
    handing.set(run, own)
    // A node rebuilt from its parts keeps the function it has.
    handing.set(own, own)
  }
  return own
}

/**
 * `run`, a function of MetaKit's own that changes nothing it is given, which
 * an `Opaque` node hands its environment as held: it runs a child's terms,
 * each an `Opaque` of its own, or hands them over itself.
 */
export const handedAsHeld = (run: Run): Run => {
  handing.set(run, run)
  return run
}
