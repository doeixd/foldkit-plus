/**
 * The platform functions a check calls, captured when MetaKit loads, and
 * the records a check keeps of the objects it meets, asked of only through
 * them: a caller that later replaces a global, a built-in's method or
 * `Function.prototype.call` reaches neither a copy a check makes nor what
 * a check trusts. It imports nothing.
 */

export const apply = Reflect.apply
export const freeze = Object.freeze
export const create = Object.create
const define = Reflect.defineProperty

// The one descriptor `put` hands the platform: no prototype, so a `get` or `set` a caller adds to `Object.prototype` never joins it.
const slot: PropertyDescriptor = Object.setPrototypeOf(
  { value: undefined, enumerable: true, writable: true, configurable: true },
  null,
)

/**
 * Puts `value` at `key` of `out`, an object a copy is building, as an own
 * enumerable data property. A plain assignment (or `push`) would run a
 * setter `out`'s prototypes hold, which could leave an accessor in a copy
 * MetaKit then trusts.
 */
export const put = (out: object, key: PropertyKey, value: unknown): void => {
  slot.value = value
  define(out, key, slot)
  slot.value = undefined
}

/** `value` put after the last element of `out`, an array a copy is building. */
export const append = (out: Array<unknown>, value: unknown): void => put(out, out.length, value)
const WeakSetOf = WeakSet
const weakHas = WeakSet.prototype.has
const weakAdd = WeakSet.prototype.add
const weakDelete = WeakSet.prototype.delete
const WeakMapOf = WeakMap
const weakGet = WeakMap.prototype.get
const weakPut = WeakMap.prototype.set

/** Objects recorded as a check meets them. */
export interface Marks {
  readonly has: (value: object) => boolean
  readonly add: (value: object) => void
  readonly delete: (value: object) => void
}

export const marks = (): Marks => {
  const held = new WeakSetOf<object>()
  return freeze({
    has: (value: object) => apply(weakHas, held, [value]),
    add: (value: object) => void apply(weakAdd, held, [value]),
    delete: (value: object) => void apply(weakDelete, held, [value]),
  })
}

/** What a check records of an object it meets. */
export interface Facts<K extends object, V> {
  readonly get: (key: K) => V | undefined
  readonly set: (key: K, value: V) => void
}

export const facts = <K extends object, V>(): Facts<K, V> => {
  const held = new WeakMapOf<K, V>()
  return freeze({
    get: (key: K): V | undefined => apply(weakGet, held, [key]),
    set: (key: K, value: V) => void apply(weakPut, held, [key, value]),
  })
}

/** A built-in accessor of the platform, read once at load; undefined where the host's class has none. */
export const getter = (proto: object, name: PropertyKey): Function | undefined => {
  const get: unknown = Object.getOwnPropertyDescriptor(proto, name)?.get
  return typeof get === 'function' ? get : undefined
}

/** An own data property of a result the platform made, read without running a getter. */
const dataOf = (step: object, key: PropertyKey): unknown =>
  Object.getOwnPropertyDescriptor(step, key)?.value

/** What a built-in iterator gives, by its `next` captured at load. */
export const drained = (iterator: unknown, next: Function): Array<unknown> => {
  const out: Array<unknown> = []
  for (;;) {
    const step: unknown = apply(next, iterator, [])
    if (typeof step !== 'object' || step === null || dataOf(step, 'done') === true) return out
    append(out, dataOf(step, 'value'))
  }
}

/** What a function captured at load reads off a built-in; where the host lacks it, a throw, read as a value whose reading throws. */
export const readWith = (read: Function | undefined, value: object): unknown => {
  if (read === undefined) throw new TypeError('this host gives no way to read it')
  return apply(read, value, [])
}

export const textOf = (read: Function | undefined, value: object): string =>
  String(readWith(read, value))
