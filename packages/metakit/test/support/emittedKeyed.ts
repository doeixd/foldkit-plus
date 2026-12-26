import { Schema } from 'effect'
import { expect } from 'vitest'
import { Arr } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Lowered from '@doeixd/metakit/lowered'
import { readerOf } from '../../src/loweredTable.js'

export const RecItem = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
export const RecItems = Arr.keyed(RecItem, item => item.id)

export const emittedRows = (trial: number) => [
  { id: 'b', v: trial },
  { id: trial % 2 === 0 ? 'b' : 'a', v: trial + 1 },
]

// An emitted term keeps both rows when their keys collide. Otherwise its
// index must find the very rows it exposes, including in reverse key order.
export const expectEmittedRows = (
  items: Iterable<typeof RecItem.Type>,
  expected: ReadonlyArray<typeof RecItem.Type>,
  asPage: (rows: ReadonlyArray<typeof RecItem.Type>) => unknown = rows => rows,
) => {
  const distinct = new Set(expected.map(row => row.id)).size === expected.length
  const rows = Array.from(items)
  expect(asPage(rows)).toStrictEqual(expected)
  expect(Lowered.isTable(items)).toBe(distinct)
  if (!Lowered.isTable(items)) {
    expect(Array.isArray(items)).toBe(true)
    return
  }
  expect(items.toArray()).toStrictEqual(rows)
  const reader = readerOf(items)!
  for (const [at, row] of expected.entries()) {
    expect(reader.positionOf(items, row.id)).toBe(at)
    expect(reader.rowAtIndex(items, at)).toBe(rows[at])
  }
}
