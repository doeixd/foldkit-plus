/**
 * What a copy records of the values it makes (`stateCopy.ts`): those that can
 * never change (`made`), those a copy made at all (`ours`), and the
 * readers of a value's own data that no trap of a caller's value can reach.
 * It imports only the platform's functions.
 */
import { bitMarks } from './copyMarks.js'
import {
  arrayProto,
  descriptorOf,
  facts,
  freeze,
  hasOwn,
  isArray,
  isInteger,
  marks,
  type Marks,
  ownKeys,
  protoOf,
  put,
  same,
  setItems,
  setProto,
} from './platform.js'
import type { OwnShape } from './plainOption.js'
import { holdsLoneSurrogate } from './portable.js'
import { isRelationSlot } from './relationSlots.js'

/** One entry for a value MetaKit made, holding two records: a copy made it, and it can never change. */
const OURS = 1
const FIXED = 2
const copies = /* @__PURE__ */ bitMarks() // state: grows as copies are made; each dies with its value

/** Values MetaKit made that can never change, nor can what a check reads of them: each part a scalar or such a value. */
export const made: Marks = /* @__PURE__ */ copies.of(FIXED)

/**
 * Values a copy made, those that can change (a `Set`, a `Date`, a class
 * instance) included: built by the platform, by MetaKit, or by Effect's
 * build of the class a place declares, whose own constructor may return a
 * proxy (never `made`, so checked again at every step). A later copy reads
 * one again and gives it back as it is where every part reads the same, so
 * a step that changes nothing gives back the state a step gave.
 */
export const ours: Marks = /* @__PURE__ */ copies.of(OURS)

/** Records `value` as a copy's, and as fixed where `deep`; what is recorded of it already stays. */
export const mark = (value: object, deep: boolean): void =>
  deep ? copies.write(value, OURS | FIXED) : ours.add(value)

/**
 * Values of `made` that a term reads as they are held: no text in one holds a lone surrogate, no
 * number is -0, and no key is a relation's, whose rows no state holds. It says nothing of keys no
 * Schema declares, a caller's symbol among them: the plan of the place a value is written to leaves
 * those out, and `Unknown` keeps them.
 */
const asHeld = marks() // state: grows as writes ask; a value is added only once it is in `made`, and nothing can change it after

/**
 * A question whose answer about a value of `made` is kept, since nothing it says can change; it is
 * asked anew of any other. The answers die with the value or with the question.
 */
export const keptOfMade = <A>(): ((value: object, ask: () => A) => A) => {
  const known = facts<object, { readonly answer: A }>()
  return (value, ask) => {
    if (!made.has(value)) return ask()
    const before = known.get(value)
    if (before !== undefined) return before.answer
    const answer = ask()
    known.set(value, { answer })
    return answer
  }
}

const scalarAsHeld = (value: unknown): boolean =>
  typeof value === 'string'
    ? !holdsLoneSurrogate(value)
    : typeof value !== 'number' || !same(value, -0)

export interface HolderParts {
  readonly rows: (value: object) => ArrayLike<unknown> | undefined
  readonly inOrder: (members: ArrayLike<unknown>) => boolean
}

/** The objects a walk is inside, the nearest first. */
type Above = { readonly value: object; readonly above: Above } | undefined

/**
 * Whether a term reads every part of `value` as it is held. It is asked only where a write stores a
 * value it read, so a step that carries none pays nothing. What MetaKit froze is looked at once and
 * remembered; what can still change (a set, an instance, what holds one, a list a term made) is
 * looked at each time. `parts` gives what such a holder's own keys do not: the rows of a table, and
 * whether a set's members stand in the order a term reads them, which is the order a write gives them.
 */
export const readsAsHeld = (
  value: unknown,
  parts: HolderParts,
  shape: OwnShape,
  above?: Above,
): boolean => {
  if (!isObject(value)) return scalarAsHeld(value)
  if (asHeld.has(value)) return true
  const known = made.has(value)
  for (let at = above; at !== undefined; at = at.above) if (at.value === value) return false
  const inside = { value, above }
  const set = protoOf(value) === setProto
  const items = set ? setItems(value) : parts.rows(value)
  if (items !== undefined) {
    if (set && !parts.inOrder(items)) return false
    for (let at = 0; at < items.length; at++)
      if (!readsAsHeld(items[at], parts, shape, inside)) return false
  } else {
    // The keys of a row are few and the same in each: what the reader has seen of a caller's value says nothing here.
    const keys = known ? ownKeys(value) : shape.ownKeys(value)
    for (let at = 0; at < keys.length; at++) {
      const key = keys[at]!
      if (typeof key === 'symbol' ? isRelationSlot(key) : holdsLoneSurrogate(`${key}`)) return false
      const held = known ? descriptorOf(value, key) : shape.descriptor(value, key)
      if (held === undefined || !hasOwn(held, 'value')) return false
      if (!readsAsHeld(held.value, parts, shape, inside)) return false
    }
  }
  if (known) asHeld.add(value)
  return true
}

/** The views a reader hands a caller's function (`callerView.ts`): each reads what it stands for, and holds copies of its own of every part that can change. */
export const views = /* @__PURE__ */ marks() // state: grows as views are made; each dies with its call

/**
 * How a class instance a copy built is built again, from `part` of each of its
 * fields: by the class its place declares, which nothing the instance holds
 * could name. Undefined where that class does not build one.
 */
export const rebuilds = /* @__PURE__ */ facts<
  object,
  (
    part: (held: unknown) => unknown,
    edit?: readonly [key: string, ...change: [] | [unknown]],
  ) => unknown
>() // state: one for each class instance a copy made; it dies with the instance

/** Records that `instance` is built again by `build` of its fields, `keys`; so is each instance that gives. */
export const rebuiltBy = (
  instance: object,
  keys: ReadonlyArray<PropertyKey>,
  build: (fields: Record<PropertyKey, unknown>) => unknown,
): void => {
  rebuilds.set(instance, (part, edit) => {
    const fields: Record<PropertyKey, unknown> = {}
    for (let at = 0; at < keys.length; at++)
      put(fields, keys[at]!, part(priorAt(instance, keys[at]!)))
    if (edit !== undefined) {
      if (edit.length === 1) delete fields[edit[0]]
      else put(fields, edit[0], edit[1])
    }
    const again = build(fields)
    if (!isObject(again)) return undefined
    rebuiltBy(again, edit === undefined ? keys : ownKeys(fields), build)
    return again
  })
}

/** A declared maker could not preserve a field edit. */
export const classWriteFailed = {}

/** Keep Error's own bookkeeping out of the fields handed to its maker. */
export const editRecord = (base: object, key: string, ...change: [] | [unknown]): object => {
  const rebuild = rebuilds.get(base)
  if (rebuild === undefined) {
    if (change.length) return { ...base, [key]: change[0] }
    const rest: Record<string, unknown> = { ...base }
    delete rest[key]
    return rest
  }
  const next = rebuild(value => value, change.length ? [key, change[0]] : [key])
  if (!isObject(next)) throw classWriteFailed
  return next
}

/** A value that can never change: neither an object nor a function. */
export const isScalar = (value: unknown): boolean =>
  value === null || (typeof value !== 'object' && typeof value !== 'function')

/** Whether `value` can never change: a scalar, or a value `made` records. */
export const settled = (value: unknown): boolean =>
  isScalar(value) || (typeof value === 'object' && value !== null && made.has(value))

/**
 * Whether a step that leaves `state` as it began hands it back unchecked:
 * the caller built it (never trusted) or nothing can change it (`made`).
 * One a copy made holding a part that can change in place (a `Set`, a
 * class instance) is checked again, and given back as it is if it passes.
 */
export const standsAsGiven = (state: unknown): boolean =>
  !isObject(state) || made.has(state) || !ours.has(state)

export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null

/**
 * What `read` says of a value a place is named by, or `otherwise` where
 * reading it throws: a refusal is named even where the value it refuses is
 * the one that throws, so naming it never throws in its turn.
 */
export const readOr = <A>(read: () => A, otherwise: A): A => {
  try {
    return read()
  } catch {
    return otherwise
  }
}

/** What `earlier` holds at its own data property `key`, read without running a getter; undefined otherwise, or where the read throws (a revoked proxy). */
export const priorAt = (earlier: unknown, key: PropertyKey): unknown => {
  if (earlier === null || (typeof earlier !== 'object' && typeof earlier !== 'function'))
    return undefined
  try {
    const descriptor = descriptorOf(earlier, key)
    return descriptor !== undefined && hasOwn(descriptor, 'value') ? descriptor.value : undefined
  } catch {
    return undefined
  }
}

/**
 * What `earlier` holds at its own data property `key`, where a copy made
 * `earlier` (so reading it runs no caller's code); undefined otherwise. A
 * check reads what a place held before the step only for a shortcut, and
 * only through this, so no trap of a state the caller built runs after the
 * copy is made.
 */
export const oursAt = (earlier: unknown, key: PropertyKey): unknown =>
  isObject(earlier) && ours.has(earlier) ? priorAt(earlier, key) : undefined

/** An object whose prototype is `Object.prototype` or none, as decoded form holds a struct. */
export { isPlainObject as isPlainRecord } from './platform.js'

/** An array whose prototype is `Array.prototype`, as decoded form holds a list. */
export const isPlainArray = (value: unknown): value is ReadonlyArray<unknown> =>
  isArray(value) && protoOf(value) === arrayProto

/** `key` as a position of an array, where it is one. */
export const positionOf = (key: PropertyKey): number | undefined => {
  if (typeof key !== 'string') return undefined
  const at = +key
  return isInteger(at) && at >= 0 && `${at}` === key ? at : undefined
}
