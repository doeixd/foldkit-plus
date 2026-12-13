/**
 * The table a keyed list is held in, on a page and in the interpreter alike:
 * an index from each row's key to a number that says where the row sits (its
 * order key), and the rows in a persistent tree ordered by that number.
 * Finding, replacing, adding or dropping one row costs O(log n) and copies no
 * other row, and a table never changes: a write gives a new one sharing the
 * rest, so every older table stays as it was.
 *
 * It imports only the mark every table carries (`loweredTable.ts`), so a page
 * running a lowered step (`@doeixd/metakit/lowered`) holds it without Effect. Keys arrive as callers compare them (scalars, text
 * well-formed, -0 as 0, never NaN), and a write's preconditions (the key is
 * held, or is not) are the caller's: `Keyed` and the lowered runtime refuse
 * with their own refusals before they call here. Where an order key would fall
 * between two that leave no number between them, the rows of a window around
 * it are numbered again.
 */
import { isTable, TableId } from './loweredTable.js'

// The index: a hash array mapped trie of keys to order keys -----------------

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

/** FNV-1a over the key's text; keys of other types that print alike collide and are told apart by `===`. */
const hashOf = (key: unknown): number => {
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

const lookup = (index: Index, key: unknown): number | undefined => {
  const hash = hashOf(key)
  let slot = index
  for (let shift = 0; slot !== undefined; shift += 5) {
    if (isBucket(slot)) {
      if (slot.hash !== hash) return undefined
      const at = slot.keys.indexOf(key)
      return at === -1 ? undefined : slot.ords[at]
    }
    const bit = bitOf(hash, shift)
    slot = slot.bitmap & bit ? slot.kids[slotIn(slot.bitmap, bit)] : undefined
  }
  return undefined
}

const assoc = (slot: Index, hash: number, key: unknown, ord: number, shift: number): Slot => {
  if (slot === undefined) return { hash, keys: [key], ords: [ord] }
  if (isBucket(slot)) {
    if (slot.hash === hash) {
      const at = slot.keys.indexOf(key)
      if (at === -1) return { hash, keys: [...slot.keys, key], ords: [...slot.ords, ord] }
      const ords = slot.ords.slice()
      ords[at] = ord
      return { hash, keys: slot.keys, ords }
    }
    // Two hashes differ in some five of their bits, at a depth of seven at most.
    return assoc({ bitmap: bitOf(slot.hash, shift), kids: [slot] }, hash, key, ord, shift)
  }
  const bit = bitOf(hash, shift)
  const at = slotIn(slot.bitmap, bit)
  const kids = slot.kids.slice()
  if (slot.bitmap & bit) kids[at] = assoc(kids[at], hash, key, ord, shift + 5)
  else kids.splice(at, 0, { hash, keys: [key], ords: [ord] })
  return { bitmap: slot.bitmap | bit, kids }
}

const dissoc = (slot: Index, hash: number, key: unknown, shift: number): Index => {
  if (slot === undefined) return undefined
  if (isBucket(slot)) {
    const at = slot.hash === hash ? slot.keys.indexOf(key) : -1
    if (at === -1) return slot
    if (slot.keys.length === 1) return undefined
    return {
      hash,
      keys: spliced(slot.keys, at, 1),
      ords: spliced(slot.ords, at, 1),
    }
  }
  const bit = bitOf(hash, shift)
  if (!(slot.bitmap & bit)) return slot
  const at = slotIn(slot.bitmap, bit)
  const kid = dissoc(slot.kids[at], hash, key, shift + 5)
  if (kid === slot.kids[at]) return slot
  const kids = slot.kids.slice()
  if (kid === undefined) kids.splice(at, 1)
  else kids[at] = kid
  if (kids.length === 0) return undefined
  // A bucket left alone is found by its full hash wherever it sits.
  if (kids.length === 1 && isBucket(kids[0]!)) return kids[0]
  return { bitmap: kid === undefined ? slot.bitmap ^ bit : slot.bitmap, kids }
}

/** The index of distinct `keys`, the i-th at order key i, built in one pass over each depth. */
const indexed = (keys: ReadonlyArray<unknown>): Index => {
  const build = (
    entries: ReadonlyArray<readonly [number, unknown, number]>,
    shift: number,
  ): Slot => {
    const hash = entries[0]![0]
    if (entries.every(entry => entry[0] === hash))
      return { hash, keys: entries.map(entry => entry[1]), ords: entries.map(entry => entry[2]) }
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
    return { bitmap, kids: parts.map(part => build(groups.get(part)!, shift + 5)) }
  }
  return keys.length === 0
    ? undefined
    : build(
        keys.map((key, i) => [hashOf(key), key, i] as const),
        0,
      )
}

// The rows: a persistent B-tree ordered by order key -------------------------

const FANOUT = 32

/** A copy of `items` with `remove` items at `at` taken out and `add` put in. */
const spliced = <A>(items: ReadonlyArray<A>, at: number, remove: number, ...add: Array<A>) => {
  const out = items.slice()
  out.splice(at, remove, ...add)
  return out
}

interface Leaf {
  readonly leaf: true
  readonly ords: ReadonlyArray<number>
  readonly keys: ReadonlyArray<unknown>
  readonly rows: ReadonlyArray<unknown>
  readonly size: number
}

interface Inner {
  readonly leaf: false
  /** A lower bound of each child's order keys: a key belongs to the last child whose bound it reaches. */
  readonly mins: ReadonlyArray<number>
  readonly kids: ReadonlyArray<Tree>
  readonly size: number
}

/** A table's rows, with their keys and order keys. */
export type Tree = Leaf | Inner

const leafOf = (
  ords: ReadonlyArray<number>,
  keys: ReadonlyArray<unknown>,
  rows: ReadonlyArray<unknown>,
): Leaf => ({ leaf: true, ords, keys, rows, size: ords.length })

const EMPTY: Leaf = /* @__PURE__ */ leafOf([], [], [])

const minOf = (tree: Tree): number => (tree.leaf ? tree.ords[0]! : tree.mins[0]!)

const innerOf = (kids: ReadonlyArray<Tree>): Inner => {
  let size = 0
  for (const kid of kids) size += kid.size
  return { leaf: false, mins: kids.map(minOf), kids, size }
}

/** The child of `mins` an order key falls in. */
const childFor = (mins: ReadonlyArray<number>, ord: number): number => {
  let lo = 0
  let hi = mins.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (mins[mid]! <= ord) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** The first slot of `ords` not below `ord`. */
const slotOf = (ords: ReadonlyArray<number>, ord: number): number => {
  let lo = 0
  let hi = ords.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ords[mid]! < ord) lo = mid + 1
    else hi = mid
  }
  return lo
}

const bulk = (keys: ReadonlyArray<unknown>, rows: ReadonlyArray<unknown>): Tree => {
  if (rows.length === 0) return EMPTY
  let level: Array<Tree> = []
  for (let i = 0; i < rows.length; i += FANOUT) {
    const ords = Array.from({ length: Math.min(FANOUT, rows.length - i) }, (_, j) => i + j)
    level.push(leafOf(ords, keys.slice(i, i + FANOUT), rows.slice(i, i + FANOUT)))
  }
  while (level.length > 1) {
    const next: Array<Tree> = []
    for (let i = 0; i < level.length; i += FANOUT) next.push(innerOf(level.slice(i, i + FANOUT)))
    level = next
  }
  return level[0]!
}

const leafAt = (tree: Tree, ord: number): Leaf => {
  let node = tree
  while (!node.leaf) node = node.kids[childFor(node.mins, ord)]!
  return node
}

const updated = (tree: Tree, ord: number, key: unknown, row: unknown): Tree => {
  if (tree.leaf) {
    const at = slotOf(tree.ords, ord)
    const keys = tree.keys[at] === key ? tree.keys : spliced(tree.keys, at, 1, key)
    return leafOf(tree.ords, keys, spliced(tree.rows, at, 1, row))
  }
  const at = childFor(tree.mins, ord)
  const kids = tree.kids.slice()
  kids[at] = updated(kids[at]!, ord, key, row)
  return { leaf: false, mins: tree.mins, kids, size: tree.size }
}

/** `tree` with `row` at `ord`: one node, or two where it split. */
const inserted = (tree: Tree, ord: number, key: unknown, row: unknown): ReadonlyArray<Tree> => {
  if (tree.leaf) {
    const at = slotOf(tree.ords, ord)
    const ords = spliced(tree.ords, at, 0, ord)
    const keys = spliced(tree.keys, at, 0, key)
    const rows = spliced(tree.rows, at, 0, row)
    if (ords.length <= FANOUT) return [leafOf(ords, keys, rows)]
    const half = ords.length >> 1
    return [
      leafOf(ords.slice(0, half), keys.slice(0, half), rows.slice(0, half)),
      leafOf(ords.slice(half), keys.slice(half), rows.slice(half)),
    ]
  }
  const at = childFor(tree.mins, ord)
  const kids = spliced(tree.kids, at, 1, ...inserted(tree.kids[at]!, ord, key, row))
  if (kids.length <= FANOUT) return [innerOf(kids)]
  const half = kids.length >> 1
  return [innerOf(kids.slice(0, half)), innerOf(kids.slice(half))]
}

/** `tree` without the row at `ord`, or undefined where nothing is left. A child left empty is dropped. */
const removed = (tree: Tree, ord: number): Tree | undefined => {
  if (tree.leaf) {
    if (tree.size === 1) return undefined
    const at = slotOf(tree.ords, ord)
    return leafOf(spliced(tree.ords, at, 1), spliced(tree.keys, at, 1), spliced(tree.rows, at, 1))
  }
  const at = childFor(tree.mins, ord)
  const kid = removed(tree.kids[at]!, ord)
  const kids = kid === undefined ? spliced(tree.kids, at, 1) : spliced(tree.kids, at, 1, kid)
  return kids.length === 0 ? undefined : innerOf(kids)
}

/** A root with one child is that child, so the tree is no deeper than it needs to be. */
const rooted = (parts: ReadonlyArray<Tree>): Tree => {
  let root = parts.length === 1 ? parts[0]! : innerOf(parts)
  while (!root.leaf && root.kids.length === 1) root = root.kids[0]!
  return root
}

/** The leaf holding the row at `index` (one the tree holds), and the row's slot in it. */
const leafAtIndex = (tree: Tree, index: number): readonly [Leaf, number] => {
  let node = tree
  let rest = index
  while (!node.leaf) {
    let at = 0
    while (rest >= node.kids[at]!.size) rest -= node.kids[at++]!.size
    node = node.kids[at]!
  }
  return [node, rest]
}

const ordAt = (tree: Tree, index: number): number => {
  const [leaf, at] = leafAtIndex(tree, index)
  return leaf.ords[at]!
}

/** `tree` with the rows from index `from` on (in this subtree) given the order keys `ords`, which keep their order. */
const relabelled = (tree: Tree, from: number, ords: ReadonlyArray<number>): Tree => {
  if (tree.leaf) {
    const next = tree.ords.slice()
    for (let i = Math.max(0, from); i < Math.min(tree.size, from + ords.length); i++)
      next[i] = ords[i - from]!
    return leafOf(next, tree.keys, tree.rows)
  }
  let base = 0
  const kids = tree.kids.map(kid => {
    const start = base
    base += kid.size
    return start < from + ords.length && start + kid.size > from
      ? relabelled(kid, from - start, ords)
      : kid
  })
  return innerOf(kids)
}

/** The smallest gap between two order keys near `a` and `b` left to halve: about thirty halvings above a double's precision there. */
const minGap = (a: number, b: number): number => Math.max(1, Math.abs(a), Math.abs(b)) * 2 ** -30

const pushRows = (tree: Tree, out: Array<unknown>): void => {
  if (tree.leaf) {
    for (const row of tree.rows) out.push(row)
    return
  }
  for (const kid of tree.kids) pushRows(kid, out)
}

// The table ------------------------------------------------------------------

export { isTable, TableId }

/** A table's index and rows, which a write gives for the caller to hold in its own kind of table. */
export type Parts = readonly [Index, Tree]

/**
 * A list whose rows are found by the field `K`, held as a table: see the
 * module's documentation. Its JSON is its rows. `Keyed`, the interpreter's
 * list, is one too, so a page reads what the interpreter gives as it is.
 */
export class KeyedTable<out Row = unknown, out K extends string = string> implements Iterable<Row> {
  readonly [TableId] = true as const
  // state: the rows as an array, made the first time a reader asks; a table never changes, so neither does it.
  #rows: ReadonlyArray<Row> | undefined

  constructor(
    /** The field each row is found by. */
    readonly keyField: K,
    /** Where each key's row sits. */
    readonly index: Index,
    /** The rows. */
    readonly tree: Tree,
    /** The key's codec is carried by a structured declaration. */
    readonly structured?: import('./keySelection.js').StructuredKey,
  ) {}

  get size(): number {
    return this.tree.size
  }

  /** The row count under the name an array gives it. */
  get length(): number {
    return this.tree.size
  }

  toArray(): ReadonlyArray<Row> {
    if (this.#rows === undefined) {
      const out: Array<unknown> = []
      pushRows(this.tree, out)
      // cast: the tree holds this table's rows, which are `Row`s
      this.#rows = out as ReadonlyArray<Row>
    }
    return this.#rows
  }

  [Symbol.iterator](): Iterator<Row> {
    return this.toArray()[Symbol.iterator]()
  }

  toJSON(): unknown {
    return this.toArray()
  }
}

/** The parts of a table holding `rows` in order, whose `keys` (one per row) are distinct. */
export const partsOf = (keys: ReadonlyArray<unknown>, rows: ReadonlyArray<unknown>): Parts => [
  indexed(keys),
  bulk(keys, rows),
]

/** The order key of the row whose key is `key`, or undefined where no row holds it. */
export const ordOf = (table: KeyedTable, key: unknown): number | undefined =>
  lookup(table.index, key)

/** The row at order key `ord`, one the table holds. */
export const rowAt = (table: KeyedTable, ord: number): unknown => {
  const leaf = leafAt(table.tree, ord)
  return leaf.rows[slotOf(leaf.ords, ord)]
}

/**
 * The rows of `table` that are not rows of `earlier`, each with the key
 * `table` holds it by: each row of `table` unless `earlier` holds that same
 * object under the same key. A subtree of `table` that is a node of
 * `earlier`'s tree holds rows of `earlier` only, so it is skipped; a write
 * shares every node off its path, so after one write this reads one path and
 * its leaf, not the table.
 */
export const rowsNotIn = (
  table: KeyedTable,
  earlier: KeyedTable,
): ReadonlyArray<readonly [unknown, unknown]> => {
  const fresh: Array<readonly [unknown, unknown]> = []
  // Whether `node` lies on `earlier`'s path to the node's first order key: then it is `earlier`'s.
  const shared = (node: Tree): boolean => {
    const ord = minOf(node)
    let at = earlier.tree
    for (;;) {
      if (at === node) return true
      if (at.leaf) return false
      at = at.kids[childFor(at.mins, ord)]!
    }
  }
  const visit = (node: Tree): void => {
    if (node.size === 0 || shared(node)) return
    if (!node.leaf) {
      for (const kid of node.kids) visit(kid)
      return
    }
    for (let at = 0; at < node.size; at++) {
      const ord = ordOf(earlier, node.keys[at])
      if (ord === undefined || rowAt(earlier, ord) !== node.rows[at]) {
        fresh.push([node.keys[at], node.rows[at]])
      }
    }
  }
  visit(table.tree)
  return fresh
}

/** The order key, the key and the row at `index`, one the table holds. */
export const entryAt = (table: KeyedTable, index: number): readonly [number, unknown, unknown] => {
  const [leaf, at] = leafAtIndex(table.tree, index)
  return [leaf.ords[at]!, leaf.keys[at], leaf.rows[at]]
}

/** The number of rows before the one at order key `ord`. */
export const rankOf = (table: KeyedTable, ord: number): number => {
  let node = table.tree
  let rank = 0
  while (!node.leaf) {
    const at = childFor(node.mins, ord)
    for (let i = 0; i < at; i++) rank += node.kids[i]!.size
    node = node.kids[at]!
  }
  return rank + slotOf(node.ords, ord)
}

/** The table with the row at `ord`, whose key is `was`, replaced by `row` of key `key`, one no other row holds. */
export const replacedAt = (
  table: KeyedTable,
  ord: number,
  was: unknown,
  key: unknown,
  row: unknown,
): Parts => [
  key === was
    ? table.index
    : assoc(dissoc(table.index, hashOf(was), was, 0), hashOf(key), key, ord, 0),
  updated(table.tree, ord, key, row),
]

/** The table without the row whose key is `key`, at order key `ord`. */
export const removedAt = (table: KeyedTable, ord: number, key: unknown): Parts => [
  dissoc(table.index, hashOf(key), key, 0),
  removed(table.tree, ord) ?? EMPTY,
]

/** The table with `row`, of key `key` no row holds, placed at order key `ord`. */
export const insertedAtOrd = (
  table: KeyedTable,
  ord: number,
  key: unknown,
  row: unknown,
): Parts => [
  assoc(table.index, hashOf(key), key, ord, 0),
  rooted(inserted(table.tree, ord, key, row)),
]

/** The table with `row`, of key `key` no row holds, after its last row: what a page's append needs, without renumbering. */
export const appended = (table: KeyedTable, key: unknown, row: unknown): Parts => {
  let node = table.tree
  while (!node.leaf) node = node.kids[node.kids.length - 1]!
  const ord = node.size === 0 ? 0 : node.ords[node.size - 1]! + 1
  return insertedAtOrd(table, ord, key, row)
}

/**
 * The table with `row`, of key `key` no row holds, at `index` (0 to its
 * size). Its order key lies midway between those of the rows beside it.
 * Where they leave too little between them (after about thirty insertions at one place), the
 * rows of the smallest window around it whose ends leave room are numbered
 * again, evenly, the window doubling until they do: the cost of an insertion
 * at one place, amortised, grows with the logarithm of the list.
 * When `onRelabel` is given, it is called for each existing key whose order key changes.
 */
export const insertedAt = (
  table: KeyedTable,
  index: number,
  key: unknown,
  row: unknown,
  onRelabel?: (relabelledKey: unknown, oldOrd: number, newOrd: number) => void,
): Parts => {
  const { tree, size } = table
  if (index === size) return appended(table, key, row)
  const after = ordAt(tree, index)
  const before = index > 0 ? ordAt(tree, index - 1) : undefined
  if (before === undefined || after - before >= 2 * minGap(before, after)) {
    const ord = before === undefined ? after - 1 : before + (after - before) / 2
    return insertedAtOrd(table, ord, key, row)
  }
  for (let reach = 8; ; reach *= 2) {
    const lo = Math.max(0, index - reach)
    const hi = Math.min(size, index + reach)
    const count = hi - lo + 1
    // Outside the window: the order keys of the rows beside it, or room past either end.
    const lower = lo > 0 ? ordAt(tree, lo - 1) : ordAt(tree, 0) - count - 1
    const upper = hi < size ? ordAt(tree, hi) : ordAt(tree, size - 1) + count + 1
    const gap = (upper - lower) / (count + 1)
    if (gap < minGap(lower, upper) && (lo > 0 || hi < size)) continue
    const ords = Array.from({ length: count }, (_, i) => lower + gap * (i + 1))
    const ord = ords[index - lo]!
    const existing = [...ords.slice(0, index - lo), ...ords.slice(index - lo + 1)]
    let rekeyed = table.index
    for (let i = lo; i < hi; i++) {
      const [oldOrd, held] = entryAt(table, i)
      const nextOrd = existing[i - lo]!
      if (onRelabel !== undefined) onRelabel(held, oldOrd, nextOrd)
      rekeyed = assoc(rekeyed, hashOf(held), held, nextOrd, 0)
    }
    return [
      assoc(rekeyed, hashOf(key), key, ord, 0),
      rooted(inserted(relabelled(tree, lo, existing), ord, key, row)),
    ]
  }
}
