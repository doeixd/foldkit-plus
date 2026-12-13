/**
 * What a step's check freezes as it reads a state, and the verdicts
 * it gives: a state is a value, so each plain object and array the check
 * reads is frozen first, and only a part frozen in depth may be trusted by a
 * later step. Shared by the step's check (`stepCheck.ts`) and the lowered one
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

const deep = new WeakSet<object>() // state: plain objects and arrays frozen in depth by `seal`, each part a scalar or such an object; each dies with its value

/**
 * Freezes `value` and each plain object and array it holds, before a check
 * reads them; whether all of it is frozen in depth. A part of any other kind
 * (a `Set`, a `Map`, a class instance, an `Option`, a held list, a function),
 * an accessor, a cycle, or a part that refuses to freeze leaves it unsealed.
 */
export const seal = (value: unknown, open: Set<object> = new Set()): boolean => {
  if (typeof value === 'function') return false
  if (!isObject(value) || deep.has(value)) return true
  if (!(isPlainRecord(value) || isPlainArray(value)) || open.has(value) || !frozen(value)) {
    return false
  }
  open.add(value)
  let all = true
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !('value' in descriptor) || !seal(descriptor.value, open)) {
      all = false
    }
  }
  open.delete(value)
  if (all) deep.add(value)
  return all
}
