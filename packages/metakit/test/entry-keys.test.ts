import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Path } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { evalNode } from '../src/ops/eval.js'
import { readerOf } from '../src/loweredTable.js'

const a = { id: 10 }
const b = { id: 20 }
const byEntry = Kept.tableFromEntries('id', [
  [1, a],
  [2, b],
])
const byRow = Lowered.keyed('id', [a, b])

it('cannot turn explicit keys into field lookups by sharing the index', () => {
  const changed = Kept.applyDelta(byEntry, Kept.removedDelta(2, b))
  for (const table of [byEntry, changed]) {
    expect(Kept.tableGet(table, 1)).toEqual(Option.some(a))
    expect(() => Keyed.fromTable(table)).toThrow(/explicit/i)
  }
  expect(Keyed.get(Keyed.fromTable(byRow), 10)).toEqual(Option.some(a))
})

it('retains explicit keys through a row-for-row copy', () => {
  expect(() => readerOf(byEntry)!.rebuild(byEntry, [])).toThrow(/one row per key/)
  const copy = readerOf(byEntry)!.rebuild(byEntry, [{ id: 20 }, { id: 20 }])
  expect(Kept.tableGet(copy, 1)).toEqual(Option.some(b))
  expect(Kept.tableGet(copy, 2)).toEqual(Option.some(b))
})

it('filters scalar rows without inventing a field index', () => {
  const items = Kept.tableFromEntries('id', [
    [1, 'a'],
    [2, 'b'],
  ])
  const p = Path.from(Schema.Struct({ items: Schema.Array(Schema.String) }))
  expect(evalNode(Path.nodeOf(Arr.keep(p.items, item => Eq.is(item, 'b'))), { items })).toEqual([
    'b',
  ])
})

it('refuses edits whose supplied key disagrees with the declared field', () => {
  for (const delta of [
    Kept.addedDelta(30, b),
    Kept.updatedDelta(10, a, b),
    Kept.updatedChange(10, b),
  ])
    expect(() => Kept.applyDelta(byRow, delta)).toThrow(/key/i)
  const legacy = Object.defineProperty(Kept.movedDelta(10, 0, 1), 'row', { value: b })
  expect(() => Kept.applyDelta(byRow, legacy)).toThrow(/Moved cannot carry a row/)
})

it('checks derived keys after an edit and leaves supplied keys independent', () => {
  const explicit = Kept.applyDelta(byEntry, Kept.updatedDelta(1, a, b))
  expect(Kept.tableGet(explicit, 1)).toEqual(Option.some(b))
  const selected = keyedStructured({ tuple: ['id'] }, [a])
  const changed = Kept.applyDelta(selected, Kept.updatedDelta('[10]', a, { ...a }))
  expect(() => Kept.applyDelta(changed, Kept.updatedDelta('[10]', a, b))).toThrow(/supplied key/)
})
