/**
 * Capture built-ins at load so a caller or proxy trap cannot replace what
 * MetaKit's copies and checks trust mid-step. Effect's parser still uses
 * live built-ins. Pure wrappers let bundlers drop unused property reads
 * that might otherwise run a getter.
 */
export const apply = Reflect.apply
export const freeze = Object.freeze
export const create = Object.create
export const ownKeys = Reflect.ownKeys
export const descriptorOf = Object.getOwnPropertyDescriptor
export const protoOf = Object.getPrototypeOf
export const hasOwn = /* @__PURE__ */ (() => Object.hasOwn)() // at load
export const isArray = /* @__PURE__ */ (() => Array.isArray)() // at load
export const same = Object.is
export const isSafeInteger = /* @__PURE__ */ (() => Number.isSafeInteger)() // at load
export const isFiniteNumber = /* @__PURE__ */ (() => Number.isFinite)() // at load
export const isInteger = /* @__PURE__ */ (() => Number.isInteger)() // at load
export const max = Math.max
export const min = Math.min
export const trunc = Math.trunc
export const imul = Math.imul
export const isFrozen = Object.isFrozen
export const asText = String
export const toBigInt = BigInt
export const asJson = JSON.stringify
export const ownNames = Object.keys
export const ownSymbols = Object.getOwnPropertySymbols

/** What a check caught, as text: a caller's thrown value may throw again when shown. */
export const thrownText = (thrown: unknown): string => {
  try {
    return asText(thrown)
  } catch {
    return 'a value that cannot be shown'
  }
}

// A built-in method as a function of its receiver and arguments, bound at load to the method and to
// `Function.prototype.call` as they were then: no later swap of either reaches a call of it.
const call = /* @__PURE__ */ (() => Function.prototype.call)() // at load

const charCodeAt = /* @__PURE__ */ (() => String.prototype.charCodeAt)() // at load

/** The UTF-16 code unit of `text` at `at` (`String.prototype.charCodeAt`). */
// at load: bound once, to the method and `call` as they were then
export const codeAt: (text: string, at: number) => number = /* @__PURE__ */ call.bind(charCodeAt)

const stringCodePointAt = /* @__PURE__ */ (() => String.prototype.codePointAt)() // at load

/** The Unicode code point of `text` at `at` (`String.prototype.codePointAt`). */
export const codePointAt: (text: string, at: number) => number | undefined =
  /* @__PURE__ */ call.bind(stringCodePointAt) // at load: bound once, to the method and `call` as they were then

const exec = /* @__PURE__ */ (() => RegExp.prototype.exec)() // at load

/** Whether `pattern` (not global, nor sticky) matches `text`, by `RegExp.prototype.exec` as it was at load. */
export const matches = (pattern: RegExp, text: string): boolean =>
  apply(exec, pattern, [text]) !== null
export const arrayProto: object = /* @__PURE__ */ (() => Array.prototype)() // at load
export const objectProto: object = /* @__PURE__ */ (() => Object.prototype)() // at load
export const errorProto: object = /* @__PURE__ */ (() => Error.prototype)() // at load
export const promiseProto: object = /* @__PURE__ */ (() => Promise.prototype)() // at load
export const define = Reflect.defineProperty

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
const listProto: object = /* @__PURE__ */ (() => {
  const own = { [Symbol.iterator]: Array.prototype[Symbol.iterator] } // at load
  return Object.freeze(Object.setPrototypeOf(own, null)) // at load
})()

/**
 * A list `scratch` makes: its elements by index, its length, and its iterator.
 * It has no method of an array, and this type says so: a call of one is an error
 * of the compiler's, not of the step that meets it. `listOf` gives an array of it.
 */
export interface Scratch<A> extends Iterable<A> {
  length: number
  [at: number]: A
}

/**
 * A list MetaKit fills for its own reading, never a copy: its prototype
 * holds no setter (`listProto`), so `add` assigns past its end and no setter
 * a caller puts on `Array.prototype` or `Object.prototype` runs, at a
 * fraction of `put`'s cost. MetaKit reads it by index only.
 */
export const scratch = <A>(): Scratch<A> => protoSet([], listProto)

/** Whether `value`, a list of `scratch`'s or something that is none, is the list. */
export const isScratch: <A>(value: Scratch<A> | object) => value is Scratch<A> = isArray

const ArrayOf = Array
const arrayFrom = /* @__PURE__ */ (() => Array.from)() // at load

const arrayOf = /* @__PURE__ */ (() => Array.of)() // at load

// `Array.prototype.toSpliced` as it was at load: it makes its result by `ArrayCreate` (never a
// species a caller set), reads its receiver by index and defines each element, so no setter a
// caller puts on a prototype runs; it is native, and the cheapest way to make a list safely. A
// host older than it (2023) gets `Array.of`, as safe and slower.
const splicing: unknown = /* @__PURE__ */ (() => descriptorOf(arrayProto, 'toSpliced')?.value)() // at load
const toSpliced = typeof splicing === 'function' ? splicing : undefined
const NO_ARGS: ReadonlyArray<never> = /* @__PURE__ */ freeze([])

/**
 * A new array of `length` elements, the i-th `f(i)`, an ordinary array a
 * caller may read and keep. Each element is defined, so no setter a caller
 * puts on `Array.prototype` runs: a list of one or two, which most parts of a
 * term are, is written whole, and a longer one is made by `Array.from` as it
 * was at load, over a length with no prototype.
 */
export const filled = <A>(length: number, f: (at: number) => A): Array<A> =>
  length === 1
    ? [f(0)]
    : length === 2
      ? [f(0), f(1)]
      : apply(arrayFrom, ArrayOf, [protoSet({ length }, null), (_: unknown, at: number) => f(at)])

/** A new ordinary array holding the elements of `items`, each read by index and defined. */
export const listOf = <A>(items: ArrayLike<A>): Array<A> =>
  toSpliced === undefined ? apply(arrayOf, ArrayOf, items) : apply(toSpliced, items, NO_ARGS)

/**
 * A new ordinary array holding `items` with `remove` of them at `at` taken
 * out and those of `put` in, each read by index and defined.
 */
export const splicedOf = <A>(
  items: ArrayLike<A>,
  at: number,
  remove: number,
  put: ArrayLike<A> = NO_ARGS,
): Array<A> => {
  if (toSpliced === undefined) {
    const out: Array<A> = []
    for (let each = 0; each < at; each++) append(out, items[each])
    for (let each = 0; each < put.length; each++) append(out, put[each])
    for (let each = at + remove; each < items.length; each++) append(out, items[each])
    return out
  }
  // The call's arguments: `at`, `remove`, then each of `put`, themselves made by `toSpliced`.
  const args: ArrayLike<unknown> =
    put.length === 0 ? [at, remove] : apply(toSpliced, put, [0, 0, at, remove])
  return apply(toSpliced, items, args)
}

/** `value` after the last element of `out`, a list `scratch` made. */
export const add = <A>(out: Scratch<A>, value: A): void => {
  out[out.length] = value
}
const WeakSetOf = WeakSet
const weakHas: Function = /* @__PURE__ */ (() => call.bind(WeakSet.prototype.has))() // at load
const weakAdd: Function = /* @__PURE__ */ (() => call.bind(WeakSet.prototype.add))() // at load
const weakDelete: Function = /* @__PURE__ */ (() => call.bind(WeakSet.prototype.delete))() // at load
const WeakMapOf = WeakMap
const weakGet: Function = /* @__PURE__ */ (() => call.bind(WeakMap.prototype.get))() // at load
const weakPut: Function = /* @__PURE__ */ (() => call.bind(WeakMap.prototype.set))() // at load

/** Values of any kind recorded as a check meets them, scalars included. */
export interface Seen {
  readonly has: (value: unknown) => boolean
  readonly add: (value: unknown) => void
}

const SetOf = Set
const setHas: Function = /* @__PURE__ */ (() => call.bind(Set.prototype.has))() // at load
const setAdd: Function = /* @__PURE__ */ (() => call.bind(Set.prototype.add))() // at load

/** Read each row by position. Set's iterable constructor would call the current iterator and add method. */
export const setFromRows = (rows: ArrayLike<unknown>): ReadonlySet<unknown> => {
  const set = new SetOf<unknown>()
  for (let i = 0; i < rows.length; i++) setAdd(set, rows[i])
  return set
}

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
const mapGet: Function = /* @__PURE__ */ (() => call.bind(Map.prototype.get))() // at load
const mapSet: Function = /* @__PURE__ */ (() => call.bind(Map.prototype.set))() // at load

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

/** An own data property, without running a getter or reading an inherited value. */
export const dataOf = (object: object, key: PropertyKey): unknown => {
  const data = descriptorOf(object, key)
  return data !== undefined && hasOwn(data, 'value') ? data.value : undefined
}

/** What a built-in iterator gives, by its `next` captured at load. */
export const drained = (iterator: unknown, next: Function): Scratch<unknown> => {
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

/** Whether two lists are both absent or have identical items in order. */
export const sameItems = <A>(
  a: ReadonlyArray<A> | undefined,
  b: ReadonlyArray<A> | undefined,
): boolean =>
  a === b ||
  (a !== undefined && b !== undefined && a.length === b.length && every(a, (v, i) => v === b[i]))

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
  // A copy of `list`, each place then written with its image: a write to an element it holds.
  const out = listOf(list) as Array<unknown> as Array<B>
  for (let at = 0, length = list.length; at < length; at++) out[at] = f(list[at]!, at)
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
  let kept = 0
  for (let at = 0, length = list.length; at < length; at++) {
    const item = list[at]!
    if (!test(item)) continue
    // A copy of `list`, made at the first kept element; each kept one written at its place in it.
    out ??= listOf(list)
    out[kept++] = item
  }
  if (out === undefined) return EMPTY
  out.length = kept
  return out
}

/** `first`, then the elements of `rest`, in a new array. */
export const prepend = <A>(first: A, rest: ArrayLike<A>): Array<A> => splicedOf(rest, 0, 0, [first])

/** The elements of `list` from index `from` up to `to` (its length where none), in a new array. */
export const sliced = <A>(list: ArrayLike<A>, from: number, to: number = list.length): Array<A> => {
  const end = to < list.length ? to : list.length
  const start = max(0, from)
  if (start >= end) return []
  return splicedOf(splicedOf(list, end, list.length - end), 0, start)
}

/** The elements of `a`, then those of `b`, in a new array. */
export const concat = <A>(a: ArrayLike<A>, b: ArrayLike<A>): Array<A> =>
  splicedOf(a, a.length, 0, b)

const arraySort = /* @__PURE__ */ (() => Array.prototype.sort)() // at load

/** Sorts `items` in place by `compare`, using `Array.prototype.sort` as it was at load. */
export const sort = <A>(items: Array<A>, compare: (a: A, b: A) => number): Array<A> =>
  // cast: `Array.prototype.sort` returns its receiver
  apply(arraySort, items, [compare]) as Array<A>

export const setProto: object = /* @__PURE__ */ (() => Set.prototype)() // at load
const setValues = /* @__PURE__ */ (() => Set.prototype.values)() // at load
const setNext: Function = /* @__PURE__ */ (() => Object.getPrototypeOf(new Set().values()).next)() // at load
export const mapProto: object = /* @__PURE__ */ (() => Map.prototype)() // at load
const mapEntries = /* @__PURE__ */ (() => Map.prototype.entries)() // at load
const mapNext: Function = /* @__PURE__ */ (() => Object.getPrototypeOf(new Map().entries()).next)() // at load

/** A `Set`'s elements in insertion order, read by functions captured at load. */
export const setItems = (set: object): Scratch<unknown> =>
  drained(apply(setValues, set, []), setNext)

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

export const recordPrototype = (proto: unknown): boolean => proto === objectProto || proto === null

const mayBeBuiltin = (value: object): boolean => {
  const proto: unknown = protoOf(value)
  return !recordPrototype(proto) && proto !== arrayProto
}

const dateGetTime = /* @__PURE__ */ (() => Date.prototype.getTime)() // at load

/** The timestamp of `value` where it is a `Date` (by `Date.prototype.getTime` at load); undefined otherwise. */
export const dateTime = (value: unknown): number | undefined => {
  if (typeof value !== 'object' || value === null || !mayBeBuiltin(value)) return undefined
  try {
    // cast: `Date.prototype.getTime` returns a number or throws on a non-Date
    return apply(dateGetTime, value, []) as number
  } catch {
    return undefined
  }
}

const regexpProto: object = /* @__PURE__ */ (() => RegExp.prototype)() // at load
const regexpSource = /* @__PURE__ */ (() => getter(RegExp.prototype, 'source'))() // at load
const regexpFlags = /* @__PURE__ */ (() => getter(RegExp.prototype, 'flags'))() // at load

/** `/${source}/${flags}` where `value` is a `RegExp` (by captured getters at load); undefined otherwise. */
export const regExpText = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null || value === regexpProto || !mayBeBuiltin(value))
    return undefined
  try {
    return `/${textOf(regexpSource, value)}/${textOf(regexpFlags, value)}`
  } catch {
    return undefined
  }
}

/** A replaced prototype never turns an array into a record. */
export const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || isArray(value)) return false
  return recordPrototype(protoOf(value))
}
