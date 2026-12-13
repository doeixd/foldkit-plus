/**
 * The copy a check makes of a state before it reads it: the check
 * never reads the caller's value but once, into a value MetaKit made, and
 * that copy, not the caller's value, is the state a step gives. Code that
 * runs while a value is read (a proxy's trap, a getter) can then answer only
 * once, and whatever it answers is what is checked: nothing it does later
 * reaches the copy.
 *
 * A walk read once, guided by what a Schema says of each place (`Guide`, one
 * for the Effect side and one for the lowered side): a plain object or array
 * is read by its own data properties, each once, into a frozen plain copy; a
 * value of a kind the walk knows is rebuilt from what was read of it once
 * (a `Set`, a `Map`, a `Date`, a `RegExp` without its `lastIndex`, a typed
 * array, a `URL` and its search parameters here; an `Option`, a
 * `Schema.Class` instance, a keyed list and Effect's data kinds by the
 * guide). An accessor, own or a declared field held only by inheritance, is
 * refused at its place without being run; a value of a kind no copy can
 * rebuild is refused at its place, named.
 *
 * A copy is trusted as it is only where MetaKit made it and nothing that
 * reaches it can change it or what its check reads (frozen plain data, an
 * `Option` of such parts): it is recorded in `made`, and a later copy takes
 * it as it is, so a step copies only what it brings in. Everything else (a
 * built-in, a `BigDecimal`, a class instance) is read again at every check.
 * Every platform function the copy calls is captured when MetaKit loads
 * (`platform.ts`), so a caller that replaces a global or a built-in's method
 * later changes no copy. It imports nothing of Effect, so both step checks
 * share it.
 */
import {
  append,
  apply,
  create,
  drained,
  facts,
  freeze,
  getter,
  marks,
  type Marks,
  put,
  readWith,
  textOf,
} from './platform.js'

/** Values MetaKit made that can never change, nor can what a check reads of them: each part a scalar or such a value; each dies with its value. */
export const made = marks() // state: grows as copies are made; a value is added once it and every part of it can never change

/**
 * Values a copy made, those that can change (a `Set`, a `Date`, a class
 * instance) included: built by the platform, by MetaKit, or by a
 * `Schema.Class`'s constructor, which may return a proxy (never `made`, so
 * checked again at every step like any instance). A later copy reads one
 * again (it may have changed, its prototype included) and gives it back as
 * it is where every part reads the same, so a step that changes nothing
 * gives back the state a step gave.
 */
export const ours = marks() // state: grows as copies are made; each dies with its value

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

/** What `earlier` holds at its own data property `key`, read without running a getter; undefined otherwise, or where the read throws (a revoked proxy). */
export const priorAt = (earlier: unknown, key: PropertyKey): unknown => {
  if (earlier === null || (typeof earlier !== 'object' && typeof earlier !== 'function'))
    return undefined
  try {
    const descriptor = Object.getOwnPropertyDescriptor(earlier, key)
    return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined
  } catch {
    return undefined
  }
}

/** An array whose prototype is `Array.prototype`, as decoded form holds a list. */
export const isPlainArray = (value: unknown): value is ReadonlyArray<unknown> =>
  Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype

/**
 * Why a copy could not be made, `at` the place below the value copied:
 * `kind` names a value no copy can rebuild; undefined where the place holds
 * an accessor or a property that is not data, which the check refuses as
 * not a value of its Schema.
 */
export class Stop<S> {
  constructor(
    readonly at: Array<S>,
    readonly kind: string | undefined,
  ) {}

  /** The same refusal one `segment` further from the place copied (none: the same place). */
  under(segment: S | undefined): this {
    if (segment !== undefined) this.at.unshift(segment)
    return this
  }
}

/** What one step's copying shares: the copies it made, which a second owner's check takes as they are, and the values being read, so a value that holds itself is refused. */
export interface Copying {
  readonly fresh: Marks
  readonly open: Marks
}

export const copying = (): Copying => ({ fresh: marks(), open: marks() })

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

/**
 * A copy of `value` under `guide`, or the `Stop` that refuses it: `earlier`
 * is what the place held before the step, read only where MetaKit made it,
 * so a keyed list copies only the rows it holds that `earlier` did not.
 */
export const copyOf = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: unknown,
  earlier: unknown,
  state: Copying,
): unknown => {
  if (typeof value === 'function') return new Stop<S>([], 'a function')
  if (!isObject(value) || made.has(value) || state.fresh.has(value)) return value
  if (state.open.has(value)) return new Stop<S>([], 'a value that holds itself')
  state.open.add(value)
  try {
    const copy: Copy<G> = (below, part, before) => copyOf(side, below, part, before, state)
    return objectCopy(
      side,
      guide,
      value,
      isObject(earlier) && made.has(earlier) ? earlier : undefined,
      copy,
      state,
    )
  } catch {
    // A read that throws (a revoked proxy, a trap that throws) leaves nothing to check.
    return new Stop<S>([], 'a value whose reading throws')
  } finally {
    state.open.delete(value)
  }
}

const objectCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: object,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const proto: object | null = Object.getPrototypeOf(value)
  const known = side.kind(guide, value, proto, earlier, copy, state)
  if (known !== NOT_MINE) return known
  if (Array.isArray(value)) {
    return proto === Array.prototype
      ? arrayCopy(side, guide, value, earlier, copy, state)
      : new Stop<S>([], 'an array of a class of its own')
  }
  if (proto === Object.prototype || proto === null) {
    return recordCopy(side, guide, value, proto, earlier, copy, state)
  }
  // A declared field an object of another prototype holds only by inheritance is refused at the field.
  const unowned = side.inherited(guide, value)
  if (unowned !== undefined) return new Stop<S>([unowned], undefined)
  return builtinCopy(side, guide, value, proto, copy, state)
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

/** A data property's value, or the `Stop` of an accessor or a property no decoded value holds (not enumerable). */
const dataOf = <S>(value: object, key: PropertyKey): { readonly value: unknown } | Stop<S> => {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true
    ? new Stop<S>([], undefined)
    : { value: descriptor.value }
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
  let same = ours.has(value)
  for (const key of Reflect.ownKeys(value)) {
    const { guide: below, segment } = fieldOf(key)
    const read = dataOf<S>(value, key)
    if (read instanceof Stop) return read.under(segment)
    const part = copy(below, read.value, priorAt(earlier, key))
    if (part instanceof Stop) return part.under(segment)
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

/** `key` as a position of an array, where it is one. */
export const positionOf = (key: PropertyKey): number | undefined => {
  if (typeof key !== 'string') return undefined
  const at = Number(key)
  return Number.isInteger(at) && at >= 0 && String(at) === key ? at : undefined
}

const arrayCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: ReadonlyArray<unknown>,
  earlier: object | undefined,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value
  if (typeof length !== 'number') return new Stop<S>([], 'an array whose length cannot be read')
  for (const key of Reflect.ownKeys(value)) {
    const at = positionOf(key)
    // A list is its elements: any other own property is one no decoded list holds.
    if (key !== 'length' && (at === undefined || at >= length))
      return new Stop<S>([side.keySegment(key)], undefined)
  }
  const out: Array<unknown> = []
  let deep = true
  let same = ours.has(value)
  for (let at = 0; at < length; at++) {
    const segment = side.indexSegment(at)
    const read = dataOf<S>(value, String(at))
    if (read instanceof Stop) return read.under(segment)
    const part = copy(side.index(guide, at, length), read.value, priorAt(earlier, String(at)))
    if (part instanceof Stop) return part.under(segment)
    append(out, part)
    deep &&= settled(part)
    same &&= part === read.value
  }
  return same ? value : keep(out, deep, state)
}

/** The first own property of a value that holds none, as a refusal; undefined where it holds none but those `allowed`. */
const ownProperty = <S>(
  side: Guide<unknown, S>,
  value: object,
  allowed: (key: PropertyKey) => boolean = () => false,
): Stop<S> | undefined => {
  const key = Reflect.ownKeys(value).find(each => !allowed(each))
  return key === undefined ? undefined : new Stop<S>([side.keySegment(key)], undefined)
}

// The built-ins a copy rebuilds, each captured at load: a host lacking `URL` or `URLSearchParams` loses only their copiers.
const SetOf = Set
const setProto: object = Set.prototype
const setValues = Set.prototype.values
const setNext: Function = Object.getPrototypeOf(new Set().values()).next
const setAdd = Set.prototype.add
const MapOf = Map
const mapProto: object = Map.prototype
const mapEntries = Map.prototype.entries
const mapNext: Function = Object.getPrototypeOf(new Map().entries()).next
const mapPut = Map.prototype.set
const DateOf = Date
const dateProto: object = Date.prototype
const dateTime = Date.prototype.getTime
const RegExpOf = RegExp
const regexpProto: object = RegExp.prototype
const regexpSource = getter(RegExp.prototype, 'source')
const regexpFlags = getter(RegExp.prototype, 'flags')
// `%TypedArray%.prototype`, whose `length` and name read a typed array's internal slots and throw on any other value.
const typedProto: object = Object.getPrototypeOf(Uint8Array.prototype)
const typedLength = getter(typedProto, 'length')
const typedName = getter(typedProto, Symbol.toStringTag)
/** A typed array kind: its name, and its own constructor, which rebuilds one from another of its kind by its internal slots. */
interface TypedKind {
  readonly name: string
  readonly Typed: new (from: object) => object
}
const typedArrays = facts<object, TypedKind>()
for (const name of [
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float16Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
]) {
  const Typed: unknown = Reflect.get(globalThis, name)
  if (typeof Typed === 'function' && isObject(Typed.prototype)) {
    // cast: a typed array constructor of the platform, read once at load
    typedArrays.set(Typed.prototype, { name, Typed: Typed as TypedKind['Typed'] })
  }
}
const UrlOf = typeof URL === 'function' ? URL : undefined
const urlProto: object | undefined = UrlOf?.prototype
// A host's `URL` may be a library's (jsdom's) with no accessor `href` on its prototype: it has no copier.
const urlHref = urlProto === undefined ? undefined : getter(urlProto, 'href')
const ParamsOf = typeof URLSearchParams === 'function' ? URLSearchParams : undefined
const paramsProto: object | undefined = ParamsOf?.prototype
const paramsText: Function | undefined = ParamsOf?.prototype.toString

/**
 * A built-in a state may hold, of exactly its platform prototype, rebuilt
 * from what was read of it once by the platform's own functions (captured
 * at load), which read its internal slots; refused otherwise. One a copy
 * made, with nothing of its own beside what its kind holds, is read again
 * and given back as it is where every part reads the same: never trusted,
 * since its own methods (and its prototype) can change it.
 */
const builtinCopy = <G, S>(
  side: Guide<G, S>,
  guide: G,
  value: object,
  proto: object | null,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const plain = side as Guide<unknown, S>
  if (proto === setProto) {
    const own = ownProperty(plain, value)
    if (own !== undefined) return own
    const out = new SetOf<unknown>()
    const element = side.element(guide)
    let same = ours.has(value)
    const items = drained(apply(setValues, value, []), setNext)
    for (let at = 0; at < items.length; at++) {
      const part = copy(element, items[at], undefined)
      if (part instanceof Stop) return part.under(side.indexSegment(at))
      apply(setAdd, out, [part])
      same &&= part === items[at]
    }
    return fresh(same ? value : out, state)
  }
  if (proto === mapProto) {
    const own = ownProperty(plain, value)
    if (own !== undefined) return own
    const out = new MapOf<unknown, unknown>()
    const [keyGuide, valueGuide] = side.entry(guide)
    let same = ours.has(value)
    for (const entry of drained(apply(mapEntries, value, []), mapNext)) {
      const key = priorAt(entry, 0)
      const item = priorAt(entry, 1)
      const keyCopy = copy(keyGuide, key, undefined)
      if (keyCopy instanceof Stop) return keyCopy.under(side.keySegment(key))
      const itemCopy = copy(valueGuide, item, undefined)
      if (itemCopy instanceof Stop) return itemCopy.under(side.keySegment(key))
      apply(mapPut, out, [keyCopy, itemCopy])
      same &&= keyCopy === key && itemCopy === item
    }
    return fresh(same ? value : out, state)
  }
  if (proto === dateProto) {
    const time = Number(readWith(dateTime, value))
    return ownProperty(plain, value) ?? fresh(ours.has(value) ? value : new DateOf(time), state)
  }
  if (proto === regexpProto) {
    const rebuilt = new RegExpOf(textOf(regexpSource, value), textOf(regexpFlags, value))
    // A copy's `lastIndex` is where a match left it: given back as it is only where it is none.
    const kept = ours.has(value) && priorAt(value, 'lastIndex') === 0
    return (
      ownProperty(plain, value, key => key === 'lastIndex') ?? fresh(kept ? value : rebuilt, state)
    )
  }
  const typed = proto === null ? undefined : typedArrays.get(proto)
  if (typed !== undefined) {
    const length = Number(readWith(typedLength, value))
    // A typed array of another kind under this kind's prototype would be converted, not copied.
    if (textOf(typedName, value) !== typed.name) return new Stop<S>([], kindOf(proto))
    const own = ownProperty(plain, value, key => {
      const at = positionOf(key)
      return at !== undefined && at < length
    })
    return own ?? fresh(ours.has(value) ? value : new typed.Typed(value), state)
  }
  if (proto !== null && proto === urlProto) {
    // Named: a URL is a value a state may declare, which this host gives no way to read.
    if (urlHref === undefined || UrlOf === undefined)
      return new Stop<S>([], "a URL, whose href this host's URL class gives no accessor to read")
    const href = textOf(urlHref, value)
    return ownProperty(plain, value) ?? fresh(ours.has(value) ? value : new UrlOf(href), state)
  }
  if (proto !== null && proto === paramsProto && ParamsOf !== undefined) {
    const text = textOf(paramsText, value)
    return ownProperty(plain, value) ?? fresh(ours.has(value) ? value : new ParamsOf(text), state)
  }
  return new Stop<S>([], kindOf(proto))
}

/** `out`, made this step and changeable through its own methods, so never `made`. */
const fresh = <A extends object>(out: A, state: Copying): A => {
  ours.add(out)
  state.fresh.add(out)
  return out
}

/** How a refusal names a value of a kind no copy rebuilds, read off its prototype's own data, so no getter runs. */
const kindOf = (proto: object | null): string => {
  for (let at = proto; at !== null; at = Object.getPrototypeOf(at)) {
    if (at === Error.prototype) return 'an Error'
    if (at === Promise.prototype) return 'a Promise'
  }
  const named = proto === null ? undefined : priorAt(proto, 'constructor')
  const name = typeof named === 'function' ? priorAt(named, 'name') : undefined
  return typeof name === 'string' && name !== ''
    ? `an instance of ${name}, which no copy rebuilds`
    : 'an object of a kind no copy rebuilds'
}
