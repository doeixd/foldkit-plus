/**
 * The table a keyed list is held in, on a page and in the interpreter alike:
 * an index from each row's key to a number that says where the row sits (its
 * order key), and the rows in a persistent tree ordered by that number.
 * Finding, replacing, adding or dropping one row costs O(log n) and copies no
 * other row, and a table never changes: a write gives a new one sharing the
 * rest, so every older table stays as it was. Every node of its tree and
 * index is frozen when made, and a table this module made from parts it made
 * together is vouched for (`loweredTable.ts`'s `readerOf`): the only tables a
 * check that read one before may trust again.
 *
 * It imports only its index (`keyedIndex.ts`) and the mark every table carries (`loweredTable.ts`), so a page
 * running a lowered step (`@doeixd/metakit/lowered`) holds it without Effect. Keys arrive as callers compare them (scalars, text
 * well-formed, -0 as 0, never NaN), and a write's preconditions (the key is
 * held, or is not) are the caller's: `Keyed` and the lowered runtime refuse
 * with their own refusals before they call here. Where an order key would fall
 * between two that leave no number between them, the rows of a window around
 * it are numbered again.
 */
import {
  assoc,
  type Change,
  changes,
  copied,
  dissoc,
  hashOf,
  type Index,
  indexed,
  lookup,
  spliced,
} from './keyedIndex.js'
import { isTable, TableId, type TableReader, vouch } from './loweredTable.js'

export type { Index }

// The rows: a persistent B-tree ordered by order key -------------------------

const FANOUT = 32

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

// Every node is frozen as it is made, with its arrays: a table never changes, and a check that
// trusts a table it read before trusts every node it shares. A write makes O(log n)
// nodes, so freezing costs what making them does.
const leafOf = (
  ords: ReadonlyArray<number>,
  keys: ReadonlyArray<unknown>,
  rows: ReadonlyArray<unknown>,
): Leaf =>
  Object.freeze({
    leaf: true,
    ords: Object.freeze(ords),
    keys: Object.freeze(keys),
    rows: Object.freeze(rows),
    size: ords.length,
  })

const EMPTY: Leaf = /* @__PURE__ */ leafOf([], [], [])

const minOf = (tree: Tree): number => (tree.leaf ? tree.ords[0]! : tree.mins[0]!)

const innerWith = (mins: ReadonlyArray<number>, kids: ReadonlyArray<Tree>, size: number): Inner =>
  Object.freeze({ leaf: false, mins: Object.freeze(mins), kids: Object.freeze(kids), size })

const innerOf = (kids: ReadonlyArray<Tree>): Inner => {
  let size = 0
  for (const kid of kids) size += kid.size
  return innerWith(kids.map(minOf), kids, size)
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

const bulk = (given: ReadonlyArray<unknown>, rowsGiven: ReadonlyArray<unknown>): Tree => {
  if (rowsGiven.length === 0) return EMPTY
  // Copied once: a caller's frozen array slices slowly (`copied`).
  const keys = copied(given)
  const rows = copied(rowsGiven)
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
  const kids = copied(tree.kids)
  kids[at] = updated(kids[at]!, ord, key, row)
  return innerWith(tree.mins, kids, tree.size)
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
    const next = copied(tree.ords)
    for (let i = Math.max(0, from); i < Math.min(tree.size, from + ords.length); i++)
      next[i] = ords[i - from]!
    return leafOf(next, tree.keys, tree.rows)
  }
  let base = 0
  const kids = copied(tree.kids).map(kid => {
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

// By index, here and over every node's arrays: V8 iterates a frozen array slowly (`copied`).
const pushRows = (tree: Tree, out: Array<unknown>): void => {
  if (tree.leaf) {
    for (let at = 0; at < tree.rows.length; at++) out.push(tree.rows[at])
    return
  }
  for (let at = 0; at < tree.kids.length; at++) pushRows(tree.kids[at]!, out)
}

// The table ------------------------------------------------------------------

export { isTable, TableId }

/** A table's index and rows, which a write gives for the caller to hold in its own kind of table. */
export type Parts = readonly [Index, Tree]

const madeParts = new WeakMap<Tree, Index>() // state: each tree this module made, with the index it made beside it; a table of the two is one this module vouches for; each dies with its tree

/** A table's index and tree, each read once, and whether this module made the two together. */
interface Source {
  readonly index: Index
  readonly tree: Tree
  readonly made: boolean
}

const sourceOf = (table: KeyedTable): Source => {
  const { index, tree } = table
  return { index, tree, made: madeParts.has(tree) && madeParts.get(tree) === index }
}

/**
 * `index` and `tree`, made here together from `from`'s parts, recorded so a
 * table holding both is vouched for only where `from`'s were made here too:
 * parts built by hand may hold nodes a caller keeps and changes, which a
 * write would share.
 */
const made = (from: Source | undefined, index: Index, tree: Tree): Parts => {
  if (from === undefined || from.made) madeParts.set(tree, index)
  return [index, tree]
}

const reader: TableReader = {
  rows: table => table.toArray(),
  // Wrapped: both are defined below.
  holds: (table, key, row) => holdsAt(table, key, row),
  since: (table, earlier) => rowsNotIn(table, earlier),
}

/**
 * Vouches for `table` (`loweredTable.ts`'s `readerOf`) where it is frozen and
 * holds an index and a tree this module made together. Only a constructor of
 * the exact class calls it, after freezing the table whole, so no subclass
 * can change what the table holds after it is vouched for.
 */
export const vouchIfMade = (table: KeyedTable): void => {
  if (
    Object.isFrozen(table) &&
    madeParts.has(table.tree) &&
    madeParts.get(table.tree) === table.index
  ) {
    vouch(table, reader)
  }
}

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
  ) {
    // A subclass (`Keyed`) freezes itself once its own fields are set, and vouches then.
    if (new.target === KeyedTable) {
      Object.freeze(this)
      vouchIfMade(this)
    }
  }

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
      this.#rows = Object.freeze(out) as ReadonlyArray<Row>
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
export const partsOf = (keys: ReadonlyArray<unknown>, rows: ReadonlyArray<unknown>): Parts =>
  made(undefined, indexed(keys), bulk(keys, rows))

/** The order key of the row whose key is `key`, or undefined where no row holds it. */
export const ordOf = (table: KeyedTable, key: unknown): number | undefined =>
  lookup(table.index, key)

/** The row at order key `ord`, one the table holds. */
export const rowAt = (table: KeyedTable, ord: number): unknown => {
  const leaf = leafAt(table.tree, ord)
  return leaf.rows[slotOf(leaf.ords, ord)]
}

/** Whether `table` holds a row stored under `key` at order key `ord`. */
const keyAtOrd = (table: KeyedTable, ord: number, key: unknown): boolean => {
  const leaf = leafAt(table.tree, ord)
  const slot = slotOf(leaf.ords, ord)
  return leaf.ords[slot] === ord && leaf.keys[slot] === key
}

/** Whether `table`'s index finds `row` itself by `key`. */
export const holdsAt = (table: KeyedTable, key: unknown, row: unknown): boolean => {
  const ord = ordOf(table, key)
  return ord !== undefined && rowAt(table, ord) === row
}

/**
 * The rows of `table` that are not rows of `earlier`, each with the key
 * `table` holds it by: each row of `table` unless `earlier` holds that same
 * object under the same key at the same order key. A subtree of `table` that
 * is a node of `earlier`'s tree holds rows of `earlier` only, so it is
 * skipped, and so is a node both indexes share; a write shares every node off
 * its path, so after one write this reads its paths and leaf, not the table.
 * A leaf it reads is compared with `earlier`'s place by place, so a row
 * `earlier` held there costs no lookup.
 *
 * Undefined where `table`'s index disagrees with what it changed: where it
 * does not find a new row at that row's place by its key (so no two rows
 * share a key), or where a row stays under a key at the place `earlier` held
 * it though the index has moved the key away or dropped it. So where
 * `earlier`'s index found each of its rows at its place by its key, so does
 * `table`'s: a write whose caller broke its precondition (a key held twice)
 * is not read as one row changed.
 */
export const rowsNotIn = (
  table: KeyedTable,
  earlier: KeyedTable,
): ReadonlyArray<readonly [unknown, unknown]> | undefined => {
  const fresh: Array<readonly [unknown, unknown]> = []
  const moved: Array<Change> = []
  changes(table.index, earlier.index, moved)
  for (const [key, now, then] of moved) {
    if (then !== undefined && then !== now && keyAtOrd(table, then, key)) return undefined
  }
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
  const visit = (node: Tree): boolean => {
    if (node.size === 0 || shared(node)) return true
    if (!node.leaf) {
      for (let at = 0; at < node.kids.length; at++) if (!visit(node.kids[at]!)) return false
      return true
    }
    // `earlier`'s leaf at this leaf's first place, read alongside it in order.
    let was = leafAt(earlier.tree, node.ords[0]!)
    let w = 0
    for (let at = 0; at < node.size; at++) {
      const here = node.ords[at]!
      while (w < was.size && was.ords[w]! < here) w++
      if (w === was.size) {
        was = leafAt(earlier.tree, here)
        w = slotOf(was.ords, here)
      }
      const key = node.keys[at]
      const row = node.rows[at]
      // A row is not new only where `earlier` held it at this place under this key; its key's
      // order key is then `earlier`'s unless `moved` names it, which was checked above.
      if (w < was.size && was.ords[w] === here && was.keys[w] === key && was.rows[w] === row) {
        continue
      }
      // The index finds this place by its key: of two places holding one key, it finds one only.
      if (ordOf(table, key) !== here) return false
      fresh.push([key, row])
    }
    return true
  }
  return visit(table.tree) ? fresh : undefined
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
): Parts => {
  const from = sourceOf(table)
  return made(
    from,
    key === was
      ? from.index
      : assoc(dissoc(from.index, hashOf(was), was, 0), hashOf(key), key, ord, 0),
    updated(from.tree, ord, key, row),
  )
}

/** The table without the row whose key is `key`, at order key `ord`. */
export const removedAt = (table: KeyedTable, ord: number, key: unknown): Parts => {
  const from = sourceOf(table)
  return made(from, dissoc(from.index, hashOf(key), key, 0), removed(from.tree, ord) ?? EMPTY)
}

const insertedInto = (from: Source, ord: number, key: unknown, row: unknown): Parts =>
  made(
    from,
    assoc(from.index, hashOf(key), key, ord, 0),
    rooted(inserted(from.tree, ord, key, row)),
  )

/** The table with `row`, of key `key` no row holds, placed at order key `ord`. */
export const insertedAtOrd = (table: KeyedTable, ord: number, key: unknown, row: unknown): Parts =>
  insertedInto(sourceOf(table), ord, key, row)

const appendedTo = (from: Source, key: unknown, row: unknown): Parts => {
  let node = from.tree
  while (!node.leaf) node = node.kids[node.kids.length - 1]!
  const ord = node.size === 0 ? 0 : node.ords[node.size - 1]! + 1
  return insertedInto(from, ord, key, row)
}

/** The table with `row`, of key `key` no row holds, after its last row: what a page's append needs, without renumbering. */
export const appended = (table: KeyedTable, key: unknown, row: unknown): Parts =>
  appendedTo(sourceOf(table), key, row)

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
  const from = sourceOf(table)
  const { tree } = from
  const { size } = tree
  if (index === size) return appendedTo(from, key, row)
  const after = ordAt(tree, index)
  const before = index > 0 ? ordAt(tree, index - 1) : undefined
  if (before === undefined || after - before >= 2 * minGap(before, after)) {
    const ord = before === undefined ? after - 1 : before + (after - before) / 2
    return insertedInto(from, ord, key, row)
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
    let rekeyed = from.index
    for (let i = lo; i < hi; i++) {
      const [leaf, at] = leafAtIndex(tree, i)
      const oldOrd = leaf.ords[at]!
      const held = leaf.keys[at]
      const nextOrd = existing[i - lo]!
      if (onRelabel !== undefined) onRelabel(held, oldOrd, nextOrd)
      rekeyed = assoc(rekeyed, hashOf(held), held, nextOrd, 0)
    }
    return made(
      from,
      assoc(rekeyed, hashOf(key), key, ord, 0),
      rooted(inserted(relabelled(tree, lo, existing), ord, key, row)),
    )
  }
}
