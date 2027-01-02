/**
 * The one way outside data enters the package: `takeWire` copies it once, and
 * a decoder reads the copy, never what the caller holds. The copy is plain
 * data alone, what JSON can write (null, booleans, finite numbers, text, lists
 * and records of their own enumerable text keys), within the limits the caller
 * states. What a value holds besides (`undefined`, a field under a symbol, a
 * hidden one, one of a list's own) refuses it and is never left out: a program
 * that gives one to a decoder has given a value where its encoded form
 * belongs. So a getter that answers differently
 * twice, a proxy or a value that holds itself cannot pass a check with one
 * value and be decoded as another. A `Taken` is made here alone and holds its
 * copy in a private field, which `openTaken` alone reads and no other object
 * has, so a decoder cannot be handed live data as one.
 *
 * Text is copied as it is, a lone surrogate included: whether one is a value is
 * its Schema's question. A key written twice in JSON text is the last one, as
 * `JSON.parse` reads it, for every check after this as well. It imports
 * nothing of Effect: a page that decodes a key holds it.
 */
import { isPlainObject } from './platform.js'

/** What `takeWire` admits: nesting below the root, values (each key and each value counts), text length. */
export interface WireLimits {
  readonly maxDepth: number
  readonly maxValues: number
  readonly maxString: number
}

/** Why a value was not taken: the limit it is past, with what was found, or what it is. */
export type WireRefusal =
  | {
      readonly kind: keyof WireLimits
      readonly limit: number
      readonly actual: number
    }
  | { readonly kind: 'unreadable' | 'cyclic' | 'non-plain' }

class TakenCopy {
  readonly #copy: unknown
  constructor(copy: unknown) {
    this.#copy = copy
  }
  static open(taken: TakenCopy): unknown {
    if (!(#copy in taken)) {
      throw new Error('[metakit] a decoder was given a value takeWire did not take')
    }
    return taken.#copy
  }
}
/** Outside data, copied: what a decoder reads (`openTaken`). */
export type Taken = TakenCopy

/** A field read before the rest (a format's version), given to the copy and never read again. */
interface ReadFirst {
  readonly key: string
  readonly value: unknown
}

/** The copy in `taken`. Throws for anything `takeWire` did not make. */
export const openTaken = (taken: Taken): unknown => TakenCopy.open(taken)

/** What a subtree already copied counts for where it is met again. */
interface Copied {
  readonly value: unknown
  readonly values: number
  readonly height: number
}

/**
 * `raw` copied once, or why it is not taken. The root is at depth `from`
 * (0): a format whose own nesting is not to count starts below it. `first` is
 * a field of the root the caller has read already.
 */
export const takeWire = (
  raw: unknown,
  limits: WireLimits,
  from = 0,
  first?: ReadFirst,
): { readonly taken: Taken } | { readonly refusal: WireRefusal } => {
  let refusal: WireRefusal = { kind: 'unreadable' }
  let values = 0
  const active = new Set<object>()
  const known = new Map<object, Copied>()
  const refuse = (why: WireRefusal): never => {
    refusal = why
    throw why
  }
  const bound = (kind: keyof WireLimits, actual: number): void => {
    if (actual > limits[kind]) refuse({ kind, limit: limits[kind], actual })
  }
  const count = (more: number): void => bound('maxValues', (values += more))
  /** The copy of `value`, and how many levels of objects it holds below itself (-1 for a leaf). */
  const copy = (value: unknown, depth: number): readonly [unknown, number] => {
    count(1)
    if (typeof value === 'string') bound('maxString', value.length)
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      return [value, -1]
    }
    if (typeof value === 'number' && Number.isFinite(value)) return [value, -1]
    if (typeof value !== 'object') return refuse({ kind: 'non-plain' })
    if (active.has(value)) refuse({ kind: 'cyclic' })
    const before = known.get(value)
    bound('maxDepth', depth + (before?.height ?? 0))
    if (before !== undefined) {
      count(before.values - 1)
      return [before.value, before.height]
    }
    active.add(value)
    const start = values - 1
    let height = 0
    let out: object
    const put = (key: string | number, held: unknown): void => {
      const [part, below] = copy(held, depth + 1)
      height = Math.max(height, below + 1)
      // Defined, not assigned: `__proto__` is a field like any other.
      Object.defineProperty(out, key, {
        value: part,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) refuse({ kind: 'non-plain' })
      const size: unknown = value.length
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
        return refuse({ kind: 'unreadable' })
      }
      bound('maxValues', values + size)
      // Its elements and its length; one more or less is a field of its own or a hole.
      if (Reflect.ownKeys(value).length !== size + 1) refuse({ kind: 'non-plain' })
      out = []
      for (let i = 0; i < size; i++) put(i, value[i])
    } else {
      if (!isPlainObject(value)) refuse({ kind: 'non-plain' })
      const keys = Object.keys(value)
      if (Reflect.ownKeys(value).length !== keys.length) refuse({ kind: 'non-plain' })
      out = {}
      const read = depth === from ? first : undefined
      const field = (key: string): void => {
        copy(key, depth)
        put(key, key === read?.key ? read.value : Reflect.get(value, key))
      }
      // A field read already counts and stands, whatever the object now says of it.
      if (read !== undefined) field(read.key)
      for (const key of keys) if (key !== read?.key) field(key)
    }
    active.delete(value)
    known.set(value, { value: out, values: values - start, height })
    return [out, height]
  }
  try {
    return { taken: new TakenCopy(copy(raw, from)[0]) }
  } catch {
    // What threw and was no refusal is the caller's own code (a getter, a trap), or a stack its limits let run out.
    return { refusal }
  }
}

/** `refusal` in words. */
export const describeRefusal = (refusal: WireRefusal): string =>
  'limit' in refusal
    ? `${refusal.actual} exceeds ${refusal.kind} ${refusal.limit}`
    : `${refusal.kind} wire value`

/**
 * The version `raw` names under `key`, read once and before anything else, for
 * a format whose version decides how the rest is read; `undefined` where it is
 * no object or has no such field of its own, which its Schema then refuses.
 */
export const readVersion = (
  raw: unknown,
  key: string,
): { readonly first: ReadFirst | undefined } | { readonly refusal: WireRefusal } => {
  if (typeof raw !== 'object' || raw === null) return { first: undefined }
  try {
    return {
      first: Object.hasOwn(raw, key) ? { key, value: Reflect.get(raw, key) } : undefined,
    }
  } catch {
    return { refusal: { kind: 'unreadable' } }
  }
}
