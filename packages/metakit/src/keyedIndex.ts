/**
 * The index of a keyed table (`keyedTable.ts`): a hash array mapped trie from
 * each row's key to its order key. A write gives a new index sharing the rest,
 * so every older index stays as it was.
 */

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

const isBucket = (slot: Slot): slot is Bucket => 'hash' in slot

// A node this module makes is frozen, and keeps its arrays in private fields no caller reaches,
// where it reads them: so a table never changes, and a check that trusts a table it read before
// trusts its index too, without freezing the arrays, which V8 reads several times slower once
// frozen (on Node 24, a loop over 32 items about 7 times). A caller reads frozen copies. A node built by hand is read by its own
// properties; a table holding one is never vouched for (`keyedTable.ts`). The classes are made in
// a call marked pure, so a page that keeps no index keeps none of them.
const nodes = /* @__PURE__ */ (() => {
  let keysIn!: (bucket: Bucket) => ReadonlyArray<unknown>
  let ordsIn!: (bucket: Bucket) => ReadonlyArray<number>
  let kidsIn!: (branch: Branch) => ReadonlyArray<Slot>

  class MadeBucket implements Bucket {
    readonly #keys: ReadonlyArray<unknown>
    readonly #ords: ReadonlyArray<number>
    constructor(
      readonly hash: number,
      keys: ReadonlyArray<unknown>,
      ords: ReadonlyArray<number>,
    ) {
      this.#keys = keys
      this.#ords = ords
      Object.freeze(this)
    }
    get keys(): ReadonlyArray<unknown> {
      return Object.freeze([...this.#keys])
    }
    get ords(): ReadonlyArray<number> {
      return Object.freeze([...this.#ords])
    }
    static {
      keysIn = bucket => (#keys in bucket ? bucket.#keys : bucket.keys)
      ordsIn = bucket => (#ords in bucket ? bucket.#ords : bucket.ords)
    }
  }

  class MadeBranch implements Branch {
    readonly #kids: ReadonlyArray<Slot>
    constructor(
      readonly bitmap: number,
      kids: ReadonlyArray<Slot>,
    ) {
      this.#kids = kids
      Object.freeze(this)
    }
    get kids(): ReadonlyArray<Slot> {
      return Object.freeze([...this.#kids])
    }
    static {
      kidsIn = branch => (#kids in branch ? branch.#kids : branch.kids)
    }
  }

  return {
    keysIn,
    ordsIn,
    kidsIn,
    bucket: (hash: number, keys: ReadonlyArray<unknown>, ords: ReadonlyArray<number>): Bucket =>
      new MadeBucket(hash, keys, ords),
    branch: (bitmap: number, kids: ReadonlyArray<Slot>): Branch => new MadeBranch(bitmap, kids),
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
  const text = typeof key === 'string' ? key : String(key)
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

const bitOf = (hash: number, shift: number): number => 1 << ((hash >>> shift) & 31)

const slotIn = (bitmap: number, bit: number): number => {
  let below = bitmap & (bit - 1)
  below -= (below >>> 1) & 0x55555555
  below = (below & 0x33333333) + ((below >>> 2) & 0x33333333)
  return (Math.imul((below + (below >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) | 0
}

/** The order key `bucket` holds `key` at, or undefined. */
const ordIn = (bucket: Bucket | undefined, key: unknown): number | undefined => {
  if (bucket === undefined) return undefined
  const at = keysIn(bucket).indexOf(key)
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

export const assoc = (
  slot: Index,
  hash: number,
  key: unknown,
  ord: number,
  shift: number,
): Slot => {
  if (slot === undefined) return bucket(hash, [key], [ord])
  if (isBucket(slot)) {
    if (slot.hash === hash) {
      const keys = keysIn(slot)
      const at = keys.indexOf(key)
      if (at === -1) return bucket(hash, [...keys, key], [...ordsIn(slot), ord])
      const ords = copied(ordsIn(slot))
      ords[at] = ord
      return bucket(hash, keys, ords)
    }
    // Two hashes differ in some five of their bits, at a depth of seven at most.
    return assoc(branch(bitOf(slot.hash, shift), [slot]), hash, key, ord, shift)
  }
  const bit = bitOf(hash, shift)
  const at = slotIn(slot.bitmap, bit)
  const kids = copied(kidsIn(slot))
  if (slot.bitmap & bit) kids[at] = assoc(kids[at], hash, key, ord, shift + 5)
  else kids.splice(at, 0, bucket(hash, [key], [ord]))
  return branch(slot.bitmap | bit, kids)
}

export const dissoc = (slot: Index, hash: number, key: unknown, shift: number): Index => {
  if (slot === undefined) return undefined
  if (isBucket(slot)) {
    const keys = keysIn(slot)
    const at = slot.hash === hash ? keys.indexOf(key) : -1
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
  const kids = copied(was)
  if (kid === undefined) kids.splice(at, 1)
  else kids[at] = kid
  if (kids.length === 0) return undefined
  // A bucket left alone is found by its full hash wherever it sits.
  if (kids.length === 1 && isBucket(kids[0]!)) return kids[0]
  return branch(kid === undefined ? slot.bitmap ^ bit : slot.bitmap, kids)
}

/** A key whose order key differs between two indexes: in the later one, then the earlier (undefined where it holds none). */
export type Change = readonly [key: unknown, now: number | undefined, then: number | undefined]

const entriesOf = (slot: Index, out: Map<unknown, number>): void => {
  if (slot === undefined) return
  if (isBucket(slot)) {
    const keys = keysIn(slot)
    const ords = ordsIn(slot)
    for (let at = 0; at < keys.length; at++) out.set(keys[at], ords[at]!)
    return
  }
  const kids = kidsIn(slot)
  for (let at = 0; at < kids.length; at++) entriesOf(kids[at], out)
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
        if (was !== ords[at]) out.push([keys[at], ords[at], was])
      }
    }
    if (then !== undefined) {
      const keys = keysIn(then)
      const ords = ordsIn(then)
      for (let at = 0; at < keys.length; at++) {
        if (ordIn(now, keys[at]) === undefined) out.push([keys[at], undefined, ords[at]])
      }
    }
    return
  }
  const before = new Map<unknown, number>()
  const after = new Map<unknown, number>()
  entriesOf(then, before)
  entriesOf(now, after)
  for (const [key, ord] of after) if (before.get(key) !== ord) out.push([key, ord, before.get(key)])
  for (const [key, ord] of before) if (!after.has(key)) out.push([key, undefined, ord])
}

/** The index of distinct `keys`, the i-th at order key i, built in one pass over each depth. */
export const indexed = (keys: ReadonlyArray<unknown>): Index => {
  const build = (
    entries: ReadonlyArray<readonly [number, unknown, number]>,
    shift: number,
  ): Slot => {
    const hash = entries[0]![0]
    if (entries.every(entry => entry[0] === hash))
      return bucket(
        hash,
        entries.map(entry => entry[1]),
        entries.map(entry => entry[2]),
      )
    const groups = new Map<number, Array<readonly [number, unknown, number]>>()
    for (const entry of entries) {
      const part = (entry[0] >>> shift) & 31
      const group = groups.get(part)
      if (group === undefined) groups.set(part, [entry])
      else group.push(entry)
    }
    const parts = [...groups.keys()].sort((a, b) => a - b)
    let bitmap = 0
    for (const part of parts) bitmap |= 1 << part
    return branch(
      bitmap,
      parts.map(part => build(groups.get(part)!, shift + 5)),
    )
  }
  return keys.length === 0
    ? undefined
    : build(
        keys.map((key, i) => [hashOf(key), key, i] as const),
        0,
      )
}

/**
 * A plain copy of `items`, frozen or not: V8 takes a slow path for a frozen
 * array's `slice`, `every`, `some` and iterator (on Node 26, for 32 items,
 * `slice` costs 1.8 µs against a spread's 29 ns), and a caller may hand one.
 */
export const copied = <A>(items: ReadonlyArray<A>): Array<A> => [...items]

/** A copy of `items` with `remove` items at `at` taken out and `add` put in. */
export const spliced = <A>(
  items: ReadonlyArray<A>,
  at: number,
  remove: number,
  ...add: Array<A>
) => {
  const out = copied(items)
  out.splice(at, remove, ...add)
  return out
}
