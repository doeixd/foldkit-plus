import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { appendOp } from '../src/ops/arrOps.js'
import { withOp } from '../src/ops/arrIndex.js'
import { termRebuild, termWrite, withIndex } from '../src/loweredTable.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const a = { id: 7 }
const b = { id: 3 }
const rows = [a, b]
const held = Keyed.make(Lines, rows)
const structured = Keyed.make(
  Arr.keyed(
    Schema.Struct({ id: Schema.Int }),
    Key.by(row => [row.id]),
  ),
  rows,
)
const indexes = [
  [held, 3],
  [structured, '[3]'],
  [Lowered.keyed('id', rows), 3],
  [keyedStructured({ tuple: ['id'] }, rows), '[3]'],
] as const

it('makes a list term composable even when its rows cannot be indexed', () => {
  for (const [list] of indexes) {
    for (const row of [a, null, { id: NaN }, { id: '\0' }]) {
      const result = appendOp.evaluate([list, row])
      expect(result).toEqual([a, b, row])
      expect(Lowered.append(list, row)).toEqual([a, b, row])
      expect(withOp.evaluate([result, 1, a])).toEqual([a, a, row])
    }
    expect(list.toArray()).toEqual(rows)
  }
  expect(held.append(a)).toMatchObject({ reason: 'duplicate-key' })
  expect(structured.append(a)).toMatchObject({ reason: 'duplicate-key', at: 'keyed' })
})

it('falls back at the stored position of a pinned edit and across a fold', () => {
  for (const [list, key] of indexes) {
    expect(termWrite(list, { key }, b)).toBe(list)
    expect(termWrite(list, { key }, a)).toEqual([a, a])
    expect(termRebuild(list, [b, b, a])).toEqual([b, b, a])
  }
})

it('never presents a partial index as all the rows', () => {
  const partial = Keyed.partial(Lines, rows)
  expect(() => termRebuild(partial, [b, b])).toThrow(
    expect.objectContaining({ reason: 'duplicate-key' }),
  )
})

it('propagates faults even when a getter throws a genuine key refusal', () => {
  const list = Lowered.keyed('id', rows)
  for (const error of [
    new Error('fault'),
    new Lowered.Refusal('ill-typed', 'keyed', 'from a getter'),
  ]) {
    const row = {
      get id() {
        throw error
      },
    }
    expect(() => termWrite(list, 1, row)).toThrow(error)
  }
})

it('does not defer unsupported reads or refusals of other operations', () => {
  for (const error of [
    new Lowered.Refusal('ill-typed', 'path', 'another operation'),
    new Lowered.Refusal('unsupported', 'keyed', 'a read'),
  ]) {
    expect(() =>
      withIndex(
        reject => reject(error),
        () => rows,
      ),
    ).toThrow(error)
  }
})
