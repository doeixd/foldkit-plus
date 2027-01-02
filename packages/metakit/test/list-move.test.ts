import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { readerOf } from '../src/loweredTable.js'

const a = { id: 30, group: 'x' }
const b = { id: 10, group: 'y' }
const c = { id: 20, group: 'x' }
const rows = [a, b, c]
const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int, group: Schema.String }), row => row.id)
const entries = Kept.tableFromEntries('id', [
  [1, a],
  [2, b],
  [3, c],
])

it('moves all matches by a different selector and retains the original index', () => {
  for (const [source, key] of [
    [entries, 1],
    [Lowered.keyed('id', rows), 30],
    [keyedStructured({ tuple: ['id'] }, rows), '[30]'],
    [Keyed.make(Lines, rows), 30],
  ] as const) {
    for (const [selector, value] of [
      ['group', 'x'],
      [{ tuple: ['group'] }, ['x']],
      [{ struct: [['g', 'group']] }, { g: 'x' }],
    ] as const) {
      const result = Arr.moveOp.evaluate([source, selector, value, 1])
      if (!Lowered.isTable(result)) throw new Error('expected a table')
      expect(readerOf(result)?.kind).toBe(readerOf(source)?.kind)
      expect(result.toArray()).toEqual([b, a, c])
      expect(Kept.tableGet(result, key)).toEqual(Option.some(a))
      expect(Arr.moveOp.evaluate([result, selector, value, 1])).toBe(result)
      expect(source.toArray()).toEqual(rows)
    }
  }
})

it('does not match an entry key as a field or lose keys on a later move', () => {
  expect(Arr.moveOp.evaluate([entries, 'id', 1, 2])).toBe(entries)
  const first = Arr.moveOp.evaluate([entries, 'id', 10, 0])
  const next = Arr.moveOp.evaluate([first, 'id', 30, 2])
  if (!Lowered.isTable(next)) throw new Error('expected a table')
  expect(next.toArray()).toEqual([b, c, a])
  for (const [i, row] of rows.entries())
    expect(Kept.tableGet(next, i + 1)).toEqual(Option.some(row))
})

it('does not move a row in a list with unknown positions', () => {
  expect(Arr.moveOp.evaluate([Keyed.partial(Lines, rows), 'id', 30, 2])).toMatchObject({
    reason: 'unsupported',
  })
})

it('uses one capture for matching and moving a plain array', () => {
  let reads = 0
  const list = [a, b]
  Object.defineProperty(list, 0, { get: () => (++reads === 1 ? a : c) })
  expect(Arr.moveOp.evaluate([list, 'id', 30, 1])).toEqual([b, a])
  expect(reads).toBe(1)
})
