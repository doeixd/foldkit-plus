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
import { suppliedRefusal } from './made.js'
import type { Admission } from './stateCopy.js'
import { noteUnordered, unorderedList } from './loweredTable.js'
import { enclosing, lazyMarks } from './copyMarks.js'
import {
  append,
  arrayProto,
  create,
  descriptorOf,
  define,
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
import { arrayLayout, type ArrayLayout, BAD_LENGTH, INCONSISTENT_INDEX } from './arrayLayout.js'
import { directShape, type OptionRead, type OwnShape } from './plainOption.js'
import { isObject, isScalar, made, mark, ours, priorAt, settled } from './stateCopyMarks.js'
import { isStop, Stop } from './stateCopyStop.js'

// Re-exported so a reader built on the walk alone imports this module.
export { isObject, isPlainArray, isPlainRecord, settled } from './stateCopyMarks.js'
export { isStop, Stop }

/**
 * What one step's copying shares: the copies it made, which a second owner's
 * check takes as they are, and the values being read, so a value that holds
 * itself is refused; and, in lazy mode (`reading`), what it has read.
 */
export interface Copying {
  /** The binders whose rows a term made: they are values of a term already, and no Schema's place holds them. */
  computed?: Set<object>
  readonly fresh: Marks
  readonly open: Marks
  readonly reads?: Reads
  /** Each value it copied, by the value it was given, so one held at several places is read once and stays one. */
  readonly wholes?: Facts<object, unknown>
  /** Only a detached comparison gives a record with declared symbol fields to an operator. */
  readonly comparing?: (fields: ReadonlyArray<symbol>) => object
  /** Every built-in is copied, one a copy made included, and none is recorded as a copy's: it is handed to code that may change it (`handedOver.ts`). */
  readonly apart?: true
}

/** One own data property read by its descriptor (`fieldOnce`). */
interface FieldRead {
  readonly value: unknown
  readonly enumerable?: boolean
}

/**
 * What a deciding reader's lazy copying has read of a caller's value, so it
 * reads each part once: each own property it read, by its owner (`fieldOnce`).
 */
export interface Reads {
  /** Comparisons need detached wholes, while paths still give callers their own values. */
  comparisons?: Copying
  readonly knownRows: boolean
  /** Shallow data already visited by partial readers that also project nested lists. */
  readonly snapshots: Facts<object, object> | undefined
  readonly options: Facts<object, OptionRead> | undefined
  readonly shape: OwnShape
  /** Each list read by its positions alone (`positionsOf`), which a whole read does not take for itself. */
  readonly lists: Facts<object, unknown>
  /** How a part is read once (`fieldOnce`): held here, so a page whose copies are not lazy keeps no lazy reader. */
  readonly once: typeof fieldOnce
}

export const copying = (): Copying => ({ fresh: lazyMarks(), open: enclosing() })

const threw = Symbol('unreadable property')

/** A missing descriptor and a trap that threw are both final answers for this read. */
export const shapeOnce = (refused?: OwnShape['refused']): OwnShape => {
  const fields = facts<object, object>()
  const keys = facts<object, ReadonlyArray<string | symbol> | typeof threw>()
  return {
    refused,
    fields: { active: false, declared: undefined },
    descriptor(owner, key) {
      let seen = fields.get(owner)
      if (seen === undefined) {
        const record: object = create(null)
        seen = record
        fields.set(owner, seen)
      }
      const before = descriptorOf(seen, key)
      if (before !== undefined) {
        if (before.value === threw) throw threw
        return before.value
      }
      try {
        const descriptor = descriptorOf(owner, key)
        put(seen, key, descriptor)
        return descriptor
      } catch {
        put(seen, key, threw)
        throw threw
      }
    },
    ownKeys(owner) {
      const before = keys.get(owner)
      if (before === threw) throw threw
      if (before !== undefined) return before
      try {
        const names = ownKeys(owner)
        keys.set(owner, names)
        return names
      } catch {
        keys.set(owner, threw)
        throw threw
      }
    },
  }
}

/**
 * The copying of a deciding reader that reads only what it is asked for (an
 * expression reads its environment by paths): each own property on a path
 * read once (`fieldOnce`), each value a path ends at copied once, remembered
 * by the value it was given.
 */
export const reading = (knownRows = false): Copying & { readonly reads: Reads } => ({
  fresh: marks(),
  open: marks(),
  wholes: facts(),
  reads: {
    knownRows,
    snapshots: knownRows ? facts<object, object>() : undefined,
    options: knownRows ? facts<object, OptionRead>() : undefined,
    shape: shapeOnce(suppliedRefusal),
    lists: facts(),
    once: fieldOnce,
  },
})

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
): FieldRead | undefined | Stop<S> => {
  const whole = state.wholes?.get(owner)
  const from = isObject(whole) && !isStop(whole) ? whole : owner
  if (from !== owner || ours.has(owner) || state.fresh.has(owner)) return ownData<S>(from, key)
  const reads = state.reads
  if (reads === undefined) return ownData<S>(owner, key)
  try {
    return ownData<S>(owner, key, reads.shape)
  } catch {
    return new Stop<S>([], 'a value whose reading throws')
  }
}

/** `owner`'s own property `key` read by its descriptor: its value, undefined where it holds none, the `Stop` of an accessor. */
const ownData = <S>(
  owner: object,
  key: PropertyKey,
  shape = directShape,
): FieldRead | undefined | Stop<S> => {
  const descriptor = shape.descriptor(owner, key)
  if (descriptor === undefined) return undefined
  return hasOwn(descriptor, 'value')
    ? { ...descriptor, value: descriptor.value }
    : new Stop<S>([], undefined)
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

/** A detached graph can share one snapshot while each distinct guide still checks it. */
export type CopyMemo<G> = (
  guide: G,
  source: object,
  visit: (snapshot: object) => unknown,
) => unknown

/** A page can create its own admission, but cannot supply it to a transition's exposed checks. */
export class StepAdmission {
  #admission?: Admission
  static get(frame: StepAdmission | undefined, begin: () => Admission): Admission | undefined {
    if (isObject(frame) && #admission in frame) return (frame.#admission ??= begin())
    return undefined
  }
}

export const stepSnapshot = /* @__PURE__ */ (() => StepAdmission.get)()

/** Keep the public check unary. Only the step passes its frame through composed checks. */
export const admitting = <A>(
  check: (value: unknown, frame?: StepAdmission) => A,
  value: unknown,
  frame?: StepAdmission,
): A => check(value, frame)

/** A copy of `value` under `guide`, or the `Stop` that refuses it (`walkWith`). */
export type Walk = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: unknown,
  earlier: unknown,
  state: Copying,
  memo?: CopyMemo<G>,
) => unknown

/**
 * The walk of a copy whose other kinds of object `others` copies (or reads
 * in place): `earlier` is what the place held before the step, read only
 * where MetaKit made it, so a keyed list copies only the rows it holds that
 * `earlier` did not.
 */
export const walkWith = (others: Kinds): Walk => {
  const walk: Walk = (side, guide, value, earlier, state, memo) => {
    if (typeof value === 'function') {
      if (state.reads !== undefined && state.apart !== true) return value
      const refused = () => new Stop<never>([], 'a function')
      return memo === undefined ? refused() : memo(guide, value, refused)
    }
    if (!isObject(value) || (memo === undefined && (made.has(value) || state.fresh.has(value))))
      return value
    // A reader in lazy mode runs no caller's code while it reads, so a value a copy made holds still.
    if (state.reads !== undefined && !state.apart && ours.has(value)) return value
    const known = state.wholes?.get(value)
    if (known !== undefined) return known
    if (state.open.has(value)) return new Stop([], 'a value that holds itself')
    state.open.add(value)
    try {
      const copy: Copy<typeof guide> = (below, part, before) =>
        walk(side, below, part, before, state, memo)
      const visit = (snapshot: object) =>
        objectCopy(
          side,
          guide,
          snapshot,
          isObject(earlier) && made.has(earlier) ? earlier : undefined,
          copy,
          state,
          others,
        )
      const out = memo === undefined ? visit(value) : memo(guide, value, visit)
      state.wholes?.set(value, out)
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

/** The object part of the walk, shared by a compiled root and recursive descent. */
export const objectCopy = <G, S>(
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

/** `out` frozen and recorded: for good where `deep`, else as made this step too. */
export const keep = <A extends object>(out: A, deep: boolean, state: Copying): A => {
  freeze(out)
  mark(out, deep)
  // One made for good is taken as it is by that record alone.
  if (!deep) state.fresh.add(out)
  return out
}

/** A value a module of MetaKit made and froze (a keyed table), recorded as ours, and as made for good where `deep`. */
export const remember = <A extends object>(value: A, deep: boolean, state: Copying): A => {
  mark(value, deep)
  if (!deep) state.fresh.add(value)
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
  (state.reads !== undefined && !state.apart) || ours.has(value)

/** A data property's value, or the `Stop` of an accessor or a property no decoded value holds (not enumerable). */
const dataOf = <S>(
  value: object,
  key: PropertyKey,
  state?: Copying,
): { readonly value: unknown } | Stop<S> => {
  const reads = state?.reads
  if (reads !== undefined && !ours.has(value) && !state!.fresh.has(value)) {
    const read = reads.once<S>(value, key, state!)
    if (read === undefined) return new Stop<S>([], isArray(value) ? INCONSISTENT_INDEX : undefined)
    if (isStop(read)) return read
    return read.enumerable === false ? new Stop<S>([], undefined) : read
  }
  const descriptor = descriptorOf(value, key)
  if (descriptor === undefined)
    return new Stop<S>([], isArray(value) ? INCONSISTENT_INDEX : undefined)
  // The descriptor is the walk's own to keep: it is made for this read.
  return !hasOwn(descriptor, 'value') || descriptor.enumerable !== true
    ? new Stop<S>([], undefined)
    : (descriptor as { readonly value: unknown })
}

const layoutOf = <S>(
  value: ReadonlyArray<unknown>,
  shape: OwnShape,
  keySegment: (name: PropertyKey) => S,
): ArrayLayout | Stop<S> => {
  const layout = arrayLayout(value, shape)
  if (layout === undefined) return new Stop<S>([], BAD_LENGTH)
  if (layout.extra !== undefined) return new Stop<S>([keySegment(layout.extra)], undefined)
  return layout
}

/** Only a real hole is evidence of an unknown position in a partial input. */
const gapAt = <S>(
  value: ReadonlyArray<unknown>,
  shape: OwnShape,
  index: number,
  segment: S,
): Stop<S> => {
  const missing = shape.descriptor(value, index) === undefined
  return new Stop<S>([segment], missing ? undefined : INCONSISTENT_INDEX, missing)
}

/**
 * A plain list a fold or a patch takes its rows from, read by its positions
 * alone (`listPositions` in `readOnce.ts`): its length and each position's
 * descriptor, so a hole, an accessor element or a property no list holds is
 * refused, and its elements are left to the fold, which reads each row's
 * parts as it reads them. A list stored from an earlier set read starts a
 * new read in its own order, without changing the earlier answer.
 */
export const positionsOf = <S>(
  value: ReadonlyArray<unknown>,
  indexSegment: (at: number) => S,
  keySegment: (key: PropertyKey) => S,
  state: Copying,
): ReadonlyArray<unknown> | Stop<S> => {
  // A filter may yield the source itself. Its terminal read must see these same positions.
  const shape = state.reads?.shape ?? directShape
  const layout = layoutOf(value, shape, keySegment)
  if (isStop<S>(layout)) return layout
  const { length, end } = layout
  const stored: Array<unknown> | undefined = unorderedList(value) ? [] : undefined
  for (let at = 0; at < end; at++) {
    const read = dataOf<S>(value, `${at}`, state)
    if (isStop(read)) return read.under(indexSegment(at))
    if (stored) append(stored, read.value)
  }
  if (end < length) return gapAt(value, shape, end, indexSegment(end))
  return stored ?? value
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
  const comparing = hasOwn(state, 'comparing') && state.comparing
  const fields = comparing && state.reads?.shape.fields?.declared?.get(value)
  let out: object
  if (fields && comparing) out = comparing(fields.names)
  else out = proto === null ? create(null) : {}
  const fieldOf = side.fields(guide, value)
  let deep = true
  let same = sharedAsRead(value, state)
  const keys = (state.reads?.shape ?? directShape).ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const read = dataOf<S>(value, key, state)
    if (isStop(read)) return read.under(fieldOf(key).segment)
    // A scalar is its own copy wherever it stands: no guide is asked and nothing is visited.
    let part = read.value
    if (!isScalar(part)) {
      const { guide: below, segment } = fieldOf(key)
      part = copy(below, read.value, priorAt(earlier, key))
      if (isStop(part)) return part.under(segment)
      deep &&= settled(part)
      same &&= part === read.value
    }
    // Never a plain assignment over an inherited name: `__proto__` as an own key is a field, and no inherited setter runs (`put`).
    if (state.reads?.snapshots !== undefined) define(out, key, { ...read, value: part })
    else put(out, key, part)
  }
  // A frozen copy whose parts read the same is that copy.
  state.reads?.snapshots?.set(value, out)
  const unowned = side.inherited(guide, out)
  if (unowned !== undefined) return new Stop<S>([unowned], undefined)
  return same ? value : keep(out, deep, state)
}

const arrayCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: ReadonlyArray<unknown>,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const shape = state.reads?.shape ?? directShape
  const layout = layoutOf(value, shape, side.keySegment)
  if (isStop<S>(layout)) return layout
  const { size, length, end } = layout
  const out: Array<unknown> = []
  let deep = true
  let same = sharedAsRead(value, state)
  for (let at = 0; at < end; at++) {
    const read = dataOf<S>(value, `${at}`, state)
    if (isStop(read)) return read.under(side.indexSegment(at))
    let part = read.value
    if (!isScalar(part)) {
      part = copy(side.index(guide, at, length), read.value, priorAt(earlier, `${at}`))
      if (isStop(part)) return part.under(side.indexSegment(at))
      deep &&= settled(part)
      same &&= part === read.value
    }
    if (state.reads?.snapshots !== undefined) define(out, at, { ...read, value: part })
    else {
      append(out, part)
    }
  }
  if (end < length) return gapAt(value, shape, end, side.indexSegment(end))
  if (unorderedList(value)) {
    if (hasOwn(state, 'comparing') && state.comparing) noteUnordered(out)
    same = false
  }
  if (state.reads?.snapshots) {
    define(out, 'length', size)
    state.reads.snapshots.set(value, out)
  }
  return same ? value : keep(out, deep, state)
}
