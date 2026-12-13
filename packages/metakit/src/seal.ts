/**
 * What a check freezes as it reads a state, and the verdicts it gives: a
 * state is a value, so a check reads one that cannot change while it reads
 * it. Every object it reads is frozen before it is read, where its kind
 * allows; a part whose state a freeze cannot hold (a `Set`'s or a `Map`'s
 * members, a `Date`'s time, a typed array's bytes, an Effect `HashMap`'s
 * entries) is remembered when first read and must hold the same once the
 * check is done (`readOnce`). Only a plain part
 * frozen in depth may be trusted by a later step. A state holds data: an
 * accessor anywhere in it is refused before any part of it is read. Shared
 * by the step's check (`stepCheck.ts`), the oracle (`wholeCheck.ts`) and the
 * lowered one (`loweredWritten.ts`). It imports nothing.
 */

/**
 * What a step's check shows of a value: it fails, it passes, or it passes
 * and is sealed: every part the check reads is frozen, so a later step may
 * take it as passing without reading it again. A value that is not sealed is
 * checked wherever it occurs.
 */
export const Fails = 0
export const Passes = 1
export const Sealed = 2
export type Verdict = typeof Fails | typeof Passes | typeof Sealed

/** The verdict of a value whose parts show `a` and `b`. */
export const least = (a: Verdict, b: Verdict): Verdict => (a < b ? a : b)

export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null

/** What `earlier` holds at its own data property `key`, read without running a getter; undefined otherwise. */
export const priorAt = (earlier: unknown, key: PropertyKey): unknown => {
  if (!isObject(earlier)) return undefined
  try {
    const descriptor = Object.getOwnPropertyDescriptor(earlier, key)
    return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined
  } catch {
    return undefined
  }
}

/** A value that can never change: neither an object nor a function. */
export const isScalar = (value: unknown): boolean =>
  value === null || (typeof value !== 'object' && typeof value !== 'function')

const isPlainRecord = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** An array whose prototype is `Array.prototype`, as decoded form holds a list. */
export const isPlainArray = (value: unknown): value is ReadonlyArray<unknown> =>
  Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype

/** Whether `value` is frozen now: frozen here where it was not, unless it refuses (a proxy may). */
export const frozen = (value: object): boolean => {
  if (Object.isFrozen(value)) return true
  try {
    // A proxy's traps cannot report it frozen unless its target is: the freeze throws instead.
    Object.freeze(value)
    return true
  } catch {
    return false
  }
}

/** Whether `owner`'s own `key` is an accessor (a getter or a setter), read without running it. */
export const isAccessor = (owner: object, key: PropertyKey): boolean => {
  const descriptor = Object.getOwnPropertyDescriptor(owner, key)
  return descriptor !== undefined && !('value' in descriptor)
}

/** What a part whose state a freeze cannot hold holds now, read without running a method it carries. */
type Reader = (value: object) => ReadonlyArray<unknown>

const readSet: Reader = value => [...Set.prototype.values.call(value)]

/** A Map's entries as key, value, key, value. */
const readMap: Reader = value => {
  const out: Array<unknown> = []
  for (const [key, item] of Map.prototype.entries.call(value)) out.push(key, item)
  return out
}

const readDate: Reader = value => [Date.prototype.getTime.call(value)]

// `%TypedArray%.prototype.values`, which reads a typed array's bytes by its internal slots.
const typedValues: (this: object) => Iterable<unknown> = Object.getPrototypeOf(
  Uint8Array.prototype,
).values // state: a built-in function read once, never written

const readBytes: Reader = value => [...typedValues.call(value)]

/** An Effect `HashMap`'s entries as key, value, key, value, read by its own iterator (Effect's). */
const readHashMap: Reader = value => {
  const out: Array<unknown> = []
  for (const [key, item] of value as Iterable<readonly [unknown, unknown]>) out.push(key, item) // cast: a HashMap iterates its `[key, value]` entries
  return out
}

/** Effect's `HashMap`, by the type id `HashMap.isHashMap` tests (Effect 4.2's `internal/hashMap`): this module imports nothing of Effect. */
export const isHashMap = (value: object): boolean => '~effect/HashMap' in value

/** How a part of a kind whose state a freeze cannot hold is read; undefined for any other kind. */
const readerOf = (value: object): Reader | undefined => {
  if (value instanceof Set) return readSet
  if (value instanceof Map) return readMap
  if (value instanceof Date) return readDate
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return readBytes
  return isHashMap(value) ? readHashMap : undefined
}

let held: Map<object, readonly [ReadonlyArray<unknown>, Reader]> | undefined // state: each part the check running now remembered, with what it held then and how it is read; undefined outside a check

/**
 * What `value` holds, read by `read` the first time the check running now
 * reads it, and remembered so `readOnce` can show it holds the same once the
 * check is done. Throws where `read` does (a proxy of a `Set`).
 */
const remembered = (value: object, read: Reader): ReadonlyArray<unknown> => {
  const known = held?.get(value)
  if (known !== undefined) return known[0]
  const now = read(value)
  held?.set(value, [now, read])
  return now
}

/**
 * What a `Set` or a `Map` holds, as the check running now read it first (a
 * Map's as key, value, key, value). The checks read a set's elements and a
 * map's entries through this, never by iterating them.
 */
export const contentsOf = (value: Set<unknown> | Map<unknown, unknown>): ReadonlyArray<unknown> =>
  remembered(value, value instanceof Set ? readSet : readMap)

/**
 * What a `Set`, a `Map` or an Effect `HashMap` holds, as the check running
 * now read it first (a map's as key, value, key, value); undefined for any
 * other value. Throws where it cannot be read as its kind (a proxy of a `Set`).
 */
export const membersOf = (value: object): ReadonlyArray<unknown> | undefined => {
  const read = value instanceof Set ? readSet : value instanceof Map ? readMap : undefined
  if (read !== undefined) return remembered(value, read)
  return isHashMap(value) ? remembered(value, readHashMap) : undefined
}

/** Whether `value` holds otherwise than `before`, or can no longer be read. */
const changedSince = (value: object, [before, read]: readonly [ReadonlyArray<unknown>, Reader]) => {
  try {
    const now = read(value)
    return now.length !== before.length || now.some((item, at) => !Object.is(item, before[at]))
  } catch {
    return true
  }
}

/**
 * Runs a check, and whether a part it remembered (`remembered`) holds
 * otherwise once it is done: a part a freeze cannot hold may be changed by
 * code that runs while the check reads the rest (a proxy's trap), and is
 * then not the value the check read. A check run inside another reads in
 * the outer one, which answers for both.
 */
export const readOnce = <A>(check: () => A): readonly [A, boolean] => {
  if (held !== undefined) return [check(), false]
  const read = new Map<object, readonly [ReadonlyArray<unknown>, Reader]>()
  held = read
  try {
    const shown = check()
    for (const [value, before] of read) if (changedSince(value, before)) return [shown, true]
    return [shown, false]
  } finally {
    held = undefined
  }
}

/** The rows of a keyed table as a reader of states knows one; undefined for any other value. */
export type Contents = (value: object) => ReadonlyArray<unknown> | undefined

const deep = new WeakSet<object>() // state: plain objects and arrays frozen in depth by `seal`, each part a scalar or such an object; each dies with its value

/**
 * Freezes `value` and every object it holds, before a check reads any of
 * them, where its kind allows (an Effect `HashMap` writes its hash into its
 * nodes, so it is never frozen), and remembers what a part a freeze cannot
 * hold holds (`remembered`). It looks through every part (an object's own
 * properties; a `Set`'s or a `Map`'s members, a `HashMap`'s entries, a
 * `Date`'s time, a typed array's bytes; what `tables` finds of a keyed table
 * or a `Redacted`), never through an accessor: `Sealed` where all of it is
 * plain data frozen in depth; `Passes` otherwise (an accessor, an instance of
 * a class, a function, a cycle, a part of a kind a freeze cannot hold, or a
 * part that refuses to freeze). Where it passes, a check looks for an
 * accessor by its Schema before it reads anything (`accessorAt`).
 */
export const seal = (
  value: unknown,
  tables: Contents,
  open: Set<object> = new Set(),
): typeof Sealed | typeof Passes => {
  if (typeof value === 'function') return Passes
  if (!isObject(value) || deep.has(value)) return Sealed
  if (open.has(value)) return Passes
  const plain = isPlainRecord(value) || isPlainArray(value)
  const read = plain ? undefined : readerOf(value)
  const still = read !== readHashMap && frozen(value)
  let shown: typeof Sealed | typeof Passes = plain && still ? Sealed : Passes
  open.add(value)
  const parts = read !== undefined ? readable(value, read) : plain ? undefined : tables(value)
  if (parts !== undefined) {
    for (const part of parts) if (seal(part, tables, open) === Passes) shown = Passes
  } else {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined) continue
      if (!('value' in descriptor) || seal(descriptor.value, tables, open) === Passes) {
        shown = Passes
      }
    }
  }
  open.delete(value)
  if (shown === Sealed) deep.add(value)
  return shown
}

/** What a part a freeze cannot hold holds, or none where it cannot be read as its kind (a proxy of a `Set`): then its own properties are looked at. */
const readable = (value: object, read: Reader): ReadonlyArray<unknown> | undefined => {
  try {
    return remembered(value, read)
  } catch {
    return undefined
  }
}
