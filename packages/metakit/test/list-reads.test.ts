import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Node, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { evalNode, evaluateWith } from '../src/ops/eval.js'
import { readSegments } from '../src/pathRead.js'
import { readerOf } from '../src/loweredTable.js'
import { editTable } from '../src/pathStore.js'

const Row = Schema.Struct({ id: Schema.Int })
const Lines = Arr.keyed(Row, row => row.id)
const p = Path.from(Schema.Struct({ lines: Schema.Array(Row) }))
const rows = [{ id: 7 }, { id: 3 }]
const sources = (items: typeof rows) => [
  items,
  Keyed.make(Lines, items),
  Lowered.keyed('id', items),
  keyedStructured({ tuple: ['id'] }, items),
]

it('measures arrays, held lists and page tables alike', () => {
  for (const items of [rows, []]) {
    for (const lines of sources(items)) {
      expect(evalNode(Path.nodeOf(Arr.count(p.lines)), { lines })).toBe(items.length)
      expect(evalNode(Path.nodeOf(Arr.isEmpty(p.lines)), { lines })).toBe(items.length === 0)
    }
  }
})

it('reads by position in row order, including on a page table', () => {
  for (const lines of sources(rows)) {
    for (const index of [-1, -0, 1, 2]) {
      const expected = rows[index] ?? null
      expect(evalNode(Path.nodeOf(Arr.at(p.lines, index)), { lines })).toEqual(expected)
      expect(readSegments({ lines }, ['lines', String(index)])).toEqual(expected)
      expect(Lowered.at(lines, String(index))).toEqual(expected)
    }
  }
})

it('refuses known positions and rows when the list is partial', () => {
  const partial = Keyed.partial(Lines, rows)
  expect(() => Lowered.at(partial, '0')).toThrow(Lowered.Refusal)
  expect(() => Lowered.rows('count', partial)).toThrow(Lowered.Refusal)
  expect(readSegments({ lines: partial }, ['lines', '0'])).toMatchObject({ reason: 'unsupported' })
})

it('keeps the index on a filtered list a write stores, and the table itself when all rows pass', () => {
  const keep = Arr.keep(p.lines, row => Eq.is(row.id, 7))
  const all = Arr.keep(p.lines, row => Eq.is(row.id, row.id))
  for (const lines of sources(rows)) {
    if (!Lowered.isTable(lines)) continue
    expect(evaluateWith()(Path.nodeOf(all), { lines }, 'state')).toBe(lines)
    const kept = evaluateWith()(Path.nodeOf(keep), { lines }, 'state')
    expect(Lowered.isTable(kept)).toBe(true)
    expect(Lowered.rows('keep', kept)).toEqual([rows[0]])
  }
})

it('translates a strict page rebuild refusal to the interpreter', () => {
  const table = Lowered.keyed('id', rows)
  const reader = readerOf(table)!
  const result = editTable(reader, () => reader.rebuild(table, [rows[0], rows[0]]))
  expect(Node.isRefusal(result)).toBe(true)
  expect(result).toMatchObject({ reason: 'duplicate-key', at: 'keyed' })
})

it('keeps both rows when a patch makes a repeated key', () => {
  const patch = Path.nodeOf(
    Transition.make({
      state: Schema.Struct({ lines: Lines }),
      input: Schema.Struct({ id: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.lines, 7, () => ({ id: input.id }))],
    }).writes[0]!.value,
  )
  for (const lines of sources(rows)) {
    expect(evalNode(patch, { state: { lines }, input: { id: 3 } })).toEqual([{ id: 3 }, { id: 3 }])
  }
})

it('folds a page table even at a plain list path', () => {
  const count = Arr.count(p.lines, row => Eq.is(row.id, 7))
  for (const lines of sources(rows)) {
    expect(evalNode(Path.nodeOf(count), { lines })).toBe(1)
    expect(Lowered.rows('count', lines)).toEqual(rows)
  }
})
