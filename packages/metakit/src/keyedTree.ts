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
import { add, filled, freeze, max, min, scratch } from './platform.js'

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
const shown = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
  freeze(filled(items.length, at => items[at]!))

// The classes are made in a call marked pure, so a page that keeps no table keeps none of them;
// the call hands the lowered check its reading of a made node (`loweredTable.ts`'s `readMadeNode`).
const nodes = /* @__PURE__ */ (() => {
  let ordsOf!: (leaf: Leaf) => ReadonlyArray<number>
  let keysOf!: (leaf: Leaf) => ReadonlyArray<unknown>
  let rowsOf!: (leaf: Leaf) => ReadonlyArray<unknown>
  let minsOf!: (inner: Inner) => ReadonlyArray<number>
  let kidsOf!: (inner: Inner) => ReadonlyArray<Tree>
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
    readonly #ords: ReadonlyArray<number>
    readonly #keys: ReadonlyArray<unknown>
    readonly #rows: ReadonlyArray<unknown>
    constructor(
      token: symbol,
      ords: ReadonlyArray<number>,
      keys: ReadonlyArray<unknown>,
      rows: ReadonlyArray<unknown>,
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
    readonly #mins: ReadonlyArray<number>
    readonly #kids: ReadonlyArray<Tree>
    readonly size: number
    constructor(
      token: symbol,
      mins: ReadonlyArray<number>,
      kids: ReadonlyArray<Tree>,
      size: number,
    ) {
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
    leaf: (
      ords: ReadonlyArray<number>,
      keys: ReadonlyArray<unknown>,
      rows: ReadonlyArray<unknown>,
    ): Leaf => new MadeLeaf(here, ords, keys, rows),
    inner: (mins: ReadonlyArray<number>, kids: ReadonlyArray<Tree>, size: number): Inner =>
      new MadeInner(here, mins, kids, size),
  }
})()

export const ordsOf = (leaf: Leaf): ReadonlyArray<number> => nodes.ordsOf(leaf)
export const keysOf = (leaf: Leaf): ReadonlyArray<unknown> => nodes.keysOf(leaf)
export const rowsOf = (leaf: Leaf): ReadonlyArray<unknown> => nodes.rowsOf(leaf)
export const minsOf = (inner: Inner): ReadonlyArray<number> => nodes.minsOf(inner)
export const kidsOf = (inner: Inner): ReadonlyArray<Tree> => nodes.kidsOf(inner)

const leafOf = (
  ords: ReadonlyArray<number>,
  keys: ReadonlyArray<unknown>,
  rows: ReadonlyArray<unknown>,
): Leaf => nodes.leaf(ords, keys, rows)

export const EMPTY: Leaf = /* @__PURE__ */ leafOf(scratch(), scratch(), scratch())

export const minOf = (tree: Tree): number => (tree.leaf ? ordsOf(tree)[0]! : minsOf(tree)[0]!)

const innerWith = (mins: ReadonlyArray<number>, kids: ReadonlyArray<Tree>, size: number): Inner =>
  nodes.inner(mins, kids, size)

const innerOf = (kids: ReadonlyArray<Tree>): Inner => {
  let size = 0
  const mins = scratch<number>()
  for (let at = 0; at < kids.length; at++) {
    size += kids[at]!.size
    add(mins, minOf(kids[at]!))
  }
  return innerWith(mins, kids, size)
}

/** The items of `items` from `from` up to `to`, as a node keeps them. */
const part = <A>(items: ReadonlyArray<A>, from: number, to: number): Array<A> => {
  const out = scratch<A>()
  for (let at = from, end = min(to, items.length); at < end; at++) add(out, items[at]!)
  return out
}

/** The child of `mins` an order key falls in. */
export const childFor = (mins: ReadonlyArray<number>, ord: number): number => {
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
export const slotOf = (ords: ReadonlyArray<number>, ord: number): number => {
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
export const bulk = (given: ReadonlyArray<unknown>, rowsGiven: ReadonlyArray<unknown>): Tree => {
  if (rowsGiven.length === 0) return EMPTY
  let level = scratch<Tree>()
  for (let i = 0; i < rowsGiven.length; i += FANOUT) {
    const end = min(i + FANOUT, rowsGiven.length)
    const ords = scratch<number>()
    for (let ord = i; ord < end; ord++) add(ords, ord)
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
const single = <A>(item: A): Array<A> => {
  const out = scratch<A>()
  add(out, item)
  return out
}

export const updated = (tree: Tree, ord: number, key: unknown, row: unknown): Tree => {
  if (tree.leaf) {
    const ords = ordsOf(tree)
    const was = keysOf(tree)
    const at = slotOf(ords, ord)
    const keys = was[at] === key ? was : spliced(was, at, 1, single(key))
    return leafOf(ords, keys, spliced(rowsOf(tree), at, 1, single(row)))
  }
  const mins = minsOf(tree)
  const at = childFor(mins, ord)
  const kids = copied(kidsOf(tree))
  kids[at] = updated(kids[at]!, ord, key, row)
  return innerWith(mins, kids, tree.size)
}

/** `tree` with `row` at `ord`: one node, or two where it split. */
export const inserted = (
  tree: Tree,
  ord: number,
  key: unknown,
  row: unknown,
): ReadonlyArray<Tree> => {
  if (tree.leaf) {
    const at = slotOf(ordsOf(tree), ord)
    const ords = spliced(ordsOf(tree), at, 0, single(ord))
    const keys = spliced(keysOf(tree), at, 0, single(key))
    const rows = spliced(rowsOf(tree), at, 0, single(row))
    if (ords.length <= FANOUT) return single<Tree>(leafOf(ords, keys, rows))
    const half = ords.length >> 1
    const out = scratch<Tree>()
    add(out, leafOf(part(ords, 0, half), part(keys, 0, half), part(rows, 0, half)))
    add(
      out,
      leafOf(
        part(ords, half, ords.length),
        part(keys, half, keys.length),
        part(rows, half, rows.length),
      ),
    )
    return out
  }
  const at = childFor(minsOf(tree), ord)
  const was = kidsOf(tree)
  const kids = spliced(was, at, 1, inserted(was[at]!, ord, key, row))
  if (kids.length <= FANOUT) return single<Tree>(innerOf(kids))
  const half = kids.length >> 1
  const out = scratch<Tree>()
  add(out, innerOf(part(kids, 0, half)))
  add(out, innerOf(part(kids, half, kids.length)))
  return out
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
export const rooted = (parts: ReadonlyArray<Tree>): Tree => {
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
export const relabelled = (tree: Tree, from: number, ords: ReadonlyArray<number>): Tree => {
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

/** The rows of `tree` in order, appended to `out`, a list `scratch` made. */
export const rowsInto = (tree: Tree, out: Array<unknown>): void => {
  if (tree.leaf) {
    const rows = rowsOf(tree)
    for (let at = 0; at < rows.length; at++) add(out, rows[at])
    return
  }
  const kids = kidsOf(tree)
  for (let at = 0; at < kids.length; at++) rowsInto(kids[at]!, out)
}
