/**
 * The index of a keyed table (`keyedTable.ts`): a hash array mapped trie from
 * each row's key to its order key. A write gives a new index sharing the rest,
 * so every older index stays as it was. A step's writes and checks run it, so
 * it calls built-ins only as `platform.ts` captured them.
 */
import {
  add,
  append,
  asText,
  codeAt,
  filled,
  freeze,
  hasOwn,
  imul,
  listOf,
  scratch,
  table,
} from './platform.js'

/** Entries whose keys share one full hash: one entry, or more where two hashes collide. */
interface Bucket {
  readonly hash: number
  readonly keys: ReadonlyArray<unknown>
  readonly ords: ReadonlyArray<number>
}

/** A node of 32 slots, of which `bitmap` says which are filled. */
interface Branch {
  readonly bitmap: number
  readonly kids: ReadonlyArray<Slot>
}

type Slot = Bucket | Branch

/** A table's index from key to order key; undefined holds no key. */
export type Index = Slot | undefined

// A bucket's own `hash`: a property a caller adds to `Object.prototype` never makes a branch one.
const isBucket = (slot: Slot): slot is Bucket => hasOwn(slot, 'hash')

/** A frozen copy of `items` a caller may read and keep. */
const shown = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> => freeze(listOf(items))

// A node this module makes is frozen, and keeps its arrays in private fields no caller reaches,
// where it reads them: so a table never changes, and a check that trusts a table it read before
// trusts its index too, without freezing the arrays, which V8 reads several times slower once
// frozen (on Node 24, a loop over 32 items about 7 times). A caller reads frozen copies. A node built by hand is read by its own
// properties; a table holding one is never vouched for (`keyedTable.ts`). The classes, made in
// a call marked pure so a page that keeps no index keeps none of them, are frozen with their
// prototypes, and build a node only for this module: no caller builds one through
// `node.constructor` around arrays it keeps.
const nodes = /* @__PURE__ */ (() => {
  let keysIn!: (bucket: Bucket) => ReadonlyArray<unknown>
  let ordsIn!: (bucket: Bucket) => ReadonlyArray<number>
  let kidsIn!: (branch: Branch) => ReadonlyArray<Slot>
  const here: unique symbol = Symbol('made here')
  const mustBeHere = (token: symbol): void => {
    if (token !== here)
      throw new TypeError("[metakit] a keyed table's index node is made only by its module")
  }

  class MadeBucket implements Bucket {
    readonly #keys: ReadonlyArray<unknown>
    readonly #ords: ReadonlyArray<number>
    readonly hash: number
    constructor(
      token: symbol,
      hash: number,
      keys: ReadonlyArray<unknown>,
      ords: ReadonlyArray<number>,
    ) {
      mustBeHere(token)
      this.hash = hash
      this.#keys = keys
      this.#ords = ords
      freeze(this)
    }
    get keys(): ReadonlyArray<unknown> {
      return shown(this.#keys)
    }
    get ords(): ReadonlyArray<number> {
      return shown(this.#ords)
    }
    static {
      keysIn = bucket => (#keys in bucket ? bucket.#keys : bucket.keys)
      ordsIn = bucket => (#ords in bucket ? bucket.#ords : bucket.ords)
    }
  }

  class MadeBranch implements Branch {
    readonly #kids: ReadonlyArray<Slot>
    readonly bitmap: number
    constructor(token: symbol, bitmap: number, kids: ReadonlyArray<Slot>) {
      mustBeHere(token)
      this.bitmap = bitmap
      this.#kids = kids
      freeze(this)
    }
    get kids(): ReadonlyArray<Slot> {
      return shown(this.#kids)
    }
    static {
      kidsIn = branch => (#kids in branch ? branch.#kids : branch.kids)
    }
  }

  freeze(MadeBucket)
  freeze(MadeBucket.prototype)
  freeze(MadeBranch)
  freeze(MadeBranch.prototype)
  return {
    keysIn,
    ordsIn,
    kidsIn,
    bucket: (hash: number, keys: ReadonlyArray<unknown>, ords: ReadonlyArray<number>): Bucket =>
      new MadeBucket(here, hash, keys, ords),
    branch: (bitmap: number, kids: ReadonlyArray<Slot>): Branch =>
      new MadeBranch(here, bitmap, kids),
  }
})()

const keysIn = (bucket: Bucket): ReadonlyArray<unknown> => nodes.keysIn(bucket)
const ordsIn = (bucket: Bucket): ReadonlyArray<number> => nodes.ordsIn(bucket)
const kidsIn = (branch: Branch): ReadonlyArray<Slot> => nodes.kidsIn(branch)
const bucket = (hash: number, keys: ReadonlyArray<unknown>, ords: ReadonlyArray<number>): Bucket =>
  nodes.bucket(hash, keys, ords)
const branch = (bitmap: number, kids: ReadonlyArray<Slot>): Branch => nodes.branch(bitmap, kids)

/** FNV-1a over the key's text; keys of other types that print alike collide and are told apart by `===`. */
export const hashOf = (key: unknown): number => {
  const text = typeof key === 'string' ? key : asText(key)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = imul(hash ^ codeAt(text, i), 0x01000193)
  return hash >>> 0
}

const bitOf = (hash: number, shift: number): number => 1 << ((hash >>> shift) & 31)

const slotIn = (bitmap: number, bit: number): number => {
  let below = bitmap & (bit - 1)
  below -= (below >>> 1) & 0x55555555
  below = (below & 0x33333333) + ((below >>> 2) & 0x33333333)
  return (imul((below + (below >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) | 0
}

/** The place of `key` in `keys` (by `===`), or -1. */
const placeOf = (keys: ReadonlyArray<unknown>, key: unknown): number => {
  for (let at = 0; at < keys.length; at++) if (keys[at] === key) return at
  return -1
}

/** The order key `bucket` holds `key` at, or undefined. */
const ordIn = (bucket: Bucket | undefined, key: unknown): number | undefined => {
  if (bucket === undefined) return undefined
  const at = placeOf(keysIn(bucket), key)
  return at === -1 ? undefined : ordsIn(bucket)[at]
}

export const lookup = (index: Index, key: unknown): number | undefined => {
  const hash = hashOf(key)
  let slot = index
  for (let shift = 0; slot !== undefined; shift += 5) {
    if (isBucket(slot)) return slot.hash === hash ? ordIn(slot, key) : undefined
    const bit = bitOf(hash, shift)
    slot = slot.bitmap & bit ? kidsIn(slot)[slotIn(slot.bitmap, bit)] : undefined
  }
  return undefined
}

/** One item in a new list of its own. */
const single = <A>(item: A): Array<A> => [item]

export const assoc = (
  slot: Index,
  hash: number,
  key: unknown,
  ord: number,
  shift: number,
): Slot => {
  if (slot === undefined) return bucket(hash, single(key), single(ord))
  if (isBucket(slot)) {
    if (slot.hash === hash) {
      const keys = keysIn(slot)
      const at = placeOf(keys, key)
      if (at === -1)
        return bucket(
          hash,
          spliced(keys, keys.length, 0, single(key)),
          spliced(ordsIn(slot), keys.length, 0, single(ord)),
        )
      const ords = copied(ordsIn(slot))
      ords[at] = ord
      return bucket(hash, keys, ords)
    }
    // Two hashes differ in some five of their bits, at a depth of seven at most.
    return assoc(branch(bitOf(slot.hash, shift), single<Slot>(slot)), hash, key, ord, shift)
  }
  const bit = bitOf(hash, shift)
  const at = slotIn(slot.bitmap, bit)
  const was = kidsIn(slot)
  const kids =
    slot.bitmap & bit
      ? spliced(was, at, 1, single(assoc(was[at], hash, key, ord, shift + 5)))
      : spliced(was, at, 0, single<Slot>(bucket(hash, single(key), single(ord))))
  return branch(slot.bitmap | bit, kids)
}

export const dissoc = (slot: Index, hash: number, key: unknown, shift: number): Index => {
  if (slot === undefined) return undefined
  if (isBucket(slot)) {
    const keys = keysIn(slot)
    const at = slot.hash === hash ? placeOf(keys, key) : -1
    if (at === -1) return slot
    if (keys.length === 1) return undefined
    return bucket(hash, spliced(keys, at, 1), spliced(ordsIn(slot), at, 1))
  }
  const bit = bitOf(hash, shift)
  if (!(slot.bitmap & bit)) return slot
  const at = slotIn(slot.bitmap, bit)
  const was = kidsIn(slot)
  const kid = dissoc(was[at], hash, key, shift + 5)
  if (kid === was[at]) return slot
  const kids = kid === undefined ? spliced(was, at, 1) : spliced(was, at, 1, single(kid))
  if (kids.length === 0) return undefined
  // A bucket left alone is found by its full hash wherever it sits.
  if (kids.length === 1 && isBucket(kids[0]!)) return kids[0]
  return branch(kid === undefined ? slot.bitmap ^ bit : slot.bitmap, kids)
}

/** A key whose order key differs between two indexes: in the later one, then the earlier (undefined where it holds none). */
export interface Change {
  readonly key: unknown
  readonly now: number | undefined
  readonly then: number | undefined
}

/** Every key of `slot` with its order key, appended to `keys` and `ords` alike. */
const entriesOf = (slot: Index, keys: Array<unknown>, ords: Array<number>): void => {
  if (slot === undefined) return
  if (isBucket(slot)) {
    const held = keysIn(slot)
    const at = ordsIn(slot)
    for (let each = 0; each < held.length; each++) {
      add(keys, held[each])
      add(ords, at[each]!)
    }
    return
  }
  const kids = kidsIn(slot)
  for (let each = 0; each < kids.length; each++) entriesOf(kids[each], keys, ords)
}

/**
 * The keys whose order keys differ between `now` and `then`, appended to
 * `out`. A node both share is skipped, so after one write this reads the
 * write's path, not the index; where the two differ in shape, the entries
 * under the differing node are compared.
 */
export const changes = (now: Index, then: Index, out: Array<Change>): void => {
  if (now === then) return
  if (now !== undefined && then !== undefined && !isBucket(now) && !isBucket(then)) {
    const kids = kidsIn(now)
    const were = kidsIn(then)
    // Slots alike: the kids pair up by position.
    if (now.bitmap === then.bitmap) {
      for (let at = 0; at < kids.length; at++) {
        if (kids[at] !== were[at]) changes(kids[at], were[at], out)
      }
      return
    }
    for (let bits = now.bitmap | then.bitmap; bits !== 0; bits &= bits - 1) {
      const bit = bits & -bits
      changes(
        now.bitmap & bit ? kids[slotIn(now.bitmap, bit)] : undefined,
        then.bitmap & bit ? were[slotIn(then.bitmap, bit)] : undefined,
        out,
      )
    }
    return
  }
  // A bucket, or none, on both sides: its few entries, compared in place.
  if ((now === undefined || isBucket(now)) && (then === undefined || isBucket(then))) {
    if (now !== undefined) {
      const keys = keysIn(now)
      const ords = ordsIn(now)
      for (let at = 0; at < keys.length; at++) {
        const was = ordIn(then, keys[at])
        if (was !== ords[at]) add(out, { key: keys[at], now: ords[at], then: was })
      }
    }
    if (then !== undefined) {
      const keys = keysIn(then)
      const ords = ordsIn(then)
      for (let at = 0; at < keys.length; at++) {
        if (ordIn(now, keys[at]) === undefined)
          add(out, { key: keys[at], now: undefined, then: ords[at] })
      }
    }
    return
  }
  const beforeKeys = scratch<unknown>()
  const beforeOrds = scratch<number>()
  const afterKeys = scratch<unknown>()
  const afterOrds = scratch<number>()
  entriesOf(then, beforeKeys, beforeOrds)
  entriesOf(now, afterKeys, afterOrds)
  const before = table<unknown, number>()
  const after = table<unknown, number>()
  for (let at = 0; at < beforeKeys.length; at++) before.set(beforeKeys[at], beforeOrds[at]!)
  for (let at = 0; at < afterKeys.length; at++) after.set(afterKeys[at], afterOrds[at]!)
  for (let at = 0; at < afterKeys.length; at++) {
    const key = afterKeys[at]
    const was = before.get(key)
    if (was !== afterOrds[at]) add(out, { key, now: afterOrds[at], then: was })
  }
  for (let at = 0; at < beforeKeys.length; at++) {
    const key = beforeKeys[at]
    if (after.get(key) === undefined) add(out, { key, now: undefined, then: beforeOrds[at] })
  }
}

/** One key of `indexed`'s input: its hash, itself, and its order key. */
interface Entry {
  readonly hash: number
  readonly key: unknown
  readonly ord: number
}

/** The index of distinct `keys`, the i-th at order key i, built in one pass over each depth. */
export const indexed = (keys: ReadonlyArray<unknown>): Index => {
  const build = (entries: ReadonlyArray<Entry>, shift: number): Slot => {
    const hash = entries[0]!.hash
    let alike = true
    for (let at = 1; at < entries.length && alike; at++) alike = entries[at]!.hash === hash
    if (alike) {
      const held = scratch<unknown>()
      const ords = scratch<number>()
      for (let at = 0; at < entries.length; at++) {
        add(held, entries[at]!.key)
        add(ords, entries[at]!.ord)
      }
      return bucket(hash, held, ords)
    }
    // Grouped by the five bits at `shift`, in the order of those bits.
    const groups = filled(32, () => scratch<Entry>())
    for (let at = 0; at < entries.length; at++) {
      const entry = entries[at]!
      add(groups[(entry.hash >>> shift) & 31]!, entry)
    }
    let bitmap = 0
    const kids = scratch<Slot>()
    for (let part = 0; part < 32; part++) {
      if (groups[part]!.length === 0) continue
      bitmap |= 1 << part
      add(kids, build(groups[part]!, shift + 5))
    }
    return branch(bitmap, kids)
  }
  if (keys.length === 0) return undefined
  const entries = scratch<Entry>()
  for (let at = 0; at < keys.length; at++)
    add(entries, { hash: hashOf(keys[at]), key: keys[at], ord: at })
  return build(entries, 0)
}

/**
 * A copy of `items` (a node's few), kept by a node of this module and read
 * by index only: built by `listOf`, which defines each element, so no setter
 * a caller adds runs as it is filled, and no slow path of V8's for a frozen
 * array runs as it is read.
 */
export const copied = <A>(items: ReadonlyArray<A>): Array<A> => listOf(items)

const NONE: ReadonlyArray<never> = /* @__PURE__ */ freeze([])

/**
 * A copy of `items` with `remove` items at `at` taken out and those of `put`
 * in, as `copied` keeps one: copied whole, then moved within it, each move a
 * write to an element it holds; a place past its end is defined (`append`).
 */
export const spliced = <A>(
  items: ReadonlyArray<A>,
  at: number,
  remove: number,
  put: ReadonlyArray<A> = NONE,
): Array<A> => {
  const out = listOf(items)
  const length = items.length
  const shift = put.length - remove
  for (let each = 0; each < shift; each++) append(out, undefined)
  if (shift > 0)
    for (let each = length - 1; each >= at + remove; each--) out[each + shift] = out[each]!
  if (shift < 0) {
    for (let each = at + remove; each < length; each++) out[each + shift] = out[each]!
    out.length = length + shift
  }
  for (let each = 0; each < put.length; each++) out[at + each] = put[each]!
  return out
}
