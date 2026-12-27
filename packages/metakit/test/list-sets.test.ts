import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path, Sets } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import { evalNode } from '../src/ops/eval.js'

const list = Schema.Array(Schema.Number)
const p = Path.from(Schema.Struct({ left: list, right: list }))
const table = (rows: ReadonlyArray<number>) =>
  Kept.tableFromEntries(
    'position',
    rows.map((row, index) => [index, row] as const),
  )

it('reads either set operand in row order and returns canonical scalars', () => {
  const a = [3, -0, 3, 2]
  const b = [2, 1]
  for (const left of [a, table(a)]) {
    for (const right of [b, table(b)]) {
      const env = { left, right }
      expect(evalNode(Sets.union(p.left, p.right).node, env)).toEqual([0, 1, 2, 3])
      expect(evalNode(Sets.intersect(p.left, p.right).node, env)).toEqual([2])
      expect(evalNode(Sets.difference(p.left, p.right).node, env)).toEqual([0, 3])
    }
  }
})

it('includes and excludes scalars in indexed lists', () => {
  const env = { left: table([3, 1, 3]) }
  expect(evalNode(Sets.include(p.left, 2).node, env)).toEqual([1, 2, 3])
  expect(evalNode(Sets.exclude(p.left, 3).node, env)).toEqual([1])
})

it('gives the members of an unchanged canonical table, as a term reads a table', () => {
  const left = table([1, 2])
  expect(evalNode(Sets.include(p.left, 2).node, { left })).toEqual([1, 2])
  expect(evalNode(Sets.exclude(p.left, 3).node, { left })).toEqual([1, 2])
})

it('screens even the candidate after a matching row', () => {
  const env = { left: table([1, NaN]), right: table([1]) }
  expect(evalNode(Sets.include(p.left, 1).node, env)).toMatchObject({ reason: 'non-finite' })
  expect(evalNode(Sets.intersect(p.right, p.left).node, env)).toMatchObject({
    reason: 'non-finite',
  })
})
