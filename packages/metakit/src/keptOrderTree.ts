/**
 * Zero-import persistent 32-way order-statistic B-tree (`OrderIndex`),
 * modelled on `keyedTable.ts`.
 *
 * Ordered by `(sortKey, key)`, paired with a persistent HAMT from `key` to its
 * entry. Supports O(log n) lookup, insert, remove (including removing the
 * current minimum or maximum), rank, k-th element, and bounded window slices,
 * with zero `Array.splice` and O(1) rollback to any prior snapshot.
 */
import {
  compareCanonicalKey,
  concatTwo,
  emptyMap,
  insertSlot,
  normalizeMapKey,
  PersistentMap,
  removeSlot,
  replaceSlot,
  replaceTwoWithOne,
  replaceWithTwo,
} from './keptMap.js'

const FANOUT = 32
const MIN_FILL = 8

/** One entry held in an `OrderIndex`: unique row key, its sort key, and its payload value. */
export interface OrderEntry<K, S, V> {
  readonly key: K
  readonly sortKey: S
  readonly value: V
}

type EntryCompare<K, S, V> = (a: OrderEntry<K, S, V>, b: OrderEntry<K, S, V>) => number

interface OrderLeaf<K, S, V> {
  readonly leaf: true
  readonly entries: ReadonlyArray<OrderEntry<K, S, V>>
  readonly size: number
}

interface OrderInner<K, S, V> {
  readonly leaf: false
  readonly mins: ReadonlyArray<OrderEntry<K, S, V>>
  readonly kids: ReadonlyArray<OrderNode<K, S, V>>
  readonly size: number
}

type OrderNode<K, S, V> = OrderLeaf<K, S, V> | OrderInner<K, S, V>

const orderLeafOf = <K, S, V>(entries: ReadonlyArray<OrderEntry<K, S, V>>): OrderLeaf<K, S, V> => ({
  leaf: true,
  entries,
  size: entries.length,
})

const EMPTY_ORDER_LEAF: OrderLeaf<never, never, never> = /* @__PURE__ */ orderLeafOf([])

const minEntryOf = <K, S, V>(node: OrderNode<K, S, V>): OrderEntry<K, S, V> =>
  node.leaf ? node.entries[0]! : node.mins[0]!

const orderInnerOf = <K, S, V>(kids: ReadonlyArray<OrderNode<K, S, V>>): OrderInner<K, S, V> => {
  const len = kids.length
  const mins = new Array<OrderEntry<K, S, V>>(len)
  let size = 0
  for (let i = 0; i < len; i++) {
    const kid = kids[i]!
    mins[i] = minEntryOf(kid)
    size += kid.size
  }
  return { leaf: false, mins, kids, size }
}

const nodeCount = <K, S, V>(node: OrderNode<K, S, V>): number =>
  node.leaf ? node.entries.length : node.kids.length

const childForEntry = <K, S, V>(
  mins: ReadonlyArray<OrderEntry<K, S, V>>,
  target: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): number => {
  let lo = 0
  let hi = mins.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cmp(mins[mid]!, target) <= 0) lo = mid
    else hi = mid - 1
  }
  return lo
}

const slotForEntry = <K, S, V>(
  entries: ReadonlyArray<OrderEntry<K, S, V>>,
  target: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): number => {
  let lo = 0
  let hi = entries.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cmp(entries[mid]!, target) < 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

const insertIntoTree = <K, S, V>(
  node: OrderNode<K, S, V>,
  entry: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): readonly [OrderNode<K, S, V>] | readonly [OrderNode<K, S, V>, OrderNode<K, S, V>] => {
  if (node.leaf) {
    const at = slotForEntry(node.entries, entry, cmp)
    const entries = insertSlot(node.entries, at, entry)
    if (entries.length <= FANOUT) return [orderLeafOf(entries)]
    const half = entries.length >> 1
    return [orderLeafOf(entries.slice(0, half)), orderLeafOf(entries.slice(half))]
  }
  const at = childForEntry(node.mins, entry, cmp)
  const split = insertIntoTree(node.kids[at]!, entry, cmp)
  const kids =
    split.length === 1
      ? replaceSlot(node.kids, at, split[0])
      : replaceWithTwo(node.kids, at, split[0], split[1])
  if (kids.length <= FANOUT) return [orderInnerOf(kids)]
  const half = kids.length >> 1
  return [orderInnerOf(kids.slice(0, half)), orderInnerOf(kids.slice(half))]
}

const updateInTree = <K, S, V>(
  node: OrderNode<K, S, V>,
  entry: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): OrderNode<K, S, V> => {
  if (node.leaf) {
    const at = slotForEntry(node.entries, entry, cmp)
    return orderLeafOf(replaceSlot(node.entries, at, entry))
  }
  const at = childForEntry(node.mins, entry, cmp)
  const nextKid = updateInTree(node.kids[at]!, entry, cmp)
  const kids = replaceSlot(node.kids, at, nextKid)
  const mins =
    at === 0 || cmp(node.mins[at]!, entry) === 0
      ? replaceSlot(node.mins, at, minEntryOf(nextKid))
      : node.mins
  return { leaf: false, mins, kids, size: node.size }
}

const mergeSiblings = <K, S, V>(
  left: OrderNode<K, S, V>,
  right: OrderNode<K, S, V>,
): OrderNode<K, S, V> => {
  if (left.leaf && right.leaf) return orderLeafOf(concatTwo(left.entries, right.entries))
  if (!left.leaf && !right.leaf) return orderInnerOf(concatTwo(left.kids, right.kids))
  return left
}

const removeFromTree = <K, S, V>(
  node: OrderNode<K, S, V>,
  target: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): OrderNode<K, S, V> | undefined => {
  if (node.leaf) {
    const at = slotForEntry(node.entries, target, cmp)
    if (at >= node.entries.length || cmp(node.entries[at]!, target) !== 0) return node
    if (node.entries.length === 1) return undefined
    return orderLeafOf(removeSlot(node.entries, at))
  }
  const at = childForEntry(node.mins, target, cmp)
  const existing = node.kids[at]!
  const kid = removeFromTree(existing, target, cmp)
  if (kid === existing) return node
  if (kid === undefined) {
    const kids = removeSlot(node.kids, at)
    return kids.length === 0 ? undefined : orderInnerOf(kids)
  }
  let kids = replaceSlot(node.kids, at, kid)
  if (nodeCount(kid) < MIN_FILL && kids.length > 1) {
    if (at + 1 < kids.length && nodeCount(kid) + nodeCount(kids[at + 1]!) <= FANOUT) {
      kids = replaceTwoWithOne(kids, at, mergeSiblings(kid, kids[at + 1]!))
    } else if (at > 0 && nodeCount(kids[at - 1]!) + nodeCount(kid) <= FANOUT) {
      kids = replaceTwoWithOne(kids, at - 1, mergeSiblings(kids[at - 1]!, kid))
    }
  }
  return orderInnerOf(kids)
}

const rootedOrder = <K, S, V>(
  parts: readonly [OrderNode<K, S, V>] | readonly [OrderNode<K, S, V>, OrderNode<K, S, V>],
): OrderNode<K, S, V> => {
  let root: OrderNode<K, S, V> = parts.length === 1 ? parts[0] : orderInnerOf(parts)
  while (!root.leaf && root.kids.length === 1) root = root.kids[0]!
  return root
}

const collapseOrderRoot = <K, S, V>(root: OrderNode<K, S, V> | undefined): OrderNode<K, S, V> => {
  if (root === undefined) return EMPTY_ORDER_LEAF as unknown as OrderNode<K, S, V>
  let cur = root
  while (!cur.leaf && cur.kids.length === 1) cur = cur.kids[0]!
  return cur
}

const bulkOrderTree = <K, S, V>(sorted: ReadonlyArray<OrderEntry<K, S, V>>): OrderNode<K, S, V> => {
  if (sorted.length === 0) return EMPTY_ORDER_LEAF as unknown as OrderNode<K, S, V>
  let level: Array<OrderNode<K, S, V>> = []
  for (let i = 0; i < sorted.length; i += FANOUT) {
    level.push(orderLeafOf(sorted.slice(i, i + FANOUT)))
  }
  while (level.length > 1) {
    const next: Array<OrderNode<K, S, V>> = []
    for (let i = 0; i < level.length; i += FANOUT) {
      next.push(orderInnerOf(level.slice(i, i + FANOUT)))
    }
    level = next
  }
  return level[0]!
}

const rankInTree = <K, S, V>(
  root: OrderNode<K, S, V>,
  target: OrderEntry<K, S, V>,
  cmp: EntryCompare<K, S, V>,
): number => {
  let node = root
  let rank = 0
  while (!node.leaf) {
    const at = childForEntry(node.mins, target, cmp)
    for (let i = 0; i < at; i++) rank += node.kids[i]!.size
    node = node.kids[at]!
  }
  return rank + slotForEntry(node.entries, target, cmp)
}

const entryAtInTree = <K, S, V>(
  root: OrderNode<K, S, V>,
  index: number,
): OrderEntry<K, S, V> | undefined => {
  if (index < 0 || index >= root.size) return undefined
  let node = root
  let rest = index
  while (!node.leaf) {
    let at = 0
    while (rest >= node.kids[at]!.size) rest -= node.kids[at++]!.size
    node = node.kids[at]!
  }
  return node.entries[rest]
}

const collectSlice = <K, S, V>(
  node: OrderNode<K, S, V>,
  nodeStart: number,
  from: number,
  to: number,
  out: Array<OrderEntry<K, S, V>>,
): void => {
  if (nodeStart >= to || nodeStart + node.size <= from) return
  if (node.leaf) {
    const lo = Math.max(0, from - nodeStart)
    const hi = Math.min(node.size, to - nodeStart)
    for (let i = lo; i < hi; i++) out.push(node.entries[i]!)
    return
  }
  let offset = nodeStart
  for (const kid of node.kids) {
    collectSlice(kid, offset, from, to, out)
    offset += kid.size
    if (offset >= to) break
  }
}

/** Result of upserting one entry into a persistent `OrderIndex`. */
export interface OrderUpsertResult<K, S, V> {
  readonly index: OrderIndex<K, S, V>
  readonly oldRank: number
  readonly newRank: number
  readonly previous: OrderEntry<K, S, V> | undefined
}

/** Result of removing one key from a persistent `OrderIndex`. */
export interface OrderRemoveResult<K, S, V> {
  readonly index: OrderIndex<K, S, V>
  readonly oldRank: number
  readonly removed: OrderEntry<K, S, V> | undefined
}

/** Persistent 32-way order-statistic B-tree ordered by `(sortKey, key)` with key HAMT. */
export class OrderIndex<K, S, V> {
  readonly #tree: OrderNode<K, S, V>
  readonly #byKey: PersistentMap<K, OrderEntry<K, S, V>>
  readonly #compareSort: (a: S, b: S) => number
  readonly #compareKey: (a: K, b: K) => number
  readonly #cmp: EntryCompare<K, S, V>

  constructor(
    tree: OrderNode<K, S, V>,
    byKey: PersistentMap<K, OrderEntry<K, S, V>>,
    compareSort: (a: S, b: S) => number,
    compareKey: (a: K, b: K) => number = compareCanonicalKey,
  ) {
    this.#tree = tree
    this.#byKey = byKey
    this.#compareSort = compareSort
    this.#compareKey = compareKey
    this.#cmp = (a, b) => {
      const primary = compareSort(a.sortKey, b.sortKey)
      return primary !== 0 ? primary : compareKey(a.key, b.key)
    }
  }

  get size(): number {
    return this.#tree.size
  }

  has(key: K): boolean {
    return this.#byKey.has(key)
  }

  get(key: K): OrderEntry<K, S, V> | undefined {
    return this.#byKey.get(key)
  }

  /** Smallest entry in O(log n), or undefined when empty. */
  min(): OrderEntry<K, S, V> | undefined {
    if (this.#tree.size === 0) return undefined
    let node = this.#tree
    while (!node.leaf) node = node.kids[0]!
    return node.entries[0]
  }

  /** Largest entry in O(log n), or undefined when empty. */
  max(): OrderEntry<K, S, V> | undefined {
    if (this.#tree.size === 0) return undefined
    let node = this.#tree
    while (!node.leaf) node = node.kids[node.kids.length - 1]!
    return node.entries[node.entries.length - 1]
  }

  /** Entry at 0-based rank `index` in O(log n), or undefined when out of range. */
  entryAt(index: number): OrderEntry<K, S, V> | undefined {
    return entryAtInTree(this.#tree, index)
  }

  /** 0-based rank of `key` in O(log n), or -1 if not held. */
  rankOf(key: K): number {
    const existing = this.#byKey.get(key)
    if (existing === undefined) return -1
    return rankInTree(this.#tree, existing, this.#cmp)
  }

  /** Entries in `[start, end)` in O(log n + k). */
  slice(start: number, end: number): ReadonlyArray<OrderEntry<K, S, V>> {
    const lo = Math.max(0, start)
    const hi = Math.min(this.#tree.size, end)
    if (lo >= hi) return []
    const out: Array<OrderEntry<K, S, V>> = []
    collectSlice(this.#tree, 0, lo, hi, out)
    return out
  }

  /** Persistent O(log n) insert or update of `(key, sortKey, value)`. */
  upsert(key: K, sortKey: S, value: V): OrderUpsertResult<K, S, V> {
    const normalizedKey = normalizeMapKey(key) as K
    const entry: OrderEntry<K, S, V> = { key: normalizedKey, sortKey, value }
    const previous = this.#byKey.get(normalizedKey)
    if (previous !== undefined) {
      const oldRank = rankInTree(this.#tree, previous, this.#cmp)
      if (this.#cmp(previous, entry) === 0) {
        if (Object.is(previous.value, value)) {
          return { index: this, oldRank, newRank: oldRank, previous }
        }
        const nextTree = updateInTree(this.#tree, entry, this.#cmp)
        const nextMap = this.#byKey.set(normalizedKey, entry)
        const next = new OrderIndex(nextTree, nextMap, this.#compareSort, this.#compareKey)
        return { index: next, oldRank, newRank: oldRank, previous }
      }
      const without = collapseOrderRoot(removeFromTree(this.#tree, previous, this.#cmp))
      const nextTree = rootedOrder(insertIntoTree(without, entry, this.#cmp))
      const nextMap = this.#byKey.set(normalizedKey, entry)
      const newRank = rankInTree(nextTree, entry, this.#cmp)
      const next = new OrderIndex(nextTree, nextMap, this.#compareSort, this.#compareKey)
      return { index: next, oldRank, newRank, previous }
    }
    const nextTree = rootedOrder(insertIntoTree(this.#tree, entry, this.#cmp))
    const nextMap = this.#byKey.set(normalizedKey, entry)
    const newRank = rankInTree(nextTree, entry, this.#cmp)
    const next = new OrderIndex(nextTree, nextMap, this.#compareSort, this.#compareKey)
    return { index: next, oldRank: -1, newRank, previous: undefined }
  }

  /** Persistent O(log n) removal of `key` (including when `key` holds the current min or max). */
  remove(key: K): OrderRemoveResult<K, S, V> {
    const normalizedKey = normalizeMapKey(key) as K
    const existing = this.#byKey.get(normalizedKey)
    if (existing === undefined) return { index: this, oldRank: -1, removed: undefined }
    const oldRank = rankInTree(this.#tree, existing, this.#cmp)
    const nextTree = collapseOrderRoot(removeFromTree(this.#tree, existing, this.#cmp))
    const nextMap = this.#byKey.remove(normalizedKey)
    const next = new OrderIndex(nextTree, nextMap, this.#compareSort, this.#compareKey)
    return { index: next, oldRank, removed: existing }
  }

  /** All entries in sorted order. */
  toArray(): ReadonlyArray<OrderEntry<K, S, V>> {
    return this.slice(0, this.#tree.size)
  }

  /** All payload values in sorted order. */
  values(): ReadonlyArray<V> {
    return this.toArray().map(e => e.value)
  }
}

/** An empty persistent `OrderIndex` ordered by `compareSort` with tie-break `compareKey`. */
export const emptyOrderIndex = <K, S, V>(
  compareSort: (a: S, b: S) => number,
  compareKey: (a: K, b: K) => number = compareCanonicalKey,
): OrderIndex<K, S, V> =>
  new OrderIndex(
    EMPTY_ORDER_LEAF as unknown as OrderNode<K, S, V>,
    emptyMap<K, OrderEntry<K, S, V>>(),
    compareSort,
    compareKey,
  )

/** Bulk-build a persistent `OrderIndex` from `entries` in O(n log n). */
export function orderIndexFromEntries<K, S, V>(
  entries: ReadonlyArray<OrderEntry<K, S, V>>,
  compareSort: (a: S, b: S) => number,
  compareKey?: (a: K, b: K) => number,
): OrderIndex<K, S, V>
export function orderIndexFromEntries<Entry extends OrderEntry<unknown, unknown, unknown>>(
  entries: ReadonlyArray<Entry>,
  compareSort: (a: Entry['sortKey'], b: Entry['sortKey']) => number,
  compareKey?: (a: Entry['key'], b: Entry['key']) => number,
): OrderIndex<Entry['key'], Entry['sortKey'], Entry['value']>
export function orderIndexFromEntries<K, S, V>(
  entries: ReadonlyArray<OrderEntry<K, S, V>>,
  compareSort: (a: S, b: S) => number,
  compareKey: (a: K, b: K) => number = compareCanonicalKey,
): OrderIndex<K, S, V> {
  if (entries.length === 0) return emptyOrderIndex(compareSort, compareKey)
  let byKey = emptyMap<K, OrderEntry<K, S, V>>()
  for (const entry of entries) {
    const key = normalizeMapKey(entry.key) as K
    byKey = byKey.set(key, { key, sortKey: entry.sortKey, value: entry.value })
  }
  const sorted = byKey
    .values()
    .slice()
    .sort((a, b) => {
      const primary = compareSort(a.sortKey, b.sortKey)
      return primary !== 0 ? primary : compareKey(a.key, b.key)
    })
  return new OrderIndex(bulkOrderTree(sorted), byKey, compareSort, compareKey)
}
