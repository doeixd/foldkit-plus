/**
 * Persistent 32-way HAMT (`PersistentMap`), pure array-slot copy helpers (no
 * `Array.splice`), and canonical key comparators (Unicode code point for
 * strings, -0 equal to 0, null first).
 */
import { filled } from './platform.js'
import { wellFormed } from './portable.js'

/** Read both parts of each caller's entry before the next index can change either. */
export const takeEntries = <Row>(
  entries: ReadonlyArray<readonly [unknown, Row]>,
): ReadonlyArray<readonly [unknown, Row]> =>
  filled(entries.length, at => {
    const entry = entries[at]!
    return [entry[0], entry[1]] as const
  })

export const insertSlot = <A>(items: ReadonlyArray<A>, at: number, value: A): ReadonlyArray<A> => {
  const len = items.length
  const out = new Array<A>(len + 1)
  for (let i = 0; i < at; i++) out[i] = items[i]!
  out[at] = value
  for (let i = at; i < len; i++) out[i + 1] = items[i]!
  return out
}

export const replaceSlot = <A>(items: ReadonlyArray<A>, at: number, value: A): ReadonlyArray<A> => {
  const len = items.length
  const out = new Array<A>(len)
  for (let i = 0; i < len; i++) out[i] = i === at ? value : items[i]!
  return out
}

export const replaceWithTwo = <A>(
  items: ReadonlyArray<A>,
  at: number,
  first: A,
  second: A,
): ReadonlyArray<A> => {
  const len = items.length
  const out = new Array<A>(len + 1)
  for (let i = 0; i < at; i++) out[i] = items[i]!
  out[at] = first
  out[at + 1] = second
  for (let i = at + 1; i < len; i++) out[i + 1] = items[i]!
  return out
}

export const replaceTwoWithOne = <A>(
  items: ReadonlyArray<A>,
  at: number,
  merged: A,
): ReadonlyArray<A> => {
  const len = items.length
  const out = new Array<A>(len - 1)
  for (let i = 0; i < at; i++) out[i] = items[i]!
  out[at] = merged
  for (let i = at + 2; i < len; i++) out[i - 1] = items[i]!
  return out
}

export const removeSlot = <A>(items: ReadonlyArray<A>, at: number): ReadonlyArray<A> => {
  const len = items.length
  const out = new Array<A>(len - 1)
  for (let i = 0; i < at; i++) out[i] = items[i]!
  for (let i = at + 1; i < len; i++) out[i - 1] = items[i]!
  return out
}

export const concatTwo = <A>(left: ReadonlyArray<A>, right: ReadonlyArray<A>): ReadonlyArray<A> => {
  const ll = left.length
  const rl = right.length
  const out = new Array<A>(ll + rl)
  for (let i = 0; i < ll; i++) out[i] = left[i]!
  for (let i = 0; i < rl; i++) out[ll + i] = right[i]!
  return out
}

/** Code-point comparison over strings (never locale collation or UTF-16 code units). */
export const compareCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = a.codePointAt(i)
    const y = b.codePointAt(j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

const keyRank = (value: unknown): number => {
  if (value === null || value === undefined) return 0
  const t = typeof value
  if (t === 'boolean') return 1
  if (t === 'number') return 2
  if (t === 'string') return 3
  return 4
}

/**
 * Total canonical ordering for scalar keys: null first, booleans (false < true),
 * numbers (-0 equal to 0, NaN last), strings by Unicode code point on well-formed text.
 */
export const compareCanonicalKey = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  const ra = keyRank(a)
  const rb = keyRank(b)
  if (ra !== rb) return ra - rb
  if (ra === 0) return 0
  if (ra === 1) return a ? 1 : -1
  if (ra === 2) {
    const na = a as number
    const nb = b as number
    if (Number.isNaN(na)) return Number.isNaN(nb) ? 0 : 1
    if (Number.isNaN(nb)) return -1
    return na < nb ? -1 : na > nb ? 1 : 0
  }
  if (ra === 3) return compareCodePoint(wellFormed(a as string), wellFormed(b as string))
  return compareCodePoint(String(a), String(b))
}

export const normalizeMapKey = (key: unknown): unknown => (Object.is(key, -0) ? 0 : key)

const hashKey = (key: unknown): number => {
  let tag: string
  if (key === null) tag = '0:'
  else if (key === undefined) tag = 'u:'
  else if (typeof key === 'string') tag = `s:${key}`
  else if (typeof key === 'number') tag = `n:${key === 0 ? 0 : key}`
  else if (typeof key === 'boolean') tag = key ? 'b:1' : 'b:0'
  else tag = `o:${String(key)}`
  let hash = 0x811c9dc5
  for (let i = 0; i < tag.length; i++) hash = Math.imul(hash ^ tag.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

const bitOf = (hash: number, shift: number): number => 1 << ((hash >>> shift) & 31)

const popcountBelow = (bitmap: number, bit: number): number => {
  let below = bitmap & (bit - 1)
  below -= (below >>> 1) & 0x55555555
  below = (below & 0x33333333) + ((below >>> 2) & 0x33333333)
  return (Math.imul((below + (below >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) | 0
}

interface MapBucket<K, V> {
  readonly hash: number
  readonly keys: ReadonlyArray<K>
  readonly values: ReadonlyArray<V>
}

interface MapBranch<K, V> {
  readonly bitmap: number
  readonly kids: ReadonlyArray<MapSlot<K, V>>
}

type MapSlot<K, V> = MapBucket<K, V> | MapBranch<K, V>

const isMapBucket = <K, V>(slot: MapSlot<K, V>): slot is MapBucket<K, V> => 'hash' in slot

const mapLookup = <K, V>(
  root: MapSlot<K, V> | undefined,
  key: K,
): readonly [boolean, V | undefined] => {
  const normalized = normalizeMapKey(key) as K
  const hash = hashKey(normalized)
  let slot = root
  for (let shift = 0; slot !== undefined; shift += 5) {
    if (isMapBucket(slot)) {
      if (slot.hash !== hash) return [false, undefined]
      for (let i = 0; i < slot.keys.length; i++) {
        if (slot.keys[i] === normalized) return [true, slot.values[i]]
      }
      return [false, undefined]
    }
    const bit = bitOf(hash, shift)
    slot = slot.bitmap & bit ? slot.kids[popcountBelow(slot.bitmap, bit)] : undefined
  }
  return [false, undefined]
}

const mapAssoc = <K, V>(
  slot: MapSlot<K, V> | undefined,
  hash: number,
  key: K,
  value: V,
  shift: number,
): readonly [MapSlot<K, V>, boolean] => {
  if (slot === undefined) return [{ hash, keys: [key], values: [value] }, true]
  if (isMapBucket(slot)) {
    if (slot.hash === hash) {
      for (let i = 0; i < slot.keys.length; i++) {
        if (slot.keys[i] === key) {
          if (Object.is(slot.values[i], value)) return [slot, false]
          return [{ hash, keys: slot.keys, values: replaceSlot(slot.values, i, value) }, false]
        }
      }
      return [
        {
          hash,
          keys: insertSlot(slot.keys, slot.keys.length, key),
          values: insertSlot(slot.values, slot.values.length, value),
        },
        true,
      ]
    }
    const branch: MapBranch<K, V> = { bitmap: bitOf(slot.hash, shift), kids: [slot] }
    return mapAssoc(branch, hash, key, value, shift)
  }
  const bit = bitOf(hash, shift)
  const at = popcountBelow(slot.bitmap, bit)
  if (slot.bitmap & bit) {
    const existing = slot.kids[at]!
    const [next, added] = mapAssoc(existing, hash, key, value, shift + 5)
    if (next === existing) return [slot, false]
    return [{ bitmap: slot.bitmap, kids: replaceSlot(slot.kids, at, next) }, added]
  }
  const leaf: MapBucket<K, V> = { hash, keys: [key], values: [value] }
  return [{ bitmap: slot.bitmap | bit, kids: insertSlot(slot.kids, at, leaf) }, true]
}

const mapDissoc = <K, V>(
  slot: MapSlot<K, V> | undefined,
  hash: number,
  key: K,
  shift: number,
): readonly [MapSlot<K, V> | undefined, boolean] => {
  if (slot === undefined) return [undefined, false]
  if (isMapBucket(slot)) {
    if (slot.hash !== hash) return [slot, false]
    let at = -1
    for (let i = 0; i < slot.keys.length; i++) {
      if (slot.keys[i] === key) {
        at = i
        break
      }
    }
    if (at === -1) return [slot, false]
    if (slot.keys.length === 1) return [undefined, true]
    return [{ hash, keys: removeSlot(slot.keys, at), values: removeSlot(slot.values, at) }, true]
  }
  const bit = bitOf(hash, shift)
  if (!(slot.bitmap & bit)) return [slot, false]
  const at = popcountBelow(slot.bitmap, bit)
  const existing = slot.kids[at]!
  const [kid, removed] = mapDissoc(existing, hash, key, shift + 5)
  if (!removed) return [slot, false]
  if (kid === undefined) {
    const kids = removeSlot(slot.kids, at)
    if (kids.length === 0) return [undefined, true]
    if (kids.length === 1 && isMapBucket(kids[0]!)) return [kids[0]!, true]
    return [{ bitmap: slot.bitmap ^ bit, kids }, true]
  }
  return [{ bitmap: slot.bitmap, kids: replaceSlot(slot.kids, at, kid) }, true]
}

const walkMap = <K, V>(
  slot: MapSlot<K, V> | undefined,
  visit: (key: K, value: V) => void,
): void => {
  if (slot === undefined) return
  if (isMapBucket(slot)) {
    for (let i = 0; i < slot.keys.length; i++) visit(slot.keys[i]!, slot.values[i]!)
    return
  }
  for (const kid of slot.kids) walkMap(kid, visit)
}

/** Persistent 32-way HAMT mapping keys to values with O(1) rollback and zero mutation. */
export class PersistentMap<K, V> {
  readonly #root: MapSlot<K, V> | undefined
  readonly size: number

  constructor(root: MapSlot<K, V> | undefined, size: number) {
    this.#root = root
    this.size = size
  }

  has(key: K): boolean {
    return mapLookup(this.#root, key)[0]
  }

  get(key: K): V | undefined {
    return mapLookup(this.#root, key)[1]
  }

  set(key: K, value: V): PersistentMap<K, V> {
    const normalized = normalizeMapKey(key) as K
    const [next, added] = mapAssoc(this.#root, hashKey(normalized), normalized, value, 0)
    if (next === this.#root) return this
    return new PersistentMap(next, added ? this.size + 1 : this.size)
  }

  remove(key: K): PersistentMap<K, V> {
    const normalized = normalizeMapKey(key) as K
    const [next, removed] = mapDissoc(this.#root, hashKey(normalized), normalized, 0)
    if (!removed) return this
    return new PersistentMap(next, this.size - 1)
  }

  forEach(visit: (value: V, key: K) => void): void {
    walkMap(this.#root, (k, v) => visit(v, k))
  }

  entries(): ReadonlyArray<readonly [K, V]> {
    const out: Array<readonly [K, V]> = []
    walkMap(this.#root, (k, v) => out.push([k, v] as const))
    return out
  }

  keys(): ReadonlyArray<K> {
    const out: Array<K> = []
    walkMap(this.#root, k => out.push(k))
    return out
  }

  values(): ReadonlyArray<V> {
    const out: Array<V> = []
    walkMap(this.#root, (_k, v) => out.push(v))
    return out
  }
}

const EMPTY_MAP: PersistentMap<never, never> = /* @__PURE__ */ new PersistentMap(undefined, 0)

/** An empty persistent HAMT. */
export const emptyMap = <K, V>(): PersistentMap<K, V> => EMPTY_MAP as unknown as PersistentMap<K, V>

/** Build a persistent HAMT from an iterable of `[key, value]` entries. */
export function mapFromEntries<K, V>(entries: Iterable<readonly [K, V]>): PersistentMap<K, V>
export function mapFromEntries<Entry extends readonly [unknown, unknown]>(
  entries: Iterable<Entry>,
): PersistentMap<Entry[0], Entry[1]>
export function mapFromEntries<K, V>(entries: Iterable<readonly [K, V]>): PersistentMap<K, V> {
  let map = emptyMap<K, V>()
  for (const [k, v] of entries) map = map.set(k, v)
  return map
}
