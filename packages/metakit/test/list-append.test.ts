import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { appendOp } from '../src/ops/arrOps.js'
import { readerOf } from '../src/loweredTable.js'
import { pageEdit } from '../src/loweredRefusal.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const a = { id: 7 }
const b = { id: 3 }
const tables = [
  Keyed.make(Lines, [a]),
  Lowered.keyed('id', [a]),
  keyedStructured({ tuple: ['id'] }, [a]),
]

it('appends through the table maker in evaluation and on a page', () => {
  for (const lines of tables) {
    for (const result of [
      appendOp.evaluate([lines, b]),
      Lowered.append(lines, b),
      Lowered.appendKeyed(lines, b),
    ]) {
      expect(readerOf(result)?.kind).toBe(readerOf(lines)!.kind)
      expect(Lowered.rows('append', result)).toEqual([a, b])
    }
    expect(lines.toArray()).toEqual([a])
  }
})

it('keeps both rows of a duplicate key in an append term', () => {
  for (const lines of tables) {
    expect(appendOp.evaluate([lines, a])).toEqual([a, a])
    for (const append of [Lowered.append, Lowered.appendKeyed]) {
      expect(append(lines, a)).toEqual([a, a])
    }
  }
})

it('translates a strict storage refusal into the page language', () => {
  const list = Keyed.make(Lines, [a])
  const reader = readerOf(list)!
  const store = () => pageEdit(reader, () => reader.append(list, a))
  expect(store).toThrow(Lowered.Refusal)
  expect(store).toThrow(expect.objectContaining({ at: 'keyed', reason: 'duplicate-key' }))
})

it('appends to explicitly keyed rows without deriving a new key', () => {
  const lines = Kept.tableFromEntries('id', [[1, 'a']])
  expect(appendOp.evaluate([lines, 'b'])).toEqual(['a', 'b'])
  expect(Lowered.append(lines, 'b')).toEqual(['a', 'b'])
})

it('refuses to append to an incomplete source', () => {
  const lines = Keyed.partial(Lines, [a])
  expect(appendOp.evaluate([lines, b])).toMatchObject({ reason: 'unsupported' })
  expect(() => Lowered.append(lines, b)).toThrow(expect.objectContaining({ reason: 'unsupported' }))
})
