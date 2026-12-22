/**
 * The built-ins a copy rebuilds (`stateCopy.ts`): a `Set`, `Map`, `Date`,
 * `RegExp`, typed array, `URL` or search parameters, rebuilt from what the
 * platform's own functions read of its internal slots, each captured at load.
 */
import {
  add,
  apply,
  descriptorOf,
  errorProto,
  facts,
  find,
  getter,
  mapItems,
  mapProto,
  ownKeys,
  promiseProto,
  protoOf,
  readWith,
  scratch,
  setItems,
  setProto,
  textOf,
} from './platform.js'
import type { Copy, Copying, Guide } from './copyWalk.js'
import { isObject, ours, positionOf, priorAt } from './stateCopyMarks.js'
import { isStop, Stop } from './stateCopyStop.js'

/** The first own property of a value that holds none, as a refusal; undefined where it holds none but those `allowed`. */
const ownProperty = <S>(
  side: Guide<unknown, S>,
  value: object,
  allowed: (key: PropertyKey) => boolean = () => false,
): Stop<S> | undefined => {
  const key = find(ownKeys(value), each => !allowed(each))
  return key === undefined ? undefined : new Stop<S>([side.keySegment(key)], undefined)
}

// The built-ins a copy rebuilds, each captured at load: a host lacking `URL` or `URLSearchParams` loses only their copiers.
const SetOf = Set
const setAdd = /* @__PURE__ */ (() => Set.prototype.add)() // at load
const MapOf = Map
const mapPut = /* @__PURE__ */ (() => Map.prototype.set)() // at load
const DateOf = Date
const dateProto: object = /* @__PURE__ */ (() => Date.prototype)() // at load
const dateTime = /* @__PURE__ */ (() => Date.prototype.getTime)() // at load
const RegExpOf = RegExp
const regexpProto: object = /* @__PURE__ */ (() => RegExp.prototype)() // at load
const regexpSource = /* @__PURE__ */ (() => getter(RegExp.prototype, 'source'))() // at load
const regexpFlags = /* @__PURE__ */ (() => getter(RegExp.prototype, 'flags'))() // at load
// `%TypedArray%.prototype`, whose `length` and name read a typed array's internal slots and throw on any other value.
const typedProto: object = protoOf(Uint8Array.prototype)
const typedLength = getter(typedProto, 'length')
const typedName = getter(typedProto, Symbol.toStringTag)
/** A typed array kind: its name, and its own constructor, which rebuilds one from another of its kind by its internal slots. */
interface TypedKind {
  readonly name: string
  readonly Typed: new (from: object) => object
}
const typedArrays = facts<object, TypedKind>()
const typedNames = [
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
]
for (let at = 0; at < typedNames.length; at++) {
  const name = typedNames[at]!
  const Typed: unknown = descriptorOf(globalThis, name)?.value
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
 * A built-in of exactly its platform prototype, rebuilt from what the
 * platform's own functions read of its internal slots; refused otherwise.
 * One a copy made, holding nothing of its own beside its kind's, is read
 * again and given back as it is where every part reads the same: its own
 * methods can change it, so it is never trusted.
 */
export const builtinCopy = <G, S>(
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
    let same = stays(value, state)
    const items = setItems(value)
    for (let at = 0; at < items.length; at++) {
      const part = copy(element, items[at], undefined)
      if (isStop(part)) return part.under(side.indexSegment(at))
      apply(setAdd, out, [part])
      same &&= part === items[at]
    }
    return fresh(same ? value : out, state)
  }
  if (proto === mapProto) {
    const own = ownProperty(plain, value)
    if (own !== undefined) return own
    const out = new MapOf<unknown, unknown>()
    const guides = side.entry(guide)
    const keyGuide = guides[0]
    const valueGuide = guides[1]
    let same = stays(value, state)
    const entries = mapItems(value)
    for (let at = 0; at < entries.length; at++) {
      const key = entries[at]![0]
      const item = entries[at]![1]
      const keyCopy = copy(keyGuide, key, undefined)
      if (isStop(keyCopy)) return keyCopy.under(side.keySegment(key))
      const itemCopy = copy(valueGuide, item, undefined)
      if (isStop(itemCopy)) return itemCopy.under(side.keySegment(key))
      apply(mapPut, out, [keyCopy, itemCopy])
      same &&= keyCopy === key && itemCopy === item
    }
    return fresh(same ? value : out, state)
  }
  if (proto === dateProto) {
    const time = +(readWith(dateTime, value) as number)
    return ownProperty(plain, value) ?? fresh(stays(value, state) ? value : new DateOf(time), state)
  }
  if (proto === regexpProto) {
    const rebuilt = new RegExpOf(textOf(regexpSource, value), textOf(regexpFlags, value))
    // A copy's `lastIndex` is where a match left it: given back as it is only where it is none.
    const kept = stays(value, state) && priorAt(value, 'lastIndex') === 0
    return (
      ownProperty(plain, value, key => key === 'lastIndex') ?? fresh(kept ? value : rebuilt, state)
    )
  }
  const typed = proto === null ? undefined : typedArrays.get(proto)
  if (typed !== undefined) {
    const length = +(readWith(typedLength, value) as number)
    // A typed array of another kind under this kind's prototype would be converted, not copied.
    if (textOf(typedName, value) !== typed.name) return new Stop<S>([], kindOf(proto))
    const own = ownProperty(plain, value, key => {
      const at = positionOf(key)
      return at !== undefined && at < length
    })
    return own ?? fresh(stays(value, state) ? value : new typed.Typed(value), state)
  }
  if (proto !== null && proto === urlProto) {
    // Named: a URL is a value a state may declare, which this host gives no way to read.
    if (urlHref === undefined || UrlOf === undefined)
      return new Stop<S>([], "a URL, whose href this host's URL class gives no accessor to read")
    const href = textOf(urlHref, value)
    return ownProperty(plain, value) ?? fresh(stays(value, state) ? value : new UrlOf(href), state)
  }
  if (proto !== null && proto === paramsProto && ParamsOf !== undefined) {
    const text = textOf(paramsText, value)
    return (
      ownProperty(plain, value) ?? fresh(stays(value, state) ? value : new ParamsOf(text), state)
    )
  }
  return new Stop<S>([], kindOf(proto))
}

/** Whether `value` is given back as it is where every part reads the same: one a copy made, unless it is copied for code that may change it. */
const stays = (value: object, state: Copying): boolean => state.apart !== true && ours.has(value)

/** `out`, made this step and changeable through its own methods, so never `made`. */
const fresh = <A extends object>(out: A, state: Copying): A => {
  if (state.apart === true) return out
  ours.add(out)
  state.fresh.add(out)
  return out
}

/**
 * What `builtinCopy` reads of a built-in, in order: two of one prototype
 * hold the same value where these are pairwise the same. A `RegExp`'s
 * `lastIndex` is where a match left it, no part of the value. Undefined for
 * any other object.
 */
export const builtinParts = (
  value: object,
  proto: object | null,
): ReadonlyArray<unknown> | undefined => {
  if (proto === null) return undefined
  if (proto === setProto) return setItems(value)
  if (proto === mapProto) return flatten(mapItems(value))
  if (proto === dateProto) return [readWith(dateTime, value)]
  if (proto === regexpProto) return [textOf(regexpSource, value), textOf(regexpFlags, value)]
  if (typedArrays.get(proto) !== undefined) return typedItems(value)
  if (proto === urlProto) return [textOf(urlHref, value)]
  if (proto === paramsProto) return [textOf(paramsText, value)]
  return undefined
}

const flatten = (entries: ReadonlyArray<readonly [unknown, unknown]>): ReadonlyArray<unknown> => {
  const out = scratch<unknown>()
  for (let at = 0; at < entries.length; at++) {
    add(out, entries[at]![0])
    add(out, entries[at]![1])
  }
  return out
}

const typedItems = (value: object): ReadonlyArray<unknown> => {
  const out = scratch<unknown>()
  const length = +(readWith(typedLength, value) as number)
  for (let at = 0; at < length; at++) add(out, descriptorOf(value, at)?.value)
  return out
}

/** How a refusal names a value of a kind no copy rebuilds, read off its prototype's own data, so no getter runs. */
const kindOf = (proto: object | null): string => {
  for (let at = proto; at !== null; at = protoOf(at)) {
    if (at === errorProto) return 'an Error'
    if (at === promiseProto) return 'a Promise'
  }
  const named = proto === null ? undefined : priorAt(proto, 'constructor')
  const name = typeof named === 'function' ? priorAt(named, 'name') : undefined
  return typeof name === 'string' && name !== ''
    ? `an instance of ${name}, which no copy rebuilds`
    : 'an object of a kind no copy rebuilds'
}
