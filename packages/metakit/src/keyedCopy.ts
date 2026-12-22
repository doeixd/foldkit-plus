/**
 * How a check copies a keyed list (`stateCopy.ts`): registered by the list's
 * module as the copy of its kind (`kindCopiers`), so a page whose state holds
 * no keyed list carries none of this.
 */
import { Option, type SchemaAST } from 'effect'
import type { Keyed } from './keyedList.js'
import { keyedDeclarations } from './keySelection.js'
import { KeyedTable } from './keyedTable.js'
import { readerOf } from './loweredTable.js'
import { isRefusal } from './nodeOps.js'
import { add, append, apply, every, find, map, scratch } from './platform.js'
import { keyedListOf } from './pathSchema.js'
import { type Copy, type Copying, isStop, priorAt, remember, settled, Stop } from './stateCopy.js'
import { declarationsOf, flat, type KindCopy, type Nodes } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { positionAst } from './wholeCheckPath.js'

/** What the copy reads of the list module, handed over where the module registers it (it imports this one). */
interface ListModule {
  /** Whether the list's class built `value`, from whatever parts: its private brand, which no data carries. */
  readonly isBuilt: (value: unknown) => value is Keyed<unknown>
  readonly isKeyed: (value: unknown) => value is Keyed<unknown>
  readonly keyedFromRows: (
    keyField: string,
    rows: ReadonlyArray<unknown>,
    structured?: Keyed<unknown>['structured'],
  ) => Keyed<unknown> | import('./nodeOps.js').Refusal
  readonly rowKey: (
    row: unknown,
    field: string,
    structured?: Keyed<unknown>['structured'],
  ) => unknown
}

/** The copy of a keyed list, by the list module's own functions. */
export const keyedCopyBy = ({ isBuilt, isKeyed, keyedFromRows, rowKey }: ListModule): KindCopy => {
  // The table's own reading of its rows, captured when the list module registers this copy.
  const tableRows = KeyedTable.prototype.toArray
  /**
   * A keyed list's copy: where the list before (`earlier`) is one MetaKit
   * made, only the rows this one holds that it did not are copied and put in
   * place of their originals; otherwise every row is, and the list is built
   * again from the copies, a list the table module vouches for where it holds
   * them all. A value that only claims to be a list (a proxy of one) is
   * refused: its rows are read by the table's own private state.
   */
  const keyedCopy = (
    nodes: Nodes,
    value: object,
    earlier: unknown,
    copy: Copy<Nodes>,
    state: Copying,
  ): unknown => {
    if (!isBuilt(value)) return new Stop<Segment>([], 'a keyed list this package did not make')
    const reader = readerOf(value)
    // A list the table module vouches for is read by its reader; any other by the table's private state, which a proxy lacks.
    let rows: () => ReadonlyArray<unknown>
    if (reader !== undefined) rows = () => reader.rows(value)
    else {
      try {
        // cast: the table's own `toArray`, run on a value carrying the table's private state, gives its rows
        const read = apply(tableRows, value, []) as ReadonlyArray<unknown>
        rows = () => read
      } catch {
        return new Stop<Segment>([], 'a keyed list this package did not make')
      }
    }
    if (!value.whole) return new Stop<Segment>([], undefined)
    const lists = scratch<SchemaAST.Arrays>()
    const declarations = declarationsOf(nodes)
    for (let at = 0; at < declarations.length; at++) {
      const found = keyedListOf(declarations[at]!)
      if (Option.isSome(found)) add(lists, found.value.list)
    }
    const rowGuide = (at: number, length: number): Nodes => {
      const guides = scratch<SchemaAST.AST>()
      for (let each = 0; each < lists.length; each++) {
        const position = positionAst(lists[each]!, at, length)
        if (Option.isSome(position)) add(guides, position.value)
      }
      return flat(guides)
    }
    // A row is named by its key read as data, so no getter runs to name it.
    const named = (row: unknown) =>
      Segment.Key({
        key: value.structured === undefined ? priorAt(row, value.keyField) : undefined,
      })
    // The rows since `earlier`, each with the key the table stores it under, read off the trees they share.
    const fresh =
      reader !== undefined &&
      isKeyed(earlier) &&
      readerOf(earlier) !== undefined &&
      every(lists, list => list.elements.length === 0)
        ? reader.since(value, earlier)
        : undefined
    const since = fresh === undefined ? undefined : sinceCopy(value, fresh, rowGuide(0, 1), copy)
    if (isStop(since)) return since
    if (since !== undefined) return remember(since.list, since.deep, state)
    const held = rows()
    const copies: Array<unknown> = []
    let deep = true
    let same = true
    for (let at = 0; at < held.length; at++) {
      const part = copy(rowGuide(at, held.length), held[at], undefined)
      if (isStop(part)) return part.under(named(held[at]))
      append(copies, part)
      deep &&= settled(part)
      same &&= part === held[at]
    }
    if (same && reader !== undefined) return remember(value, deep, state)
    // Built again as the declaration builds a list from rows: by its own reading of the key.
    const declared = find(
      map(declarations, each => keyedDeclarations.get(each.run)),
      each => each !== undefined && each.field === value.keyField,
    )
    const built = keyedFromRows(
      value.keyField,
      copies,
      // cast: `Arr.keyed` records the structured key it builds its lists with. A list holding none keeps none, which its parse refuses.
      declared === undefined || value.structured === undefined
        ? value.structured
        : (declared.structured as typeof value.structured),
    )
    return isRefusal(built) ? new Stop<Segment>([], undefined) : remember(built, deep, state)
  }

  /**
   * `list` with a copy of each of the rows `fresh` names in place of its
   * original, where each copy is held under the key the table stores it at;
   * undefined where one is not (a row a write left under another key), so the
   * list is copied whole and built again by the keys its rows hold.
   */
  const sinceCopy = (
    list: Keyed<unknown>,
    fresh: ReadonlyArray<readonly [unknown, unknown]>,
    guide: Nodes,
    copy: Copy<Nodes>,
  ): Stop<Segment> | { readonly list: Keyed<unknown>; readonly deep: boolean } | undefined => {
    let out = list
    let deep = true
    for (let at = 0; at < fresh.length; at++) {
      const stored = fresh[at]![0]
      const row = fresh[at]![1]
      const part = copy(guide, row, undefined)
      if (isStop<Segment>(part)) return part.under(Segment.Key({ key: stored }))
      if (rowKey(part, list.keyField, list.structured) !== stored) return undefined
      const replaced = out.replace(stored, part) // frozen method: `Keyed.prototype` is frozen
      if (isRefusal(replaced)) return undefined
      out = replaced
      deep &&= settled(part)
    }
    return { list: out, deep }
  }

  return keyedCopy
}
