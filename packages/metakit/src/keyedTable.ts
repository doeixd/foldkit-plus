/**
 * A persistent index maps row keys to positions in an ordered tree. Edits
 * copy only the paths they touch. If adjacent positions have no number
 * between them, insertion renumbers a window around the new row.
 *
 * The lowered page and interpreter share this table. A check can reuse a
 * frozen table only when its maker registered the index and tree together.
 * Use the captured platform functions because a step calls this code.
 * Callers normalize keys and check the write's preconditions.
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
  relabelled,
  removed,
  rooted,
  columnInto,
  rowsOf,
  slotOf,
  type Tree,
  updated,
} from './keyedTree.js'
import { isRefusal } from './loweredRefusal.js'
import { duplicate, keysOf as keysOfRows, tableRowKey } from './loweredKey.js'
import type { StructuredKey } from './keySelection.js'
import { isTable, readerOf, TableId, type TableReader, vouch } from './loweredTable.js'
import { add, facts, filled, freeze, hasOwn, isFrozen, max, min, scratch } from './platform.js'

export type { Index, Tree }

/** The smallest gap between two order keys near `a` and `b` left to halve: about thirty halvings above a double's precision there. */
const minGap = (a: number, b: number): number => max(1, a < 0 ? -a : a, b < 0 ? -b : b) * 2 ** -30

export { isTable, TableId }

/** A table's index and rows, which a write gives for the caller to hold in its own kind of table. */
export type Parts = readonly [Index, Tree]

const madeParts = /* @__PURE__ */ facts<Tree, Index | 'none'>() // state: each tree this module made, with the index it made beside it ('none' for no index); a table of the two is one this module vouches for; each dies with its tree

/** A table's index and tree, each read once, and whether this module made the two together. */
interface Source {
  readonly index: Index
  readonly tree: Tree
  readonly made: boolean
}

/** Whether this module made `tree` with `index` beside it. */
const madeTogether = (tree: Tree, index: Index): boolean =>
  madeParts.get(tree) === (index === undefined ? 'none' : index)

const sourceOf = (table: KeyedTable): Source => {
  const { index, tree } = table
  return { index, tree, made: madeTogether(tree, index) }
}

/**
 * `index` and `tree`, made here together from `from`'s parts, recorded so a
 * table holding both is vouched for only where `from`'s were made here too:
 * parts built by hand may hold nodes a caller keeps and changes, which a
 * write would share.
 */
const made = (from: Source | undefined, index: Index, tree: Tree): Parts => {
  if (from === undefined || from.made) madeParts.set(tree, index === undefined ? 'none' : index)
  return [index, tree]
}

type AttachedReader = Extract<TableReader, { readonly kind: 'selector' | 'entries' }>
const isReader = (key: StructuredKey | AttachedReader | undefined): key is AttachedReader =>
  key !== undefined && hasOwn(key, 'kind')

/** A public constructor cannot establish the provenance of an index. */
export const tableFromParts = <Row = unknown, K extends string = string>(
  field: K,
  index: Index,
  tree: Tree,
  key?: StructuredKey | AttachedReader,
): KeyedTable<Row, K> => {
  const attached = isReader(key)
  const table = new KeyedTable<Row, K>(field, index, tree, attached ? undefined : key)
  vouchIfMade(table, attached ? key : tableReader)
  return table
}

/** Preserve the selector on edits that share the original table's index. */
export const tableOf = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  parts: Parts,
): KeyedTable<Row, K> => {
  const reader = readerOf(table)
  const key = reader?.kind === 'selector' || reader?.kind === 'entries' ? reader : table.structured
  return tableFromParts(table.keyField, parts[0], parts[1], key)
}

/** The key a derived index assigns a new row. */
export const indexedRowKey = (table: KeyedTable, row: unknown): unknown => {
  const reader = readerOf(table)!
  return reader.kind === 'selector' ? reader.keyOf(row) : tableRowKey(row, table)
}

/** Frozen because checks call its functions. */
export const tableReader: TableReader = /* @__PURE__ */ freeze({
  kind: 'table',
  isRefusal,
  append: (table: KeyedTable, row: unknown) => {
    const key = indexedRowKey(table, row)
    if (ordOf(table, key) !== undefined) throw duplicate(table.keyField, key)
    return tableOf(table, appended(table, key, row))
  },
  rowAtIndex: (table: KeyedTable, index: number) => entryAt(table, index)[2],
  rows: (table: KeyedTable) => table.toArray(), // frozen method
  // Wrapped: these are defined below.
  held: (table: KeyedTable, keyOf: (row: unknown) => unknown) => heldInOrder(table, keyOf),
  since: (table: KeyedTable, earlier: KeyedTable) => rowsNotIn(table, earlier),
  replace: (table: KeyedTable, key: unknown, row: unknown) => {
    const ord = ordOf(table, key)
    return ord === undefined ? undefined : tableOf(table, replacedAt(table, ord, key, key, row))
  },
  rebuild: (table: KeyedTable, rows: ReadonlyArray<unknown>) => tableOfRows(table, rows),
})

/** Called by exact-class makers only, after freezing the table and checking its parts together. */
export const vouchIfMade = (table: KeyedTable, reader: TableReader = tableReader): void => {
  if (isFrozen(table) && madeTogether(table.tree, table.index)) vouch(table, reader)
}

let sealed = false // state: set once the first table freezes the class's prototype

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
    // Its methods are the table module's own: no holder of a table may replace one a check calls,
    // nor change the class it reaches as `constructor`.
    if (!sealed) sealed = isFrozen(freeze(KeyedTable.prototype)) && isFrozen(freeze(KeyedTable))
    if (new.target === KeyedTable) freeze(this)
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
      const read = scratch<unknown>()
      columnInto(this.tree, read, rowsOf)
      // cast: the tree holds this table's rows, which are `Row`s
      this.#rows = freeze(filled(read.length, at => read[at])) as ReadonlyArray<Row>
    }
    return this.#rows
  }

  // frozen method: a caller's own iteration of the rows, which no check runs
  [Symbol.iterator](): Iterator<Row> {
    return this.toArray()[Symbol.iterator]() // frozen method
  }

  toJSON(): unknown {
    return this.toArray()
  }
}

/**
 * The table of `rows` keyed as `by` reads each row's key: the one way a plain
 * table is made from rows, so no table holds a row under a key the row does
 * not hold. Throws the refusal of a key no row may hold, or two rows hold.
 */
export const tableOfRows = (
  by: Pick<KeyedTable, 'keyField' | 'structured'>,
  rows: ReadonlyArray<unknown>,
): KeyedTable => {
  const { keyField, structured } = by
  const source = { keyField, structured }
  return tableBy(keyField, rows, row => tableRowKey(row, source), structured)
}

/** An array index can yield a different row the next time. Index exactly the rows the tree stores. */
export const tableBy = <Row, K extends string>(
  field: K,
  rows: ReadonlyArray<Row>,
  keyOf: (row: unknown) => unknown,
  key?: StructuredKey | AttachedReader,
): KeyedTable<Row, K> => {
  const held = filled(rows.length, at => rows[at])
  const keys = keysOfRows(field, held, keyOf)
  const parts = partsOf(keys, held)
  return tableFromParts(field, parts[0], parts[1], key)
}

/** The parts of a table holding `rows` in order, whose `keys` (one per row) are distinct. */
export const partsOf = (keys: ArrayLike<unknown>, rows: ArrayLike<unknown>): Parts =>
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

/**
 * Whether a leaf holds one order key and one key per row. A write given an
 * order key no row holds may leave it otherwise (`updated` past its last
 * row), and a reader of its order keys would miss a row.
 */
const wellFormed = (node: Tree): boolean => {
  if (!node.leaf) return true
  const size = ordsOf(node).length
  return keysOf(node).length === size && rowsOf(node).length === size
}

/**
 * Whether every row of `table` is stored, in order keys that strictly
 * increase through its tree, under the key `keyOf` reads from it, and its
 * index finds each such key at that row's order key: so no two places hold
 * one key or one order key, and a later write's rows can be read by place
 * (`rowsNotIn`). It reads every row.
 */
const heldInOrder = (table: KeyedTable, keyOf: (row: unknown) => unknown): boolean => {
  let last = -Infinity
  const visit = (node: Tree): boolean => {
    if (!wellFormed(node)) return false
    if (!node.leaf) {
      const kids = kidsOf(node)
      for (let at = 0; at < kids.length; at++) if (!visit(kids[at]!)) return false
      return true
    }
    const ords = ordsOf(node)
    const keys = keysOf(node)
    const rows = rowsOf(node)
    for (let at = 0; at < ords.length; at++) {
      const ord = ords[at]!
      // Written so NaN fails too.
      if (!(ord > last)) return false
      const key = keyOf(rows[at])
      if (keys[at] !== key || ordOf(table, key) !== ord) return false
      last = ord
    }
    return true
  }
  return visit(table.tree)
}

/**
 * The rows of `table` that are not rows of `earlier`, each with the key
 * `table` holds it by: each row of `table` unless `earlier` holds that same
 * object under the same key at the same order key. A subtree of `table` that
 * is a node of `earlier`'s tree holds rows of `earlier` only, so it is
 * skipped, and so is a node both indexes share; a write shares every node off
 * its path, so after one write this reads its paths and leaf, not the table.
 * A leaf it reads is compared with `earlier`'s place by place, so a row
 * `earlier` held there costs no lookup; the order keys of both strictly
 * increase, so each place of `earlier` is matched once.
 *
 * `earlier`'s rows are held in order (`heldInOrder`, or a table this showed
 * so of). Undefined where `table`'s are not, read where it differs: a leaf it
 * reads holds other than one order key and key per row, or its order keys
 * do not strictly increase from those of the leaves read before it (so no
 * two places share one); where its index does not find a new row at that
 * row's place by its key (so no two rows share a key); or where a row stays
 * under a key at the place `earlier` held it though the index has moved the
 * key away or dropped it. A write whose caller broke its precondition (a key
 * held twice, an order key held already) is not read as one row changed. A
 * leaf it skips is `earlier`'s and stays in order beside the leaves it
 * reads: a write places an order key in the leaf its tree routes it to, and
 * never reorders a node's kids.
 */
export const rowsNotIn = (
  table: KeyedTable,
  earlier: KeyedTable,
): ArrayLike<readonly [unknown, unknown]> | undefined => {
  const fresh = scratch<readonly [unknown, unknown]>()
  const moved = scratch<Change>()
  changes(table.index, earlier.index, moved)
  for (let at = 0; at < moved.length; at++) {
    const { key, now, then } = moved[at]!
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
  // The last order key of the leaves read so far, which the next leaf read must start above.
  let end = -Infinity
  const visit = (node: Tree): boolean => {
    if (node.size > 0 && shared(node)) return true
    if (!wellFormed(node)) return false
    if (node.size === 0) return true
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
      // Written so NaN fails too.
      if (!(here > end)) return false
      end = here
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
      add(fresh, [key, row] as const)
    }
    return true
  }
  return visit(table.tree) ? fresh : undefined
}

/** The order key, the key and the row at `index`, one the table holds. */
export const entryAt = (table: KeyedTable, index: number): readonly [number, unknown, unknown] => {
  const { leaf, at } = leafAtIndex(table.tree, index)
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
    const lo = max(0, index - reach)
    const hi = min(size, index + reach)
    const count = hi - lo + 1
    // Outside the window: the order keys of the rows beside it, or room past either end.
    const lower = lo > 0 ? ordAt(tree, lo - 1) : ordAt(tree, 0) - count - 1
    const upper = hi < size ? ordAt(tree, hi) : ordAt(tree, size - 1) + count + 1
    const gap = (upper - lower) / (count + 1)
    if (gap < minGap(lower, upper) && (lo > 0 || hi < size)) continue
    // The window's order keys, evenly spaced: the new row's at its place, the rest in order beside it.
    const ord = lower + gap * (index - lo + 1)
    const existing = scratch<number>()
    for (let i = 0; i < count; i++) if (i !== index - lo) add(existing, lower + gap * (i + 1))
    let rekeyed = from.index
    for (let i = lo; i < hi; i++) {
      const { leaf, at } = leafAtIndex(tree, i)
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
