import { Schema } from 'effect'
import { expect } from 'vitest'
import { Arr } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Lowered from '@doeixd/metakit/lowered'

export const RecItem = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
export const RecItems = Arr.keyed(RecItem, item => item.id)

export const emittedRows = (trial: number) => [
  { id: 'b', v: trial },
  { id: trial % 2 === 0 ? 'b' : 'a', v: trial + 1 },
]

// A term gives a list as the rows it holds, whatever their keys: only a write makes the table its place declares.
export const expectEmittedRows = (items: Iterable<unknown>, expected: ReadonlyArray<unknown>) => {
  expect(Array.from(items)).toStrictEqual(expected)
  expect(Lowered.isTable(items)).toBe(false)
  expect(Array.isArray(items)).toBe(true)
}
