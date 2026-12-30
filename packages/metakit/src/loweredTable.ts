/**
 * What makes a value a keyed list: the record of the tables this copy of the
 * package made (`readerOf`), with the functions that read them, so a reader
 * that keeps none of the table's code still knows one. The two marks a table
 * may carry only claim it: decoded data can spell them, so a value that
 * carries one and is not on the record (`claimsList`) is refused, and nothing
 * it holds is taken for a list's. It imports only the platform's functions
 * captured at load and the reading of a text.
 */
import type { OwnShape } from './plainOption.js'
import type { Refusal as PageRefusal } from './loweredRefusal.js'
import type { Refusal } from './nodeOps.js'
import type { KeySchema } from './keyCodec.js'
import type { SelectorShape } from './keySelection.js'
import type { HeldList } from './pathStore.js'
import type { KeyedTable } from './keyedTable.js'
import {
  add,
  dataOf,
  descriptorOf,
  scratch,
  marks,
  facts,
  hasOwn,
  includes,
  isArray,
  isInteger,
  every,
  max,
  min,
  same,
  splicedOf,
} from './platform.js'
import { SAME_TEXT, wellFormed } from './portable.js'

// Only lists made by the set reader and its private comparison copies have this fact.
// A stored list subsequently read as an array has its own order.
const unordered = /* @__PURE__ */ marks()
export const noteUnordered: (list: ReadonlyArray<unknown>) => void = unordered.add
export const unorderedList = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && unordered.has(value)
export const UNORDERED_MEMBER =
  'a set that holds a value with no order (a Redacted, a pattern, a class instance)'

export const TableId: unique symbol = /* @__PURE__ */ Symbol.for('@doeixd/metakit/KeyedTable') // global, at load: a table made by one copy of the package is read by another only through this shared key

export const HeldListId: unique symbol = /* @__PURE__ */ Symbol.for('@doeixd/metakit/HeldList') // global, at load: the mark of the interpreter's own list (`Keyed`); it proves nothing (`isTable`)

/** Whether `value` is a keyed table this copy of the package made. */
export const isTable = (value: unknown): value is KeyedTable => readerOf(value) !== undefined

/** Whether `value` carries a keyed list's mark: a table this copy made, or a value that only claims to be one. */
export const claimsTable = (
  value: unknown,
  descriptorAt: OwnShape['descriptor'] = descriptorOf,
): value is object =>
  typeof value === 'object' &&
  value !== null &&
  (descriptorAt(value, TableId) !== undefined || descriptorAt(value, HeldListId) !== undefined)

/** Whether `value` carries a keyed list's mark though this copy did not make it: decoded data, a copy of a list, or another copy's list. */
export const claimsList = (
  value: unknown,
  descriptorAt: OwnShape['descriptor'] = descriptorOf,
): boolean => claimsTable(value, descriptorAt) && !isTable(value)

/**
 * Why a value that claims to be a keyed list is refused: data that carries the mark, a copy of a
 * list, or one from a second installed copy of the package. It never shows the value, which may be a sender's.
 */
export const LIST_NOT_MADE_HERE = 'a keyed list this copy of MetaKit did not make'

/**
 * What a table a page keyed by a selector holds for its `keyField`: the
 * selector's text, no field of a row. Its type says so, and `Keyed.fromTable` refuses it.
 */
export type SelectorText = `{"${'field' | 'tuple' | 'struct'}":${string}}`

/**
 * Refuses, at `Keyed.fromTable`, a table whose type says a page keyed it by a selector:
 * the type of every such text, and not one name, which a field may have.
 */
export type KeyedByField<K extends string> = [K, SelectorText] extends [SelectorText, K]
  ? {
      readonly 'Keyed.fromTable: a page keyed this table by a selector; use Keyed.make(Rows, table.toArray())': never
    }
  : unknown

/**
 * Internal protocol shared by the frozen readers. The reader records
 * how this copy built the table. A caller's field or method cannot establish it.
 */
export type TableReader = TableOperations &
  (
    | { readonly kind: 'table' }
    | (DeclaredEdits & { readonly kind: 'held' })
    | {
        readonly kind: 'entries'
        /** Carry each entry's key with its row through a permutation. */
        readonly reorder: (table: KeyedTable, order: ReadonlyArray<number>) => KeyedTable
      }
    | (DeclaredEdits & {
        readonly kind: 'selector'
        readonly selector: SelectorShape
        readonly indexes: (id: string) => boolean
        readonly encode: (raw: unknown) => string | undefined
        readonly keyOf: (row: unknown, reject?: RejectIndex) => string
      })
  )

interface DeclaredEdits {
  readonly remove: (table: KeyedTable, key: unknown) => KeyedTable
  readonly move: (table: KeyedTable, key: unknown, at: number) => KeyedTable
}

interface TableOperations {
  /** Only the maker knows the brand its rebuild throws. */
  readonly isRefusal: (error: unknown) => error is Refusal | PageRefusal
  /** A row at a checked position, without materializing the list. */
  readonly rowAtIndex: (table: KeyedTable, index: number) => unknown
  readonly positionOf: (table: KeyedTable, key: unknown) => number | undefined
  /** A new row has no supplied entry key, so explicit entries yield their rows. */
  readonly append: (table: KeyedTable, row: unknown, reject?: RejectIndex) => List
  /** Replace at a position or stored key, allowing the new row to change a derived key. */
  readonly write: (
    table: KeyedTable,
    position: number | { readonly key: unknown },
    row: unknown,
    reject?: RejectIndex,
  ) => KeyedTable
  /** Its rows in order. */
  readonly rows: (table: KeyedTable) => ReadonlyArray<unknown>
  /**
   * Whether every row is stored, in order keys that strictly increase, under
   * the key `keyOf` reads from it, where the table's index finds it
   * (`keyedTable.ts`'s `heldInOrder`).
   */
  readonly held: (table: KeyedTable, keyOf: (row: unknown) => unknown) => boolean
  /**
   * The rows `table` holds that `earlier` (one this copy vouches for too) did
   * not, each with its stored key; undefined where `table`'s index disagrees
   * with what changed (`keyedTable.ts`'s `rowsNotIn`).
   */
  readonly since: (
    table: KeyedTable,
    earlier: KeyedTable,
  ) => ArrayLike<readonly [unknown, unknown]> | undefined
  /** The table of `table`'s kind with a verified copy of the row stored under `key`; undefined where no row is. */
  readonly replace: (table: KeyedTable, key: unknown, row: unknown) => KeyedTable | undefined
  /** The table of `table`'s kind and keys holding `rows`, one in place of each of its rows, of the same keys. */
  readonly rebuild: (
    table: KeyedTable,
    rows: ReadonlyArray<unknown>,
    reject?: RejectIndex,
  ) => KeyedTable
}

const vouched = /* @__PURE__ */ facts<object, TableReader>() // state: the tables this copy made from parts it made, each frozen whole when made, with their reader; each dies with its table

/** Records that the table module made `table` whole and frozen; only `keyedTable.ts` calls it. */
export const vouch = (table: KeyedTable, reader: TableReader): void => {
  vouched.set(table, reader)
}

/** A table of rows by a plain key field, or none where a row holds no key a row may hold, or two hold one. */
type TableBuilder = (keyField: string, rows: ReadonlyArray<unknown>) => KeyedTable | undefined

let tableBuilder: TableBuilder | undefined // state: set by the table module the first time it makes a table; before that this copy made no table

/** Hands over how the table module builds a table of rows by their key field; only `keyedTable.ts` calls it. */
export const setTableBuilder = (build: TableBuilder): void => {
  tableBuilder = build
}

/**
 * A table of `rows` by `keyField`, built by the table module, so a page that
 * holds no keyed list carries none of it: `'none'` where this copy never
 * made a table, undefined where the rows hold no keys a table holds.
 */
export const buildTable = (
  keyField: string,
  rows: ReadonlyArray<unknown>,
): KeyedTable | undefined | 'none' =>
  tableBuilder === undefined ? 'none' : tableBuilder(keyField, rows)

/** A node of a table's tree the table module made, read where it keeps its arrays. */
export type MadeNode =
  | { readonly leaf: true; readonly rows: ArrayLike<unknown> }
  | { readonly leaf: false; readonly kids: ArrayLike<unknown> }

let madeNodeReader: (node: unknown) => MadeNode | undefined = () => undefined // state: set once by the table module when it makes its first node; before that no made node exists

/** Hands over the table module's reading of a node it made; only `keyedTable.ts` calls it, once. */
export const setMadeNodeReader = (read: (node: unknown) => MadeNode | undefined): void => {
  madeNodeReader = read
}

/**
 * `node`'s rows or kids where this copy's table module made it, which never
 * changes; undefined for any other value, a node built by hand among them.
 */
export const readMadeNode = (node: unknown): MadeNode | undefined => madeNodeReader(node)

/**
 * The structured keys `Key.by` made, whose `rowKey` reads exactly their
 * `fields`: a key a caller built by hand may read others, so the `Written`
 * stage checks a keyed list by its new rows only under one of these, and the
 * lowered check reads a `Key.by` list's keys only by one of these. Here, not
 * in `keySelection.ts`, so a page's lowered check keeps it without Effect.
 */
export const madeByKeyBy = /* @__PURE__ */ facts<object, KeySchema>() // state: a fact of a key fixed when `Key.by` makes it; it dies with the key

/**
 * The reader of `value` where this copy of the package made it, from parts
 * it made, and froze it whole: a module-private record, which neither a
 * table of another copy nor a value carrying the shared mark can claim.
 */
export const readerOf = (value: unknown): TableReader | undefined =>
  typeof value === 'object' && value !== null ? vouched.get(value) : undefined

/** A fold returns rows without positions, so only a derived key can be rebuilt. */
export const foldedRows = (
  reader: TableReader,
  source: KeyedTable,
  result: ReadonlyArray<unknown>,
) => {
  if (reader.kind === 'entries') return result
  return termRebuild(source, result)
}

/** A table label alone does not prove that its index reads this field. */
export const indexedByField = <Row>(
  table: KeyedTable<Row>,
  field: unknown extends Row ? string : keyof NoInfer<Row> & string,
): boolean => {
  const reader = readerOf(table)
  return (
    (reader?.kind === 'table' || reader?.kind === 'held') &&
    table.structured === undefined &&
    table.keyField === field
  )
}

export const isHeldList = (value: unknown): value is HeldList => readerOf(value)?.kind === 'held'

/** Only a held list made here can represent the known rows of a longer list. */
export const isPart = (value: unknown): value is HeldList & { readonly whole: false } =>
  isHeldList(value) && !value.whole

type List = ReadonlyArray<unknown> | KeyedTable

/** Only a refusal to index a row can be deferred to a destination's hold. */
export const indexRefused = (error: Refusal | PageRefusal): boolean =>
  error.at === 'keyed' &&
  (error.reason === 'duplicate-key' ||
    error.reason === 'ill-typed' ||
    error.reason === 'non-finite' ||
    error.reason === 'unportable')

export type RejectIndex = (error: Refusal | PageRefusal) => never

export const rejectIndex: RejectIndex = error => {
  throw error
}

/** Only the builder can decline the index. A getter throwing even a genuine
 * refusal while the builder reads a row must still fail the operation. */
export const withIndex = <A, B>(run: (reject: RejectIndex) => A, fallback: () => B): A | B => {
  let declined: Refusal | PageRefusal | undefined
  try {
    return run(error => {
      if (indexRefused(error)) declined = error
      throw error
    })
  } catch (error) {
    if (declined === undefined || error !== declined) throw error
    return fallback()
  }
}

/** An index is optional in a term. Only a whole list can shed it. */
const termEdit = (
  table: KeyedTable,
  edit: (reader: TableReader, reject: RejectIndex) => List,
  fallback: (reader: TableReader) => ReadonlyArray<unknown>,
): List => {
  const reader = readerOf(table)!
  if (isPart(table)) return edit(reader, rejectIndex)
  return withIndex(
    reject => edit(reader, reject),
    () => fallback(reader),
  )
}

export const termAppend = (list: List, row: unknown): List => {
  const appended = (rows: ReadonlyArray<unknown>) => splicedOf(rows, rows.length, 0, [row])
  if (!isTable(list)) return appended(list)
  return termEdit(
    list,
    (reader, reject) => reader.append(list, row, reject),
    reader => appended(reader.rows(list)),
  )
}

export function termWrite(list: List, position: number, row: unknown): List
export function termWrite(list: KeyedTable, position: { readonly key: unknown }, row: unknown): List
export function termWrite(
  list: List,
  position: number | { readonly key: unknown },
  row: unknown,
): List {
  const written = (rows: ReadonlyArray<unknown>, index: number) =>
    same(rows[index], row) ? rows : splicedOf(rows, index, 1, [row])
  if (!isTable(list)) {
    if (typeof position !== 'number') throw new TypeError('a keyed position needs a table')
    return written(list, position)
  }
  return termEdit(
    list,
    (reader, reject) => reader.write(list, position, row, reject),
    reader => {
      const index = typeof position === 'number' ? position : reader.positionOf(list, position.key)!
      return written(reader.rows(list), index)
    },
  )
}

export const termRebuild = (source: KeyedTable, rows: ReadonlyArray<unknown>): List =>
  termEdit(
    source,
    (reader, reject) => reader.rebuild(source, rows, reject),
    () => rows,
  )

export const isList = (value: unknown): value is List => isArray(value) || isTable(value)

export const tableRows = (value: unknown): ReadonlyArray<unknown> | undefined =>
  isTable(value) ? readerOf(value)?.rows(value) : undefined

/** Includes known rows for the partial evaluator. Completeness belongs to the source. */
export const listRows = (value: unknown): ReadonlyArray<unknown> | undefined =>
  isArray(value) ? value : tableRows(value)

export const listAt = (list: List, index: number): unknown => {
  if (!isInteger(index) || index < 0 || index >= list.length) return undefined
  if (isTable(list)) return readerOf(list)?.rowAtIndex(list, index)
  return hasOwn(list, index) ? list[index] : undefined
}

/** A sparse position is null. SQL comparison can stay undecided until a later match. */
export const candidateMatch = <A extends boolean | null>(
  list: List,
  test: (item: unknown) => A,
): A | false => {
  const rows = listRows(list)!
  let answer: A | false = false
  for (let i = 0; i < rows.length; i++) {
    const item = hasOwn(rows, i) ? rows[i] : undefined
    const match = test(item === undefined ? null : item)
    if (match === true) return match
    if (match === null) answer = match
  }
  return answer
}

export const PARTIAL_LIST = 'a list held in part'

/** Read a whole list or give the reason its rows cannot be used. */
export const wholeRows = (value: unknown) => {
  if (isPart(value)) return PARTIAL_LIST
  if (claimsList(value)) return LIST_NOT_MADE_HERE
  return listRows(value)
}

type Operation = 'arr.append' | 'rec.make'

const invalid = (at: Operation, detail?: string) =>
  ({
    ok: false,
    error: {
      reason: detail === undefined ? 'ill-typed' : 'unsupported',
      at,
      detail: detail ?? 'expected a field per value',
    },
  }) as const

/** The name of a field given no value, which a list says as `[name]`. */
const nameGivenNone = (entry: unknown): unknown =>
  isArray(entry) && dataOf(entry, 'length') === 1 ? dataOf(entry, 0) : undefined

/** The names a `rec.make` or an `arr.append` of a record lists, read as every text of a term is: two that read alike are refused, as a record holding both is. The first `count` name the values. After them stand the fields its Schema declares that were given none, each its name in a list of its own: null to every reader, and left out where a write stores the record (`leavesOut`). Snapshot positions once. Errors carry no input for a formatter to read again. */
export const readFields = (input: unknown, op: Operation, count: number) => {
  try {
    const rows = wholeRows(input)
    if (typeof rows === 'string') return invalid(op, rows)
    const listed = rows === undefined ? undefined : dataOf(rows, 'length')
    if (rows === undefined || typeof listed !== 'number' || listed < count) return invalid(op)
    const fields = scratch<string>()
    for (let i = 0; i < listed; i++) {
      const entry = dataOf(rows, i)
      const name = i < count ? entry : nameGivenNone(entry)
      if (typeof name !== 'string') return invalid(op)
      const read = wellFormed(name)
      if (includes(fields, read)) return invalid(op, SAME_TEXT)
      add(fields, read)
    }
    return { ok: true, fields } as const
  } catch {
    // A revoked proxy or throwing descriptor trap has no readable field list.
    return invalid(op)
  }
}

/** Move all matches as one stable block. No order means the input is already in place. */
export const moveOrder = <R extends object = never>(
  rows: ReadonlyArray<unknown>,
  target: number,
  matches: (row: object) => boolean | R,
): Array<number> | R | undefined => {
  const matched = scratch<number>()
  const rest = scratch<number>()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const match = row !== null && typeof row === 'object' && matches(row)
    if (typeof match !== 'boolean') return match
    add(match ? matched : rest, i)
  }
  if (matched.length === 0) return undefined
  const order = splicedOf(rest, max(0, min(rest.length, target)), 0, matched)
  return every(order, (from, to) => from === to) ? undefined : order
}
