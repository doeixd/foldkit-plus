/**
 * A list whose rows are found by a key, held the way a database holds a
 * table with a primary key: an index from each row's key to a number that
 * says where the row sits (its order key), and the rows in a persistent tree
 * ordered by that number. Finding, replacing, adding or dropping one row
 * costs O(log n) and copies no other row, where an array copies them all.
 *
 * Every reader still reads it as the list of its rows in order: its JSON and
 * its `Hash` are the array's, and two lists of the same rows in the same order
 * are `Equal`, whatever history built them. Where an order key would fall
 * between two that leave no number between them (after about fifty insertions
 * at one place), every row is numbered again, once, in O(n).
 */
import { Equal, Hash, HashMap, Inspectable, Option, Pipeable, Predicate } from 'effect'
import type { Schema } from 'effect'
import { pinOf, type Pin } from './keyedPin.js'
import { illTyped, Refusal } from './nodeOps.js'
import type { Rows } from './nodeTree.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'
import { HeldListId, readable, type HeldList } from './pathStore.js'

/** Phantom symbol carrying the declared key field name on a keyed list's type. */
export declare const KeyedBy: unique symbol

/**
 * What a reader of an expression sees of a list declared with `Arr.keyed`:
 * its rows in order, with the declared key field `K` in the type. A path to
 * the list is typed so; the state holds a `Keyed<E, K>`.
 *
 * The brand property is optional so a plain array remains assignable where an
 * expression of the list is expected.
 */
export type KeyedArray<E, K extends string = string> = ReadonlyArray<E> & {
  readonly [KeyedBy]?: K
}

const FANOUT = 32

interface Leaf {
  readonly leaf: true
  readonly ords: ReadonlyArray<number>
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

type Tree = Leaf | Inner

const leafOf = (ords: ReadonlyArray<number>, rows: ReadonlyArray<unknown>): Leaf => ({
  leaf: true,
  ords,
  rows,
  size: ords.length,
})

const EMPTY: Leaf = /* @__PURE__ */ leafOf([], [])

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

const bulk = (ords: ReadonlyArray<number>, rows: ReadonlyArray<unknown>): Tree => {
  if (ords.length === 0) return EMPTY
  let level: Array<Tree> = []
  for (let i = 0; i < ords.length; i += FANOUT)
    level.push(leafOf(ords.slice(i, i + FANOUT), rows.slice(i, i + FANOUT)))
  while (level.length > 1) {
    const next: Array<Tree> = []
    for (let i = 0; i < level.length; i += FANOUT) next.push(innerOf(level.slice(i, i + FANOUT)))
    level = next
  }
  return level[0]!
}

const rowAt = (tree: Tree, ord: number): unknown => {
  let node = tree
  while (!node.leaf) node = node.kids[childFor(node.mins, ord)]!
  return node.rows[slotOf(node.ords, ord)]
}

const updated = (tree: Tree, ord: number, row: unknown): Tree => {
  if (tree.leaf) {
    const rows = tree.rows.slice()
    rows[slotOf(tree.ords, ord)] = row
    return leafOf(tree.ords, rows)
  }
  const at = childFor(tree.mins, ord)
  const kids = tree.kids.slice()
  kids[at] = updated(kids[at]!, ord, row)
  return { leaf: false, mins: tree.mins, kids, size: tree.size }
}

/** `tree` with `row` at `ord`: one node, or two where it split. */
const inserted = (tree: Tree, ord: number, row: unknown): ReadonlyArray<Tree> => {
  if (tree.leaf) {
    const at = slotOf(tree.ords, ord)
    const ords = [...tree.ords.slice(0, at), ord, ...tree.ords.slice(at)]
    const rows = [...tree.rows.slice(0, at), row, ...tree.rows.slice(at)]
    if (ords.length <= FANOUT) return [leafOf(ords, rows)]
    const half = ords.length >> 1
    return [
      leafOf(ords.slice(0, half), rows.slice(0, half)),
      leafOf(ords.slice(half), rows.slice(half)),
    ]
  }
  const at = childFor(tree.mins, ord)
  const kids = [
    ...tree.kids.slice(0, at),
    ...inserted(tree.kids[at]!, ord, row),
    ...tree.kids.slice(at + 1),
  ]
  if (kids.length <= FANOUT) return [innerOf(kids)]
  const half = kids.length >> 1
  return [innerOf(kids.slice(0, half)), innerOf(kids.slice(half))]
}

/** `tree` without the row at `ord`, or none where nothing is left. A child left empty is dropped. */
const removed = (tree: Tree, ord: number): Option.Option<Tree> => {
  if (tree.leaf) {
    const at = slotOf(tree.ords, ord)
    if (tree.ords.length === 1) return Option.none()
    return Option.some(
      leafOf(
        [...tree.ords.slice(0, at), ...tree.ords.slice(at + 1)],
        [...tree.rows.slice(0, at), ...tree.rows.slice(at + 1)],
      ),
    )
  }
  const at = childFor(tree.mins, ord)
  const kid = removed(tree.kids[at]!, ord)
  const kids = Option.match(kid, {
    onNone: () => [...tree.kids.slice(0, at), ...tree.kids.slice(at + 1)],
    onSome: next => [...tree.kids.slice(0, at), next, ...tree.kids.slice(at + 1)],
  })
  return kids.length === 0 ? Option.none() : Option.some(innerOf(kids))
}

/** A root with one child is that child, so the tree is no deeper than it needs to be. */
const rooted = (parts: ReadonlyArray<Tree>): Tree => {
  let root = parts.length === 1 ? parts[0]! : innerOf(parts)
  while (!root.leaf && root.kids.length === 1) root = root.kids[0]!
  return root
}

/** The order key and the row at `index` (one the tree holds), found by the children's sizes. */
const entryAt = (tree: Tree, index: number): readonly [number, unknown] => {
  let node = tree
  let rest = index
  while (!node.leaf) {
    let at = 0
    while (rest >= node.kids[at]!.size) rest -= node.kids[at++]!.size
    node = node.kids[at]!
  }
  return [node.ords[rest]!, node.rows[rest]]
}

/** The number of rows before the one at `ord`. */
const rankOf = (tree: Tree, ord: number): number => {
  let node = tree
  let rank = 0
  while (!node.leaf) {
    const at = childFor(node.mins, ord)
    for (let i = 0; i < at; i++) rank += node.kids[i]!.size
    node = node.kids[at]!
  }
  return rank + slotOf(node.ords, ord)
}

/** `tree` with the rows from index `from` on (in this subtree) given the order keys `ords`, which keep their order. */
const relabelled = (tree: Tree, from: number, ords: ReadonlyArray<number>): Tree => {
  if (tree.leaf) {
    const next = tree.ords.slice()
    for (let i = Math.max(0, from); i < Math.min(tree.size, from + ords.length); i++)
      next[i] = ords[i - from]!
    return leafOf(next, tree.rows)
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

/**
 * A row's key as the index holds it, as `eq.is` compares it: text
 * well-formed, -0 as 0, an `Option` as its value or null. Refused where
 * `eq.is` refuses (NaN, text holding a NUL) and for a value that is no scalar.
 */
const keyFrom = (raw: unknown): unknown => {
  const value = readable(raw)
  if (value === undefined || value === null) return null
  const refused = refusedForEquality('keyed', value)
  if (refused !== undefined) return refused
  if (typeof value === 'string') return wellFormed(value)
  if (typeof value === 'number') return value + 0
  if (typeof value === 'boolean') return value
  return illTyped('keyed', 'a scalar key', value)
}

const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    typeof row === 'object' && row !== null && Object.hasOwn(row, field)
      ? (row as Readonly<Record<string, unknown>>)[field]
      : undefined,
  )

const duplicate = (field: string, key: unknown): Refusal =>
  new Refusal({
    reason: 'duplicate-key',
    at: 'keyed',
    detail: `two rows would hold the key ${typeof key === 'string' ? JSON.stringify(key) : String(key)} on field "${field}"`,
  })

const notARow = (row: unknown): Refusal => illTyped('keyed', 'a record', row)

/** A list whose rows are found by the field `K`: see the module's documentation. */
export class Keyed<out Row, out K extends string = string>
  implements HeldList, Iterable<Row>, Equal.Equal, Pipeable.Pipeable, Inspectable.Inspectable
{
  readonly [HeldListId] = true as const
  // state: the rows as an array, made the first time a reader asks; a value never changes, so neither does it.
  #rows: ReadonlyArray<Row> | undefined

  /** Made by `keyedEmpty` and `keyedFromRows`; the public entry exports the type alone. */
  constructor(
    /** The field each row is found by. */
    readonly keyField: K,
    private readonly index: HashMap.HashMap<unknown, number>,
    private readonly tree: Tree,
  ) {}

  get size(): number {
    return this.tree.size
  }

  /** The row count under the name Effect's length checks read, so `Schema.isMaxLength` bounds a keyed list. */
  get length(): number {
    return this.tree.size
  }

  toArray(): ReadonlyArray<Row> {
    if (this.#rows === undefined) {
      const out: Array<unknown> = []
      pushRows(this.tree, out)
      // cast: the tree holds this list's rows, which are `Row`s
      this.#rows = out as ReadonlyArray<Row>
    }
    return this.#rows
  }

  [Symbol.iterator](): Iterator<Row> {
    return this.toArray()[Symbol.iterator]()
  }

  at(index: number): Option.Option<Row> {
    // cast: the tree holds this list's rows, which are `Row`s
    return Number.isInteger(index) && index >= 0 && index < this.size
      ? Option.some(entryAt(this.tree, index)[1] as Row)
      : Option.none()
  }

  keyOf(value: unknown): Option.Option<unknown> {
    const key = keyFrom(value)
    return key === null || key instanceof Refusal ? Option.none() : Option.some(key)
  }

  get(key: unknown): Option.Option<Row> {
    // cast: the tree holds this list's rows, which are `Row`s
    return Option.map(HashMap.get(this.index, key), ord => rowAt(this.tree, ord) as Row)
  }

  /** The index of the row whose key is `key`. */
  indexOf(key: unknown): Option.Option<number> {
    return Option.map(HashMap.get(this.index, key), ord => rankOf(this.tree, ord))
  }

  replace(key: unknown, row: unknown): Keyed<Row, K> | Refusal {
    const ord = HashMap.get(this.index, key)
    if (Option.isNone(ord)) return this
    return this.#rewrite(ord.value, key, row)
  }

  remove(key: unknown): Keyed<Row, K> {
    const ord = HashMap.get(this.index, key)
    if (Option.isNone(ord)) return this
    return new Keyed(
      this.keyField,
      HashMap.remove(this.index, key),
      Option.getOrElse(removed(this.tree, ord.value), () => EMPTY),
    )
  }

  append(row: unknown): Keyed<Row, K> | Refusal {
    return this.#insertAt(this.size, row)
  }

  setAt(index: number, row: unknown): Keyed<Row, K> | Refusal {
    const [ord, held] = entryAt(this.tree, index)
    return this.#rewrite(ord, rowKey(held, this.keyField), row)
  }

  move(key: unknown, index: number): Keyed<Row, K> {
    const ord = HashMap.get(this.index, key)
    if (Option.isNone(ord)) return this
    const from = rankOf(this.tree, ord.value)
    const to = Math.max(0, Math.min(this.size - 1, index))
    if (from === to) return this
    const row = rowAt(this.tree, ord.value)
    const rest = this.remove(key)
    // cast: the row was this list's, so its key is one no other row holds
    return rest.#insertAt(to, row) as Keyed<Row, K>
  }

  pinOf(rows: Rows): Option.Option<Pin> {
    return pinOf(rows)
  }

  rebuild(rows: ReadonlyArray<unknown>): Keyed<Row, K> | Refusal {
    // cast: a fold over this list's rows gives rows of its type
    return keyedFromRows(this.keyField, rows as ReadonlyArray<Row>)
  }

  /** The row at `ord`, whose key is `key`, replaced by `row`. */
  #rewrite(ord: number, key: unknown, row: unknown): Keyed<Row, K> | Refusal {
    if (Object.is(rowAt(this.tree, ord), row)) return this
    if (typeof row !== 'object' || row === null) return notARow(row)
    const next = rowKey(row, this.keyField)
    if (next instanceof Refusal) return next
    if (Equal.equals(next, key)) {
      return new Keyed(this.keyField, this.index, updated(this.tree, ord, row))
    }
    if (HashMap.has(this.index, next)) return duplicate(this.keyField, next)
    return new Keyed(
      this.keyField,
      HashMap.set(HashMap.remove(this.index, key), next, ord),
      updated(this.tree, ord, row),
    )
  }

  /**
   * The list with `row` at `index` (0 to its size). Its order key lies
   * midway between its neighbours'. Where they leave too little between
   * them (after about thirty insertions at one place), the rows of the
   * smallest window around it whose ends leave room are numbered again,
   * evenly, the window doubling until they do: the cost of an insertion at
   * one place, amortised, grows with the logarithm of the list.
   */
  #insertAt(index: number, row: unknown): Keyed<Row, K> | Refusal {
    if (typeof row !== 'object' || row === null) return notARow(row)
    const key = rowKey(row, this.keyField)
    if (key instanceof Refusal) return key
    if (HashMap.has(this.index, key)) return duplicate(this.keyField, key)
    const before = index > 0 ? entryAt(this.tree, index - 1)[0] : undefined
    const after = index < this.size ? entryAt(this.tree, index)[0] : undefined
    if (
      before === undefined ||
      after === undefined ||
      after - before >= 2 * minGap(before, after)
    ) {
      const ord =
        before === undefined
          ? after === undefined
            ? 0
            : after - 1
          : after === undefined
            ? before + 1
            : before + (after - before) / 2
      return new Keyed(
        this.keyField,
        HashMap.set(this.index, key, ord),
        rooted(inserted(this.tree, ord, row)),
      )
    }
    for (let reach = 8; ; reach *= 2) {
      const lo = Math.max(0, index - reach)
      const hi = Math.min(this.size, index + reach)
      const count = hi - lo + 1
      // Outside the window: the neighbours' keys, or room past either end.
      const lower = lo > 0 ? entryAt(this.tree, lo - 1)[0] : entryAt(this.tree, 0)[0] - count - 1
      const upper =
        hi < this.size
          ? entryAt(this.tree, hi)[0]
          : entryAt(this.tree, this.size - 1)[0] + count + 1
      const gap = (upper - lower) / (count + 1)
      if (gap < minGap(lower, upper) && (lo > 0 || hi < this.size)) continue
      const ords = Array.from({ length: count }, (_, i) => lower + gap * (i + 1))
      const ord = ords[index - lo]!
      const existing = [...ords.slice(0, index - lo), ...ords.slice(index - lo + 1)]
      const rekeyed = HashMap.mutate(this.index, map => {
        for (let i = lo; i < hi; i++) {
          HashMap.set(map, rowKey(entryAt(this.tree, i)[1], this.keyField), existing[i - lo]!)
        }
        HashMap.set(map, key, ord)
      })
      return new Keyed(
        this.keyField,
        rekeyed,
        rooted(inserted(relabelled(this.tree, lo, existing), ord, row)),
      )
    }
  }

  [Equal.symbol](that: unknown): boolean {
    if (!(that instanceof Keyed) || that.size !== this.size || that.keyField !== this.keyField)
      return false
    const mine = this.toArray()
    const theirs = that.toArray()
    for (let i = 0; i < mine.length; i++) if (!Equal.equals(mine[i], theirs[i])) return false
    return true
  }

  [Hash.symbol](): number {
    return Hash.array(this.toArray())
  }

  pipe() {
    return Pipeable.pipeArguments(this, arguments)
  }

  toJSON(): unknown {
    return this.toArray()
  }

  toString(): string {
    return Inspectable.toStringUnknown(this.toJSON())
  }

  [Inspectable.NodeInspectSymbol](): unknown {
    return this.toJSON()
  }
}

/** A list of no rows found by `keyField`. */
export const keyedEmpty = <Row, K extends string>(keyField: K): Keyed<Row, K> =>
  new Keyed(keyField, HashMap.empty(), EMPTY)

/** The list of `rows` in order found by `keyField`, or the refusal of a key two rows hold or one no row may hold. */
export const keyedFromRows = <Row, K extends string>(
  keyField: K,
  rows: ReadonlyArray<Row>,
): Keyed<Row, K> | Refusal => {
  let refused: Refusal | undefined
  const index = HashMap.mutate(HashMap.empty<unknown, number>(), map => {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const key = typeof row !== 'object' || row === null ? notARow(row) : rowKey(row, keyField)
      if (key instanceof Refusal) refused = key
      else if (HashMap.has(map, key)) refused = duplicate(keyField, key)
      else {
        HashMap.set(map, key, i)
        continue
      }
      return
    }
  })
  if (refused !== undefined) return refused
  return new Keyed(
    keyField,
    index,
    bulk(
      rows.map((_, i) => i),
      rows,
    ),
  )
}

/** The key field the Schema `Arr.keyed` declared names. */
const keyFieldOf = <K extends string>(schema: Schema.Schema<Keyed<unknown, K>>): K => {
  const meta: unknown = schema.ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (!Predicate.isObject(meta) || typeof meta['field'] !== 'string') {
    throw new Error('[metakit] Keyed: the Schema is not one Arr.keyed declared')
  }
  // cast: `Arr.keyed` records the key its type names
  return meta['field'] as K
}

/** A keyed list of no rows, of the Schema `Arr.keyed` declared: `Keyed.empty(Lines)`. */
export const empty = <Row, K extends string>(schema: Schema.Schema<Keyed<Row, K>>): Keyed<Row, K> =>
  keyedEmpty(keyFieldOf(schema))

/**
 * The keyed list of `rows` in order, of the Schema `Arr.keyed` declared:
 * `Keyed.make(Lines, rows)`. Throws the `Refusal` of a key two rows hold, or
 * of one no row may hold (NaN, text holding a NUL).
 */
export const make = <Row, K extends string>(
  schema: Schema.Schema<Keyed<Row, K>>,
  rows: ReadonlyArray<NoInfer<Row>>,
): Keyed<Row, K> => {
  const made = keyedFromRows<Row, K>(keyFieldOf(schema), rows)
  if (made instanceof Refusal) throw made
  return made
}

/** Whether `value` is a `Keyed` list. */
export const isKeyed = (value: unknown): value is Keyed<unknown> => value instanceof Keyed

/** The rows of `list` in order. */
export const toArray = <Row>(list: Keyed<Row>): ReadonlyArray<Row> => list.toArray()
