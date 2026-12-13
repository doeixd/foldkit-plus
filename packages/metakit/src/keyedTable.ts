/**
 * The table a keyed list is held in, on a page and in the interpreter alike:
 * an index from each row's key to a number that says where the row sits (its
 * order key, `keyedIndex.ts`), and the rows in a persistent tree ordered by
 * that number (`keyedTree.ts`). Finding, replacing, adding or dropping one row
 * costs O(log n) and copies no other row, and a table never changes: a write
 * gives a new one sharing the rest, so every older table stays as it was.
 * Every node of its tree and index is frozen when made and keeps its arrays
 * where no caller reaches them, and a table this module made from parts it
 * made together is vouched for (`loweredTable.ts`'s `readerOf`): the only
 * tables a check that read one before may trust again.
 *
 * It imports only its index, its tree and the mark every table carries (`loweredTable.ts`), so a page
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
  dissoc,
  hashOf,
  type Index,
  indexed,
  lookup,
} from './keyedIndex.js'
import {
  bulk,
  childFor,
  EMPTY,
  inserted,
  keysOf,
  kidFor,
  kidsOf,
  leafAt,
  leafAtIndex,
  minOf,
  minsOf,
  ordAt,
  ordsOf,
  pushRows,
  relabelled,
  removed,
  rooted,
  rowsOf,
  slotOf,
  type Tree,
  updated,
} from './keyedTree.js'
import { isTable, TableId, type TableReader, vouch } from './loweredTable.js'

export type { Index, Tree }

/** The smallest gap between two order keys near `a` and `b` left to halve: about thirty halvings above a double's precision there. */
const minGap = (a: number, b: number): number => Math.max(1, Math.abs(a), Math.abs(b)) * 2 ** -30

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
  return rowsOf(leaf)[slotOf(ordsOf(leaf), ord)]
}

/** Whether `table` holds a row stored under `key` at order key `ord`. */
const keyAtOrd = (table: KeyedTable, ord: number, key: unknown): boolean => {
  const leaf = leafAt(table.tree, ord)
  const ords = ordsOf(leaf)
  const slot = slotOf(ords, ord)
  return ords[slot] === ord && keysOf(leaf)[slot] === key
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
      at = kidFor(at, ord)
    }
  }
  const visit = (node: Tree): boolean => {
    if (node.size === 0 || shared(node)) return true
    if (!node.leaf) {
      const kids = kidsOf(node)
      for (let at = 0; at < kids.length; at++) if (!visit(kids[at]!)) return false
      return true
    }
    const ords = ordsOf(node)
    const keys = keysOf(node)
    const rows = rowsOf(node)
    // `earlier`'s leaf at this leaf's first place, read alongside it in order.
    let was = leafAt(earlier.tree, ords[0]!)
    let wasOrds = ordsOf(was)
    let w = 0
    for (let at = 0; at < ords.length; at++) {
      const here = ords[at]!
      while (w < wasOrds.length && wasOrds[w]! < here) w++
      if (w === wasOrds.length) {
        was = leafAt(earlier.tree, here)
        wasOrds = ordsOf(was)
        w = slotOf(wasOrds, here)
      }
      const key = keys[at]
      const row = rows[at]
      // A row is not new only where `earlier` held it at this place under this key; its key's
      // order key is then `earlier`'s unless `moved` names it, which was checked above.
      if (
        w < wasOrds.length &&
        wasOrds[w] === here &&
        keysOf(was)[w] === key &&
        rowsOf(was)[w] === row
      ) {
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
  return [ordsOf(leaf)[at]!, keysOf(leaf)[at], rowsOf(leaf)[at]]
}

/** The number of rows before the one at order key `ord`. */
export const rankOf = (table: KeyedTable, ord: number): number => {
  let node = table.tree
  let rank = 0
  while (!node.leaf) {
    const kids = kidsOf(node)
    const at = childFor(minsOf(node), ord)
    for (let i = 0; i < at; i++) rank += kids[i]!.size
    node = kids[at]!
  }
  return rank + slotOf(ordsOf(node), ord)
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
  while (!node.leaf) {
    const kids = kidsOf(node)
    node = kids[kids.length - 1]!
  }
  const ord = node.size === 0 ? 0 : ordsOf(node)[node.size - 1]! + 1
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
      const oldOrd = ordsOf(leaf)[at]!
      const held = keysOf(leaf)[at]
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
