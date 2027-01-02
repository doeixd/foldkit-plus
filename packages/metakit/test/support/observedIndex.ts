import { expect } from 'vitest'
import { readSelectorShape, selectorReader } from '../../src/keyRow.js'
import { type KeyedTable, pinned } from '../../src/lowered.js'
import { indexedBy } from '../../src/loweredSelector.js'
import { pin } from '../../src/loweredStructured.js'

// A held list carries its declaration, while a rebuilt page table carries
// the selector alone. Both must serve the index their keyField names.
export const structuredIndex = (table: KeyedTable): boolean => {
  if (indexedBy(table, table.keyField)) return false
  const selector = readSelectorShape(JSON.parse(table.keyField))
  if (selector === undefined) throw new Error('Expected a structured key selector')
  expect(indexedBy(table, selector)).toBe(true)
  const select = selectorReader(selector)
  for (const row of table) {
    const key = pin(table, table.keyField, () => select(row))
    expect(pinned(table, key)[0]).toBe(row)
  }
  return true
}
