/**
 * The walk every copy of a caller's value makes (`stateCopy.ts`, `readOnce.ts`):
 * a plain object or array is read by its own data properties, each once,
 * into a frozen plain copy; an accessor, a hole, a property no decoded value
 * holds and a value that holds itself are refused at their place without
 * running. What a guide's side knows (`Guide.kind`) and every other kind of
 * object (`Kinds`: a step's copy rebuilds the built-ins, an expression's
 * read reads them in place) are handed to the walk by the copy built on it,
 * so this leaf imports no copier of a built-in.
 *
 * It calls platform functions only as captured at load (`platform.ts`), and
 * imports nothing of Effect.
 */
import {
  append,
  arrayProto,
  create,
  descriptorOf,
  facts,
  type Facts,
  freeze,
  hasOwn,
  isArray,
  marks,
  type Marks,
  objectProto,
  ownKeys,
  protoOf,
  put,
} from './platform.js'
import { isObject, made, ours, positionOf, priorAt, settled } from './stateCopyMarks.js'
import { isStop, Stop } from './stateCopyStop.js'
import type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'

// Re-exported so a reader built on the walk alone imports this module.
export { isObject, isPlainArray, isPlainRecord, settled } from './stateCopyMarks.js'
export { isStop, Stop }

/**
 * What one step's copying shares: the copies it made, which a second owner's
 * check takes as they are, and the values being read, so a value that holds
 * itself is refused; and, in lazy mode (`reading`), what it has read.
 */
export interface Copying {
  readonly fresh: Marks
  readonly open: Marks
  readonly reads?: Reads
}

/**
 * What a deciding reader's lazy copying has read of a caller's value, so it
 * reads each part once: each own property it read, by its owner (`fieldOnce`),
 * and each value it copied, by the value it was given.
 */
export interface Reads {
  readonly fields: Facts<object, object>
  readonly wholes: Facts<object, unknown>
  /** Each list read by its positions alone (`positionsOf`), which a whole read does not take for itself. */
  readonly lists: Facts<object, unknown>
}

export const copying = (): Copying => ({ fresh: marks(), open: marks() })

/**
 * The copying of a deciding reader that reads only what it is asked for (an
 * expression reads its environment by paths): each own property on a path
 * read once (`fieldOnce`), each value a path ends at copied once, remembered
 * by the value it was given.
 */
export const reading = (): Copying => ({
  fresh: marks(),
  open: marks(),
  reads: { fields: facts(), wholes: facts(), lists: facts() },
})

let activeRead: Copying | undefined // state: active read-once traversal scoped synchronously to `withReading`; restored in `finally`.

/** The active read-once traversal when inside `withReading`, or a fresh one otherwise. */
export const activeReading = (): Copying => activeRead ?? reading()

/** Run `run` with one shared read-once traversal so multiple reads in one call see one snapshot. */
export const withReading = <A>(run: () => A): A => {
  const previous = activeRead
  activeRead = reading()
  try {
    return run()
  } finally {
    activeRead = previous
  }
}

/** Outcome of reading a caller-supplied reader option once by its own data property. */
export type OptionRead<A> =
  | { readonly ok: true; readonly value: A | undefined }
  | { readonly ok: false; readonly reason: 'threw' | 'invalid' }

const ownDataOption = (options: unknown, key: string): OptionRead<unknown> => {
  if (options === null || options === undefined || typeof options !== 'object') {
    return { ok: true, value: undefined }
  }
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = descriptorOf(options, key)
  } catch {
    return { ok: false, reason: 'threw' }
  }
  if (descriptor === undefined) return { ok: true, value: undefined }
  if (!hasOwn(descriptor, 'value')) return { ok: false, reason: 'invalid' }
  return { ok: true, value: descriptor.value }
}

/** Read `options.foreign` once by its own data property (no getter, no `null`/non-object). */
export const readForeignOption = (options: unknown): OptionRead<ForeignImplementations> => {
  const read = ownDataOption(options, 'foreign')
  if (!read.ok) return read
  if (read.value === undefined) return { ok: true, value: undefined }
  return read.value !== null && typeof read.value === 'object'
    ? { ok: true, value: read.value as ForeignImplementations }
    : { ok: false, reason: 'invalid' }
}

const ownFn = (obj: object, key: string, optional: boolean): boolean => {
  const read = ownDataOption(obj, key)
  if (!read.ok) return false
  return read.value === undefined ? optional : typeof read.value === 'function'
}

const isValidRewritePolicy = (value: unknown): boolean =>
  value !== null &&
  typeof value === 'object' &&
  ownFn(value, 'applies', false) &&
  ownFn(value, 'rewrite', false) &&
  ownFn(value, 'callCannotRefuse', false) &&
  ownFn(value, 'rewriteObserved', true) &&
  ownFn(value, 'callCannotRefuseObserved', true)

/** Read `options.rewritePolicy` once by its own data property and validate its members without invoking getters. */
export const readRewritePolicyOption = (options: unknown): OptionRead<ForeignRewritePolicy> => {
  const read = ownDataOption(options, 'rewritePolicy')
  if (!read.ok) return read
  if (read.value === undefined) return { ok: true, value: undefined }
  return isValidRewritePolicy(read.value)
    ? { ok: true, value: read.value as ForeignRewritePolicy }
    : { ok: false, reason: 'invalid' }
}

type ReaderOptionProblem =
  | { readonly option: 'options.foreign'; readonly message: 'unreadable foreign implementations' }
  | { readonly option: 'options.rewritePolicy'; readonly message: 'unreadable rewrite policy' }

/** Validated reader options, or the unreadable option problem. */
export type CheckedReaderOptions =
  | {
      readonly ok: true
      readonly foreign: ForeignImplementations | undefined
      readonly rewritePolicy: ForeignRewritePolicy | undefined
    }
  | { readonly ok: false; readonly problem: ReaderOptionProblem }

/** Read and validate `options.foreign` and `options.rewritePolicy` once by their own data properties. */
export const checkReaderOptions = (options: unknown): CheckedReaderOptions => {
  const foreign = readForeignOption(options)
  if (!foreign.ok) {
    return {
      ok: false,
      problem: { option: 'options.foreign', message: 'unreadable foreign implementations' },
    }
  }
  const rewritePolicy = readRewritePolicyOption(options)
  if (!rewritePolicy.ok) {
    return {
      ok: false,
      problem: { option: 'options.rewritePolicy', message: 'unreadable rewrite policy' },
    }
  }
  return { ok: true, foreign: foreign.value, rewritePolicy: rewritePolicy.value }
}

/** Read `options.foreign` and `options.rewritePolicy` once, falling back to `undefined` where unreadable. */
export const safeReaderOptions = (
  options: unknown,
): {
  readonly foreign: ForeignImplementations | undefined
  readonly rewritePolicy: ForeignRewritePolicy | undefined
} => {
  const foreign = readForeignOption(options)
  const rewritePolicy = readRewritePolicyOption(options)
  return {
    foreign: foreign.ok ? foreign.value : undefined,
    rewritePolicy: rewritePolicy.ok ? rewritePolicy.value : undefined,
  }
}

/** Read `implementations[name]` once by its own data property; undefined where absent, unreadable, or lacking an own `run` function. */
export const foreignEntry = (
  implementations: ForeignImplementations | undefined,
  name: string,
): ForeignImplementation | undefined => {
  if (
    implementations === null ||
    implementations === undefined ||
    typeof implementations !== 'object'
  ) {
    return undefined
  }
  let descriptor: PropertyDescriptor | undefined
  try {
    descriptor = descriptorOf(implementations, name)
  } catch {
    return undefined
  }
  if (descriptor === undefined || !hasOwn(descriptor, 'value')) return undefined
  const value: unknown = descriptor.value
  return value !== null && typeof value === 'object' && ownFn(value, 'run', false)
    ? (value as ForeignImplementation)
    : undefined
}

/**
 * The own property `key` of `owner`, as a reader in lazy mode (`reading`)
 * reads it: once, by its descriptor, so a getter never runs and a proxy is
 * asked once; off the copy where `owner` was copied whole. Undefined where
 * `owner` holds no own property `key`; the `Stop` of an accessor, or of a
 * read that throws.
 */
export const fieldOnce = <S>(
  owner: object,
  key: PropertyKey,
  state: Copying,
): { readonly value: unknown } | undefined | Stop<S> => {
  const whole = state.reads?.wholes.get(owner)
  const from = isObject(whole) && !isStop(whole) ? whole : owner
  if (from !== owner || ours.has(owner) || state.fresh.has(owner)) return ownData<S>(from, key)
  const reads = state.reads
  if (reads === undefined) return ownData<S>(owner, key)
  let seen = reads.fields.get(owner)
  if (seen === undefined) {
    const record: object = create(null)
    seen = record
    reads.fields.set(owner, seen)
  }
  // A property read before: what it read then (`any` off a descriptor of a record of its own).
  const before = descriptorOf(seen, key)
  if (before !== undefined) return before.value
  let read: { readonly value: unknown } | undefined | Stop<S>
  try {
    read = ownData<S>(owner, key)
  } catch {
    read = new Stop<S>([], 'a value whose reading throws')
  }
  put(seen, key, read)
  return read
}

/** `owner`'s own property `key` read by its descriptor: its value, undefined where it holds none, the `Stop` of an accessor. */
const ownData = <S>(
  owner: object,
  key: PropertyKey,
): { readonly value: unknown } | undefined | Stop<S> => {
  const descriptor = descriptorOf(owner, key)
  if (descriptor === undefined) return undefined
  return hasOwn(descriptor, 'value') ? { value: descriptor.value } : new Stop<S>([], undefined)
}

/** How a copy is made of the value at a place: the guide below it, and the copy itself or a `Stop`. */
export type Copy<G> = (guide: G, value: unknown, earlier: unknown) => unknown

/**
 * What one side's reading of a Schema tells the copy of each place: the
 * guide of an object's own key (with the segment a refusal names it by:
 * none for an `Option`'s value), a declared field a copy holds only by
 * inheritance, a list's position, a set's element, a map's key and value,
 * and the kinds only that side knows (`kind` gives `NOT_MINE` for any other).
 */
export interface Guide<G, S> {
  readonly fields: (
    guide: G,
    owner: object,
  ) => (key: PropertyKey) => { readonly guide: G; readonly segment: S | undefined }
  readonly inherited: (guide: G, copy: object) => S | undefined
  readonly index: (guide: G, at: number, length: number) => G
  readonly element: (guide: G) => G
  readonly entry: (guide: G) => readonly [G, G]
  readonly kind: (
    guide: G,
    value: object,
    proto: object | null,
    earlier: unknown,
    copy: Copy<G>,
    copying: Copying,
  ) => unknown
  readonly indexSegment: (at: number) => S
  readonly keySegment: (key: unknown) => S
}

/** What `Guide.kind` gives for a value of a kind its side does not know. */
export const NOT_MINE: unique symbol = Symbol('not mine')

/** What the copy built on the walk does with an object neither plain nor of a kind its guide knows. */
export type Kinds = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: object,
  proto: object | null,
  copy: Copy<G>,
  state: Copying,
) => unknown

/** A copy of `value` under `guide`, or the `Stop` that refuses it (`walkWith`). */
export type Walk = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: unknown,
  earlier: unknown,
  state: Copying,
) => unknown

/**
 * The walk of a copy whose other kinds of object `others` copies (or reads
 * in place): `earlier` is what the place held before the step, read only
 * where MetaKit made it, so a keyed list copies only the rows it holds that
 * `earlier` did not.
 */
export const walkWith = (others: Kinds): Walk => {
  const walk: Walk = (side, guide, value, earlier, state) => {
    if (typeof value === 'function')
      return state.reads === undefined ? new Stop([], 'a function') : value
    if (!isObject(value) || made.has(value) || state.fresh.has(value)) return value
    // A reader in lazy mode runs no caller's code while it reads, so a value a copy made holds still.
    if (state.reads !== undefined && ours.has(value)) return value
    const known = state.reads?.wholes.get(value)
    if (known !== undefined) return known
    if (state.open.has(value)) return new Stop([], 'a value that holds itself')
    state.open.add(value)
    try {
      const copy: Copy<typeof guide> = (below, part, before) =>
        walk(side, below, part, before, state)
      const out = objectCopy(
        side,
        guide,
        value,
        isObject(earlier) && made.has(earlier) ? earlier : undefined,
        copy,
        state,
        others,
      )
      state.reads?.wholes.set(value, out)
      return out
    } catch {
      // A read that throws (a revoked proxy, a trap that throws) leaves nothing to check.
      return new Stop([], 'a value whose reading throws')
    } finally {
      state.open.delete(value)
    }
  }
  return walk
}

const objectCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: object,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
  others: Kinds,
): unknown => {
  const proto: object | null = protoOf(value)
  const known = side.kind(guide, value, proto, earlier, copy, state)
  if (known !== NOT_MINE) return known
  if (isArray(value)) {
    return proto === arrayProto
      ? arrayCopy(side, guide, value, earlier, copy, state)
      : new Stop<S>([], 'an array of a class of its own')
  }
  if (proto === objectProto || proto === null) {
    return recordCopy(side, guide, value, proto, earlier, copy, state)
  }
  // A declared field an object of another prototype holds only by inheritance is refused at the field.
  const unowned = side.inherited(guide, value)
  if (unowned !== undefined) return new Stop<S>([unowned], undefined)
  return others(side, guide, value, proto, copy, state)
}

/** `out` frozen, recorded as made this step, and as made for good where `deep`. */
export const keep = <A extends object>(out: A, deep: boolean, state: Copying): A => {
  freeze(out)
  ours.add(out)
  state.fresh.add(out)
  if (deep) made.add(out)
  return out
}

/** A value a module of MetaKit made and froze (a keyed table), recorded as ours, and as made for good where `deep`. */
export const remember = <A extends object>(value: A, deep: boolean, state: Copying): A => {
  ours.add(value)
  if (deep) made.add(value)
  state.fresh.add(value)
  return value
}

/**
 * Whether a walk gives `value` back as it is where every part it read is the
 * part it holds: a copy MetaKit made; or, in lazy mode (`reading`), the
 * caller's own plain data, once the walk has read it all and found data
 * properties only (no accessor, no hole, no value that holds itself), so a
 * reader that compares by identity (an observed write, a footprint, `find`'s
 * element, a kept view) still finds the caller's object.
 */
const sharedAsRead = (value: object, state: Copying): boolean =>
  state.reads !== undefined || ours.has(value)

/** A data property's value, or the `Stop` of an accessor or a property no decoded value holds (not enumerable). */
const dataOf = <S>(value: object, key: PropertyKey): { readonly value: unknown } | Stop<S> => {
  const descriptor = descriptorOf(value, key)
  return descriptor === undefined || !hasOwn(descriptor, 'value') || descriptor.enumerable !== true
    ? new Stop<S>([], undefined)
    : { value: descriptor.value }
}

/**
 * A plain list a fold or a patch takes its rows from, read by its positions
 * alone (`listPositions` in `readOnce.ts`): its length and each position's
 * descriptor, so a hole, an accessor element or a property no list holds is
 * refused, and its elements are left to the fold, which reads each row's
 * parts as it reads them. The caller's own list, or the `Stop` that refuses it.
 */
export const positionsOf = <S>(
  value: ReadonlyArray<unknown>,
  indexSegment: (at: number) => S,
  keySegment: (key: PropertyKey) => S,
): ReadonlyArray<unknown> | Stop<S> => {
  const length: unknown = descriptorOf(value, 'length')?.value
  if (typeof length !== 'number') return new Stop<S>([], 'an array whose length cannot be read')
  const keys = ownKeys(value)
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]!
    const at = positionOf(key)
    if (key !== 'length' && (at === undefined || at >= length))
      return new Stop<S>([keySegment(key)], undefined)
  }
  for (let at = 0; at < length; at++) {
    const read = dataOf<S>(value, `${at}`)
    if (isStop(read)) return read.under(indexSegment(at))
  }
  return value
}

const recordCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: object,
  proto: object | null,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const out: object = proto === null ? create(null) : {}
  const fieldOf = side.fields(guide, value)
  let deep = true
  let same = sharedAsRead(value, state)
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const { guide: below, segment } = fieldOf(key)
    const read = dataOf<S>(value, key)
    if (isStop(read)) return read.under(segment)
    const part = copy(below, read.value, priorAt(earlier, key))
    if (isStop(part)) return part.under(segment)
    // Defined, not assigned: `__proto__` as an own key is a field, and no inherited setter runs.
    put(out, key, part)
    deep &&= settled(part)
    same &&= part === read.value
  }
  // A frozen copy whose parts read the same is that copy.
  if (same) return value
  const unowned = side.inherited(guide, out)
  if (unowned !== undefined) return new Stop<S>([unowned], undefined)
  return keep(out, deep, state)
}

const arrayCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: ReadonlyArray<unknown>,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const length: unknown = descriptorOf(value, 'length')?.value
  if (typeof length !== 'number') return new Stop<S>([], 'an array whose length cannot be read')
  const keys = ownKeys(value)
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]!
    const at = positionOf(key)
    // A list is its elements: any other own property is one no decoded list holds.
    if (key !== 'length' && (at === undefined || at >= length))
      return new Stop<S>([side.keySegment(key)], undefined)
  }
  const out: Array<unknown> = []
  let deep = true
  let same = sharedAsRead(value, state)
  for (let at = 0; at < length; at++) {
    const segment = side.indexSegment(at)
    const read = dataOf<S>(value, `${at}`)
    if (isStop(read)) return read.under(segment)
    const part = copy(side.index(guide, at, length), read.value, priorAt(earlier, `${at}`))
    if (isStop(part)) return part.under(segment)
    append(out, part)
    deep &&= settled(part)
    same &&= part === read.value
  }
  return same ? value : keep(out, deep, state)
}
