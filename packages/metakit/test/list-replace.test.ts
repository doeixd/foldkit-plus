import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { withOp } from '../src/ops/arrIndex.js'
import { readerOf } from '../src/loweredTable.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const a = { id: 7 }
const b = { id: 3 }
const c = { id: 9 }
const rows = [a, b]
const indexes = [
  [Keyed.make(Lines, rows), 7, 9],
  [Lowered.keyed('id', rows), 7, 9],
  [keyedStructured({ tuple: ['id'] }, rows), '[7]', '[9]'],
] as const

it('changes the correct index entry when replacing by position or key', () => {
  for (const [list, oldKey, newKey] of indexes) {
    for (const result of [withOp.evaluate([list, 0, c]), Lowered.replace(list, oldKey, c)]) {
      if (!Lowered.isTable(result)) throw new Error('expected a table')
      expect(readerOf(result)?.kind).toBe(readerOf(list)?.kind)
      expect(result.toArray()).toEqual([c, b])
      expect(Kept.tableGet(result, oldKey)).toEqual(Option.none())
      expect(Kept.tableGet(result, newKey)).toEqual(Option.some(c))
    }
    expect(withOp.evaluate([list, 0, a])).toBe(list)
    expect(withOp.evaluate([list, 0, b])).toEqual([b, b])
    expect(Lowered.replace(list, oldKey, b)).toEqual([b, b])
    expect(list.toArray()).toEqual(rows)
  }
})

it('removes by stored key and rebuilds filtered rows by their original selector', () => {
  for (const [list, key] of indexes) {
    expect(Lowered.remove(list, 999)).toBe(list)
    for (const result of [Lowered.remove(list, key), Lowered.rekeyed(list, [b])]) {
      if (!Lowered.isTable(result)) throw new Error('expected a table')
      expect(readerOf(result)?.kind).toBe(readerOf(list)?.kind)
      expect(result.toArray()).toEqual([b])
      expect(Lowered.pinned(result, key)).toEqual([])
      expect(Lowered.pinned(result, typeof key === 'string' ? '[3]' : 3)).toEqual([b])
    }
  }
})

it('keeps explicit keys on removal but cannot infer them from filtered rows', () => {
  const list = Kept.tableFromEntries('id', [
    [2, a],
    [1, b],
  ])
  const rest = Lowered.remove(list, 2)
  expect(Kept.tableGet(rest, 1)).toEqual(Option.some(b))
  expect(Lowered.rekeyed(list, [b])).toEqual([b])
})

it('keeps an explicit key attached to its position', () => {
  const list = Kept.tableFromEntries('id', [
    [2, a],
    [1, b],
  ])
  for (const result of [withOp.evaluate([list, 1, c]), Lowered.replace(list, 1, c)]) {
    if (!Lowered.isTable(result)) throw new Error('expected a table')
    expect(Kept.tableGet(result, 1)).toEqual(Option.some(c))
    expect(Kept.tableGet(result, 2)).toEqual(Option.some(a))
    expect(Kept.tableGet(result, 9)).toEqual(Option.none())
  }
})

it('refuses whole-list operations on known rows alone', () => {
  const partial = Keyed.partial(Lines, rows)
  for (const read of [
    () => Lowered.remove(partial, 7),
    () => Lowered.replace(partial, 7, c),
    () => Lowered.pinned(partial, 7),
    () => Lowered.rekeyed(partial, [b]),
  ])
    expect(read).toThrow(expect.objectContaining({ reason: 'unsupported' }))
  expect(withOp.evaluate([partial, 0, c])).toMatchObject({
    reason: 'unsupported',
  })
})
