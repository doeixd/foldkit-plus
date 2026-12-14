/**
 * The platform functions the copy and the checks call, captured when MetaKit
 * loads; list helpers that read arrays by index; and the records a check
 * keeps of what it meets, asked of only through them. A caller, or a
 * proxy's trap mid-step, that replaces a global, a built-in's method, an
 * iterator or `Function.prototype.call` reaches neither a copy a check makes
 * nor what a check trusts. Effect's own functions, which a check also calls
 * (its parser among them), read built-ins as they find them. It imports
 * nothing.
 */

export const apply = Reflect.apply
export const freeze = Object.freeze
export const create = Object.create
export const ownKeys = Reflect.ownKeys
export const descriptorOf = Object.getOwnPropertyDescriptor
export const protoOf = Object.getPrototypeOf
export const hasOwn = Object.hasOwn
export const isArray = Array.isArray
export const same = Object.is
export const isSafeInteger = Number.isSafeInteger
export const isFiniteNumber = Number.isFinite
export const isInteger = Number.isInteger
export const max = Math.max
export const min = Math.min
export const trunc = Math.trunc
export const imul = Math.imul
export const isFrozen = Object.isFrozen
export const asText = String
export const asJson = JSON.stringify
export const ownNames = Object.keys

// A built-in method as a function of its receiver and arguments, bound at load to the method and to
// `Function.prototype.call` as they were then: no later swap of either reaches a call of it.
const call = Function.prototype.call

const charCodeAt = String.prototype.charCodeAt

/** The UTF-16 code unit of `text` at `at` (`String.prototype.charCodeAt`). */
// at load: bound once, to the method and `call` as they were then
export const codeAt: (text: string, at: number) => number = /* @__PURE__ */ call.bind(charCodeAt)

const exec = RegExp.prototype.exec

/** Whether `pattern` (not global, nor sticky) matches `text`, by `RegExp.prototype.exec` as it was at load. */
export const matches = (pattern: RegExp, text: string): boolean =>
  apply(exec, pattern, [text]) !== null
export const arrayProto: object = Array.prototype
export const objectProto: object = Object.prototype
export const errorProto: object = Error.prototype
export const promiseProto: object = Promise.prototype
const define = Reflect.defineProperty

// The one descriptor `put` hands the platform: no prototype, so a `get` or `set` a caller adds to `Object.prototype` never joins it.
const slot: PropertyDescriptor = /* @__PURE__ */ Object.setPrototypeOf(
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

const protoSet = Object.setPrototypeOf

/**
 * The prototype of a list `scratch` makes, made once at load and frozen: it
 * has no prototype of its own and holds only `Symbol.iterator`, the array
 * iterator as it was then, so no setter is on the list's chain and a reader
 * outside MetaKit that iterates it (`for…of`, a spread) still can.
 */
const listProto: object = /* @__PURE__ */ Object.freeze(
  Object.setPrototypeOf({ [Symbol.iterator]: Array.prototype[Symbol.iterator] }, null), // at load
)

/**
 * A list MetaKit fills for its own reading, never a copy: its prototype
 * holds no setter (`listProto`), so `add` assigns past its end and no setter
 * a caller puts on `Array.prototype` or `Object.prototype` runs, at a
 * fraction of `put`'s cost. MetaKit reads it by index only.
 */
export const scratch = <A>(): Array<A> => protoSet([], listProto)

const ArrayOf = Array
const arrayFrom = Array.from

/**
 * A new array of `length` elements, the i-th `f(i)`, an ordinary array a
 * caller may read and keep: `Array.from` as it was at load, over a length
 * with no prototype, defines each element, so no setter a caller puts on
 * `Array.prototype` runs, at a fraction of `put`'s cost per element.
 */
export const filled = <A>(length: number, f: (at: number) => A): Array<A> =>
  apply(arrayFrom, ArrayOf, [protoSet({ length }, null), (_: unknown, at: number) => f(at)])

const arrayOf = Array.of

/**
 * A new ordinary array holding the elements of `items`, read by index (a
 * function's arguments are read so, by no iterator): `Array.of` as it was at
 * load defines each, so no setter a caller puts on `Array.prototype` runs.
 * Several times faster than filling one: for a list of a node's few items,
 * not one of many thousands, which would pass as as many arguments.
 */
export const listOf = <A>(items: ArrayLike<A>): Array<A> => apply(arrayOf, ArrayOf, items)

/** `value` after the last element of `out`, a list `scratch` made. */
export const add = <A>(out: Array<A>, value: A): void => {
  out[out.length] = value
}
const WeakSetOf = WeakSet
const weakHas: Function = /* @__PURE__ */ call.bind(WeakSet.prototype.has) // at load
const weakAdd: Function = /* @__PURE__ */ call.bind(WeakSet.prototype.add) // at load
const weakDelete: Function = /* @__PURE__ */ call.bind(WeakSet.prototype.delete) // at load
const WeakMapOf = WeakMap
const weakGet: Function = /* @__PURE__ */ call.bind(WeakMap.prototype.get) // at load
const weakPut: Function = /* @__PURE__ */ call.bind(WeakMap.prototype.set) // at load

/** Values of any kind recorded as a check meets them, scalars included. */
export interface Seen {
  readonly has: (value: unknown) => boolean
  readonly add: (value: unknown) => void
}

const SetOf = Set
const setHas: Function = /* @__PURE__ */ call.bind(Set.prototype.has) // at load
const setAdd: Function = /* @__PURE__ */ call.bind(Set.prototype.add) // at load

export const seen = (): Seen => {
  const held = new SetOf<unknown>()
  return freeze({
    has: (value: unknown) => setHas(held, value),
    add: (value: unknown) => void setAdd(held, value),
  })
}

/** What a check records by a key of any kind, scalars included. */
export interface Table<K, V> {
  readonly get: (key: K) => V | undefined
  readonly set: (key: K, value: V) => void
}

const MapOf = Map
const mapGet: Function = /* @__PURE__ */ call.bind(Map.prototype.get) // at load
const mapSet: Function = /* @__PURE__ */ call.bind(Map.prototype.set) // at load

export const table = <K, V>(): Table<K, V> => {
  const held = new MapOf<K, V>()
  return freeze({
    get: (key: K): V | undefined => mapGet(held, key),
    set: (key: K, value: V) => void mapSet(held, key, value),
  })
}

/** Objects recorded as a check meets them. */
export interface Marks {
  readonly has: (value: object) => boolean
  readonly add: (value: object) => void
  readonly delete: (value: object) => void
}

export const marks = (): Marks => {
  const held = new WeakSetOf<object>()
  return freeze({
    has: (value: object) => weakHas(held, value),
    add: (value: object) => void weakAdd(held, value),
    delete: (value: object) => void weakDelete(held, value),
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
    get: (key: K): V | undefined => weakGet(held, key),
    set: (key: K, value: V) => void weakPut(held, key, value),
  })
}

/** A built-in accessor of the platform, read once at load; undefined where the host's class has none. */
export const getter = (proto: object, name: PropertyKey): Function | undefined => {
  const get: unknown = descriptorOf(proto, name)?.get
  return typeof get === 'function' ? get : undefined
}

/** An own data property of a result the platform made, read without running a getter. */
const dataOf = (step: object, key: PropertyKey): unknown => descriptorOf(step, key)?.value

/** What a built-in iterator gives, by its `next` captured at load. */
export const drained = (iterator: unknown, next: Function): Array<unknown> => {
  const out = scratch<unknown>()
  for (;;) {
    const step: unknown = apply(next, iterator, [])
    if (typeof step !== 'object' || step === null || dataOf(step, 'done') === true) return out
    add(out, dataOf(step, 'value'))
  }
}

/** What a function captured at load reads off a built-in; where the host lacks it, a throw, read as a value whose reading throws. */
export const readWith = (read: Function | undefined, value: object): unknown => {
  if (read === undefined) throw new TypeError('this host gives no way to read it')
  return apply(read, value, [])
}

export const textOf = (read: Function | undefined, value: object): string =>
  `${readWith(read, value) as string}`

// A list's elements are read by index, its length once: no `Array.prototype` method, iterator or
// spread a caller replaced (from a proxy's trap, during a check) runs. The lists are ones MetaKit
// or Effect made (a Schema's AST, a check, a copy), so none holds a hole.

/** Whether `test` holds of some element of `list`. */
export const some = <A>(list: ArrayLike<A>, test: (item: A, at: number) => boolean): boolean => {
  for (let at = 0, length = list.length; at < length; at++) if (test(list[at]!, at)) return true
  return false
}

/** Whether `test` holds of every element of `list`. */
export const every = <A>(list: ArrayLike<A>, test: (item: A, at: number) => boolean): boolean =>
  !some(list, (item, at) => !test(item, at))

/** The first element of `list` `test` holds of; undefined where none. */
export function find<A, B extends A>(
  list: ArrayLike<A>,
  test: (item: A) => item is B,
): B | undefined
export function find<A>(list: ArrayLike<A>, test: (item: A) => boolean): A | undefined
export function find<A>(list: ArrayLike<A>, test: (item: A) => boolean): A | undefined {
  for (let at = 0, length = list.length; at < length; at++) if (test(list[at]!)) return list[at]
  return undefined
}

/** The index of the first element of `list` `test` holds of; -1 where none. */
export const indexWhere = <A>(
  list: ArrayLike<A>,
  test: (item: A, at: number) => boolean,
): number => {
  for (let at = 0, length = list.length; at < length; at++) if (test(list[at]!, at)) return at
  return -1
}

/** Whether `list` holds `value` (by `===`). */
export const includes = <A>(list: ArrayLike<A>, value: unknown): boolean =>
  some(list, item => item === value)

/** None, shared: what `map` and `filter` give where they keep nothing. */
const EMPTY: ReadonlyArray<never> = /* @__PURE__ */ freeze([])

/** Each element of `list` through `f`, in a new list. */
export const map = <A, B>(list: ArrayLike<A>, f: (item: A, at: number) => B): ReadonlyArray<B> => {
  if (list.length === 0) return EMPTY
  const out = scratch<B>()
  for (let at = 0, length = list.length; at < length; at++) add(out, f(list[at]!, at))
  return out
}

/** The elements of `list` `test` holds of, in a new list. */
export function filter<A, B extends A>(
  list: ArrayLike<A>,
  test: (item: A) => item is B,
): ReadonlyArray<B>
export function filter<A>(list: ArrayLike<A>, test: (item: A) => boolean): ReadonlyArray<A>
export function filter<A>(list: ArrayLike<A>, test: (item: A) => boolean): ReadonlyArray<A> {
  let out: Array<A> | undefined
  for (let at = 0, length = list.length; at < length; at++)
    if (test(list[at]!)) add((out ??= scratch<A>()), list[at]!)
  return out ?? EMPTY
}

/** `first`, then the elements of `rest`, in a new array. */
export const prepend = <A>(first: A, rest: ArrayLike<A>): Array<A> => {
  const out: Array<A> = [first]
  for (let at = 0, length = rest.length; at < length; at++) append(out, rest[at])
  return out
}

/** The elements of `list` from index `from` up to `to` (its length where none), in a new array. */
export const sliced = <A>(list: ArrayLike<A>, from: number, to: number = list.length): Array<A> => {
  const out: Array<A> = []
  for (let at = max(0, from), end = to < list.length ? to : list.length; at < end; at++)
    append(out, list[at])
  return out
}

/** The elements of `a`, then those of `b`, in a new array. */
export const concat = <A>(a: ArrayLike<A>, b: ArrayLike<A>): Array<A> => {
  const out: Array<A> = []
  for (let at = 0, length = a.length; at < length; at++) append(out, a[at])
  for (let at = 0, length = b.length; at < length; at++) append(out, b[at])
  return out
}

export const setProto: object = Set.prototype
const setValues = Set.prototype.values
// Read at load, each in a call a bundler may drop where nothing on the page reads it.
const setNext: Function = /* @__PURE__ */ (() => Object.getPrototypeOf(new Set().values()).next)()
export const mapProto: object = Map.prototype
const mapEntries = Map.prototype.entries
// Read at load too.
const mapNext: Function = /* @__PURE__ */ (() => Object.getPrototypeOf(new Map().entries()).next)()

/** A `Set`'s elements in insertion order, read by functions captured at load. */
export const setItems = (set: object): Array<unknown> => drained(apply(setValues, set, []), setNext)

/** A `Map`'s entries in insertion order, each `[key, value]`, read by functions captured at load. */
export const mapItems = (held: object): ReadonlyArray<readonly [unknown, unknown]> =>
  map(
    drained(apply(mapEntries, held, []), mapNext),
    entry =>
      // cast: a Map iterator's step value is the array `[key, value]` the platform made
      [dataOf(entry as object, 0), dataOf(entry as object, 1)] as const,
  )

/** Whether `value` is an object whose prototype is exactly `proto`. */
export const isOf = (value: unknown, proto: object): value is object =>
  typeof value === 'object' && value !== null && protoOf(value) === proto
