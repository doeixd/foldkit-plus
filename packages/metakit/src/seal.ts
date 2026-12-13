/**
 * What a step's check freezes as it reads a state, and the verdicts
 * it gives: a state is a value, so each plain object and array the check
 * reads is frozen first, and only a part frozen in depth may be trusted by a
 * later step. A state holds data: an accessor anywhere in it is refused
 * before any part of it is read, and a `Set` or a `Map` it read must hold
 * the same once the check is done (`readOnce`). Shared by the step's check
 * (`stepCheck.ts`), the oracle (`wholeCheck.ts`) and the lowered one
 * (`loweredWritten.ts`). It imports nothing.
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

type Unfrozen = Set<unknown> | Map<unknown, unknown>

let held: Map<Unfrozen, ReadonlyArray<unknown>> | undefined // state: each Set and Map the check running now has read, with what it held then; undefined outside a check

/** What a `Set` or a `Map` holds, read by the built-in methods so no method it carries runs: a Map's as key, value, key, value. */
const contentsNow = (value: Unfrozen): ReadonlyArray<unknown> => {
  if (value instanceof Set) return [...Set.prototype.values.call(value)]
  const out: Array<unknown> = []
  for (const [key, item] of Map.prototype.entries.call(value)) out.push(key, item)
  return out
}

/**
 * What a `Set` or a `Map` holds, as the check running now read it first:
 * recorded there, so `readOnce` can show it holds the same once the check is
 * done. The lowered check reads a set's elements through this, never by
 * iterating it.
 */
export const contentsOf = (value: Unfrozen): ReadonlyArray<unknown> => {
  const known = held?.get(value)
  if (known !== undefined) return known
  const contents = contentsNow(value)
  held?.set(value, contents)
  return contents
}

/** Whether `value` holds otherwise than `before`, or can no longer be read. */
const changedSince = (value: Unfrozen, before: ReadonlyArray<unknown>): boolean => {
  try {
    const now = contentsNow(value)
    return now.length !== before.length || now.some((item, at) => !Object.is(item, before[at]))
  } catch {
    return true
  }
}

/**
 * Runs a check, and whether a `Set` or a `Map` it read (`contentsOf`) holds
 * otherwise once it is done: a part of a state that cannot be frozen may be
 * changed by a proxy's trap while the check reads the rest, and is then not
 * the value the check read. A check run inside another reads in the outer
 * one, which answers for both.
 */
export const readOnce = <A>(check: () => A): readonly [A, boolean] => {
  if (held !== undefined) return [check(), false]
  const read = new Map<Unfrozen, ReadonlyArray<unknown>>()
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
 * Freezes `value` and each plain object and array it holds, before a check
 * reads them, and looks through every other part it holds (an object's own
 * properties, a `Set`'s or a `Map`'s contents, the rows `tables` finds of a
 * keyed table) without freezing it: `Fails` where it meets an accessor,
 * which a state never holds; `Sealed` where all of it is frozen in depth;
 * `Passes` otherwise (a `Set`, a `Map`, a class instance, an `Option`, a
 * keyed table, a function, a cycle, or a part that refuses to freeze). Every
 * part is looked at, so a refusal is found before the check reads anything.
 */
export const seal = (value: unknown, tables: Contents, open: Set<object> = new Set()): Verdict => {
  if (typeof value === 'function') return Passes
  if (!isObject(value) || deep.has(value)) return Sealed
  if (open.has(value)) return Passes
  const plain = isPlainRecord(value) || isPlainArray(value)
  let shown: Verdict = plain && frozen(value) ? Sealed : Passes
  open.add(value)
  const parts =
    value instanceof Set || value instanceof Map
      ? readable(value)
      : plain
        ? undefined
        : tables(value)
  if (parts !== undefined) {
    for (const part of parts) {
      shown = least(shown, seal(part, tables, open))
      if (shown === Fails) break
    }
  } else {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined) continue
      shown = 'value' in descriptor ? least(shown, seal(descriptor.value, tables, open)) : Fails
      if (shown === Fails) break
    }
  }
  open.delete(value)
  if (shown === Sealed) deep.add(value)
  return shown
}

/** A `Set`'s or a `Map`'s contents, or none where it cannot be read as one (a proxy of one): then its own properties are looked at. */
const readable = (value: Unfrozen): ReadonlyArray<unknown> | undefined => {
  try {
    return contentsOf(value)
  } catch {
    return undefined
  }
}
