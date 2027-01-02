/** A page table stays a page table even under an undeclared place in a host step. */
import type { KeyedTable } from './keyedTable.js'
import type { TableReader } from './loweredTable.js'
import { append, asText, descriptorOf } from './platform.js'
import {
  type Copy,
  type Copying,
  isObject,
  isStop,
  remember,
  settled,
  type Stop,
} from './stateCopy.js'
import type { Segment } from './storedPath.js'

export const key = (at: unknown): Segment => ({ _tag: 'Key', key: at })

/** The same row walk also checks the untrusted rows a page reads from plain data. */
export const rowsCopy = <G>(
  rows: ReadonlyArray<unknown>,
  guide: G,
  copy: Copy<G>,
  keyField: unknown,
):
  | Stop<Segment>
  | { readonly rows: ReadonlyArray<unknown>; readonly deep: boolean; readonly same: boolean } => {
  const out: Array<unknown> = []
  let deep = true
  let same = true
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at]
    const part = copy(guide, row, undefined)
    if (isStop<Segment>(part)) {
      const stored = isObject(row) ? descriptorOf(row, asText(keyField))?.value : undefined
      return part.under(key(stored))
    }
    append(out, part)
    deep &&= settled(part)
    same &&= part === row
  }
  return { rows: out, deep, same }
}

/** Rebuild through the maker's reader so even a selector or entry key survives. */
export const copyTableRows = <G>(
  value: KeyedTable,
  reader: TableReader,
  guide: G,
  copy: Copy<G>,
  state: Copying,
): unknown => {
  const copies = rowsCopy(reader.rows(value), guide, copy, value.keyField)
  if (isStop(copies)) return copies
  return remember(copies.same ? value : reader.rebuild(value, copies.rows), copies.deep, state)
}
