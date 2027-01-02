/**
 * The rows of a keyed table (`keyedTable.ts`): a persistent B-tree ordered by
 * each row's order key, holding the row and the key it is stored under. A
 * write makes the nodes on one path and shares the rest, so every older tree
 * stays as it was.
 *
 * A node made here is frozen, and keeps its arrays in private fields no
 * caller reaches, where this module reads them: so a tree never changes, and
 * a check that trusts a table it read before trusts every node it shares,
 * without freezing the arrays, which V8 reads several times slower once
 * frozen (`keyedIndex.ts`). A caller reads frozen copies (`ords`, `rows`, ...).
 * Its classes, frozen with their prototypes, make a node for this module
 * only, so no caller builds one through `node.constructor` around arrays it
 * keeps and changes. A node built by hand is read by its own properties; a
 * table holding one is never vouched for (`keyedTable.ts`'s `made`). A
 * step's writes and checks run it, so it calls built-ins only as
 * `platform.ts` captured them. It imports only its index's copying
 * helpers, the mark every table carries (`loweredTable.ts`) and the platform.
 */
import { copied, spliced } from './keyedIndex.js'
import { type MadeNode, setMadeNodeReader } from './loweredTable.js'
import { add, filled, freeze, listOf, max, min, type Scratch, scratch, sliced } from './platform.js'
import { sameValueZero } from './keyedIndex.js'

const FANOUT = 32

export interface Leaf {
  readonly leaf: true
  readonly ords: ReadonlyArray<number>
  readonly keys: ReadonlyArray<unknown>
  readonly rows: ReadonlyArray<unknown>
  readonly size: number
}

export interface Inner {
  readonly leaf: false
  /** A lower bound of each child's order keys: a key belongs to the last child whose bound it reaches. */
  readonly mins: ReadonlyArray<number>
  readonly kids: ReadonlyArray<Tree>
  readonly size: number
}

/** A table's rows, with their keys and order keys. */
export type Tree = Leaf | Inner

/** A frozen copy of `items` a caller may read and keep. */
const shown = <A>(items: ArrayLike<A>): ReadonlyArray<A> => freeze(listOf(items))

// The classes are made in a call marked pure, so a page that keeps no table keeps none of them;
// the call hands the lowered check its reading of a made node (`loweredTable.ts`'s `readMadeNode`).
const nodes = /* @__PURE__ */ (() => {
  let ordsOf!: (leaf: Leaf) => ArrayLike<number>
  let keysOf!: (leaf: Leaf) => ArrayLike<unknown>
  let rowsOf!: (leaf: Leaf) => ArrayLike<unknown>
  let minsOf!: (inner: Inner) => ArrayLike<number>
  let kidsOf!: (inner: Inner) => ArrayLike<Tree>
  // The rows, or the kids, of a node made here, as they are kept: read, never written.
  let madeLeaf!: (node: object) => MadeNode | undefined
  let madeInner!: (node: object) => MadeNode | undefined
  // Only this module holds it: a node built through `node.constructor` around arrays its caller
  // keeps would be read as one that never changes.
  const here: unique symbol = Symbol('made here')
  const mustBeHere = (token: symbol): void => {
    if (token !== here)
      throw new TypeError("[metakit] a keyed table's node is made only by its module")
  }

  class MadeLeaf implements Leaf {
    readonly leaf = true as const
    readonly size: number
    readonly #ords: ArrayLike<number>
    readonly #keys: ArrayLike<unknown>
    readonly #rows: ArrayLike<unknown>
    constructor(
      token: symbol,
      ords: ArrayLike<number>,
      keys: ArrayLike<unknown>,
      rows: ArrayLike<unknown>,
    ) {
      mustBeHere(token)
      this.#ords = ords
      this.#keys = keys
      this.#rows = rows
      this.size = ords.length
      freeze(this)
    }
    get ords(): ReadonlyArray<number> {
      return shown(this.#ords)
    }
    get keys(): ReadonlyArray<unknown> {
      return shown(this.#keys)
    }
    get rows(): ReadonlyArray<unknown> {
      return shown(this.#rows)
    }
    static {
      ordsOf = leaf => (#ords in leaf ? leaf.#ords : leaf.ords)
      keysOf = leaf => (#keys in leaf ? leaf.#keys : leaf.keys)
      rowsOf = leaf => (#rows in leaf ? leaf.#rows : leaf.rows)
      madeLeaf = node => (#rows in node ? { leaf: true, rows: node.#rows } : undefined)
    }
  }

  class MadeInner implements Inner {
    readonly leaf = false as const
    readonly #mins: ArrayLike<number>
    readonly #kids: ArrayLike<Tree>
    readonly size: number
    constructor(token: symbol, mins: ArrayLike<number>, kids: ArrayLike<Tree>, size: number) {
      mustBeHere(token)
      this.size = size
      this.#mins = mins
      this.#kids = kids
      freeze(this)
    }
    get mins(): ReadonlyArray<number> {
      return shown(this.#mins)
    }
    get kids(): ReadonlyArray<Tree> {
      return shown(this.#kids)
    }
    static {
      minsOf = inner => (#mins in inner ? inner.#mins : inner.mins)
      kidsOf = inner => (#kids in inner ? inner.#kids : inner.kids)
      madeInner = node => (#kids in node ? { leaf: false, kids: node.#kids } : undefined)
    }
  }

  freeze(MadeLeaf)
  freeze(MadeLeaf.prototype)
  freeze(MadeInner)
  freeze(MadeInner.prototype)
  setMadeNodeReader(node =>
    typeof node === 'object' && node !== null ? (madeLeaf(node) ?? madeInner(node)) : undefined,
  )
  return {
    ordsOf,
    keysOf,
    rowsOf,
    minsOf,
    kidsOf,
    leaf: (ords: ArrayLike<number>, keys: ArrayLike<unknown>, rows: ArrayLike<unknown>): Leaf =>
      new MadeLeaf(here, ords, keys, rows),
    inner: (mins: ArrayLike<number>, kids: ArrayLike<Tree>, size: number): Inner =>
      new MadeInner(here, mins, kids, size),
  }
})()

export const ordsOf = (leaf: Leaf): ArrayLike<number> => nodes.ordsOf(leaf)
export const keysOf = (leaf: Leaf): ArrayLike<unknown> => nodes.keysOf(leaf)
export const rowsOf = (leaf: Leaf): ArrayLike<unknown> => nodes.rowsOf(leaf)
const minsOf = (inner: Inner): ArrayLike<number> => nodes.minsOf(inner)
export const kidsOf = (inner: Inner): ArrayLike<Tree> => nodes.kidsOf(inner)

const leafOf = (
  ords: ArrayLike<number>,
  keys: ArrayLike<unknown>,
  rows: ArrayLike<unknown>,
): Leaf => nodes.leaf(ords, keys, rows)

export const EMPTY: Leaf = /* @__PURE__ */ leafOf([], [], [])

export const minOf = (tree: Tree): number => (tree.leaf ? ordsOf(tree)[0]! : minsOf(tree)[0]!)

const innerWith = (mins: ArrayLike<number>, kids: ArrayLike<Tree>, size: number): Inner =>
  nodes.inner(mins, kids, size)

const innerOf = (kids: ArrayLike<Tree>): Inner => {
  let size = 0
  // As long as `kids`, each place then written with its kid's least order key.
  const mins: Array<number> = listOf(kids) as Array<never>
  for (let at = 0; at < kids.length; at++) {
    size += kids[at]!.size
    mins[at] = minOf(kids[at]!)
  }
  return innerWith(mins, kids, size)
}

/** The items of `items` from `from` up to `to`, as a node keeps them. */
const part = <A>(items: ArrayLike<A>, from: number, to: number): Array<A> => sliced(items, from, to)

/** The child of `mins` an order key falls in. */
const childFor = (mins: ArrayLike<number>, ord: number): number => {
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
export const slotOf = (ords: ArrayLike<number>, ord: number): number => {
  let lo = 0
  let hi = ords.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ords[mid]! < ord) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The kid of `inner` an order key falls in. */
export const kidFor = (inner: Inner, ord: number): Tree =>
  kidsOf(inner)[childFor(minsOf(inner), ord)]!

/** The tree of `rows` in order, the i-th at order key i, stored under `given`'s i-th key. */
export const bulk = (given: ArrayLike<unknown>, rowsGiven: ArrayLike<unknown>): Tree => {
  if (rowsGiven.length === 0) return EMPTY
  let level = scratch<Tree>()
  for (let i = 0; i < rowsGiven.length; i += FANOUT) {
    const end = min(i + FANOUT, rowsGiven.length)
    const ords = filled(end - i, at => i + at)
    // Copied, so no node holds an array its caller keeps.
    add(level, leafOf(ords, part(given, i, end), part(rowsGiven, i, end)))
  }
  while (level.length > 1) {
    const next = scratch<Tree>()
    for (let i = 0; i < level.length; i += FANOUT) add(next, innerOf(part(level, i, i + FANOUT)))
    level = next
  }
  return level[0]!
}

export const leafAt = (tree: Tree, ord: number): Leaf => {
  let node = tree
  while (!node.leaf) node = kidFor(node, ord)
  return node
}

/** One item in a list of its own, as a node keeps it. */
const single = <A>(item: A): Array<A> => [item]

export const updated = (tree: Tree, ord: number, key: unknown, row: unknown): Tree => {
  if (tree.leaf) {
    const ords = ordsOf(tree)
    const was = keysOf(tree)
    const at = slotOf(ords, ord)
    const keys = sameValueZero(was[at], key) ? was : spliced(was, at, 1, single(key))
    return leafOf(ords, keys, spliced(rowsOf(tree), at, 1, single(row)))
  }
  const mins = minsOf(tree)
  const at = childFor(mins, ord)
  const kids = copied(kidsOf(tree))
  kids[at] = updated(kids[at]!, ord, key, row)
  return innerWith(mins, kids, tree.size)
}

/** `tree` with `row` at `ord`: one node, or two where it split. */
export const inserted = (tree: Tree, ord: number, key: unknown, row: unknown): ArrayLike<Tree> => {
  if (tree.leaf) {
    const at = slotOf(ordsOf(tree), ord)
    const ords = spliced(ordsOf(tree), at, 0, single(ord))
    const keys = spliced(keysOf(tree), at, 0, single(key))
    const rows = spliced(rowsOf(tree), at, 0, single(row))
    if (ords.length <= FANOUT) return single<Tree>(leafOf(ords, keys, rows))
    const half = ords.length >> 1
    return [
      leafOf(part(ords, 0, half), part(keys, 0, half), part(rows, 0, half)),
      leafOf(
        part(ords, half, ords.length),
        part(keys, half, keys.length),
        part(rows, half, rows.length),
      ),
    ]
  }
  const at = childFor(minsOf(tree), ord)
  const was = kidsOf(tree)
  const kids = spliced(was, at, 1, inserted(was[at]!, ord, key, row))
  if (kids.length <= FANOUT) return single<Tree>(innerOf(kids))
  const half = kids.length >> 1
  return [innerOf(part(kids, 0, half)), innerOf(part(kids, half, kids.length))]
}

/** `tree` without the row at `ord`, or undefined where nothing is left. A child left empty is dropped. */
export const removed = (tree: Tree, ord: number): Tree | undefined => {
  if (tree.leaf) {
    if (tree.size === 1) return undefined
    const at = slotOf(ordsOf(tree), ord)
    return leafOf(
      spliced(ordsOf(tree), at, 1),
      spliced(keysOf(tree), at, 1),
      spliced(rowsOf(tree), at, 1),
    )
  }
  const at = childFor(minsOf(tree), ord)
  const was = kidsOf(tree)
  const kid = removed(was[at]!, ord)
  const kids = kid === undefined ? spliced(was, at, 1) : spliced(was, at, 1, single(kid))
  return kids.length === 0 ? undefined : innerOf(kids)
}

/** A root with one child is that child, so the tree is no deeper than it needs to be. */
export const rooted = (parts: ArrayLike<Tree>): Tree => {
  let root = parts.length === 1 ? parts[0]! : innerOf(parts)
  while (!root.leaf && kidsOf(root).length === 1) root = kidsOf(root)[0]!
  return root
}

/** The leaf holding the row at `index` (one the tree holds), and the row's slot in it. */
export const leafAtIndex = (
  tree: Tree,
  index: number,
): { readonly leaf: Leaf; readonly at: number } => {
  let node = tree
  let rest = index
  while (!node.leaf) {
    const kids = kidsOf(node)
    let at = 0
    while (rest >= kids[at]!.size) rest -= kids[at++]!.size
    node = kids[at]!
  }
  return { leaf: node, at: rest }
}

export const ordAt = (tree: Tree, index: number): number => {
  const { leaf, at } = leafAtIndex(tree, index)
  return ordsOf(leaf)[at]!
}

/** `tree` with the rows from index `from` on (in this subtree) given the order keys `ords`, which keep their order. */
export const relabelled = (tree: Tree, from: number, ords: ArrayLike<number>): Tree => {
  if (tree.leaf) {
    const next = copied(ordsOf(tree))
    for (let i = max(0, from); i < min(tree.size, from + ords.length); i++)
      next[i] = ords[i - from]!
    return leafOf(next, keysOf(tree), rowsOf(tree))
  }
  let base = 0
  const was = kidsOf(tree)
  const kids = scratch<Tree>()
  for (let at = 0; at < was.length; at++) {
    const kid = was[at]!
    const start = base
    base += kid.size
    add(
      kids,
      start < from + ords.length && start + kid.size > from
        ? relabelled(kid, from - start, ords)
        : kid,
    )
  }
  return innerOf(kids)
}

/** Read a column in row order in a single walk. */
export const columnInto = (
  tree: Tree,
  out: Scratch<unknown>,
  column: (leaf: Leaf) => ArrayLike<unknown>,
): void => {
  if (tree.leaf) {
    const rows = column(tree)
    for (let at = 0; at < rows.length; at++) add(out, rows[at])
    return
  }
  const kids = kidsOf(tree)
  for (let at = 0; at < kids.length; at++) columnInto(kids[at]!, out, column)
}

/** The order key, the key and the row at `index`, one the table holds. */
export const entryAt = (
  table: { readonly tree: Tree },
  index: number,
): readonly [number, unknown, unknown] => {
  const { leaf, at } = leafAtIndex(table.tree, index)
  return [ordsOf(leaf)[at]!, keysOf(leaf)[at], rowsOf(leaf)[at]]
}

/** The number of rows before the one at order key `ord`. */
export const rankOf = (table: { readonly tree: Tree }, ord: number): number => {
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

/** Whether `table` holds a row stored under `key` at order key `ord`. */
export const keyAtOrd = (table: { readonly tree: Tree }, ord: number, key: unknown): boolean => {
  const leaf = leafAt(table.tree, ord)
  const ords = ordsOf(leaf)
  const slot = slotOf(ords, ord)
  return ords[slot] === ord && sameValueZero(keysOf(leaf)[slot], key)
}

/**
 * Whether a leaf holds one order key and one key per row. A write given an
 * order key no row holds may leave it otherwise (`updated` past its last
 * row), and a reader of its order keys would miss a row.
 */
export const wellFormed = (node: Tree): boolean => {
  if (!node.leaf) return true
  const size = ordsOf(node).length
  return keysOf(node).length === size && rowsOf(node).length === size
}
