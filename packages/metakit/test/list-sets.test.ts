import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Node, Path, Sets } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import { excludeOp, includeOp } from '../src/ops/arrOps.js'
import { evalNode } from '../src/ops/eval.js'
import { differenceOp, intersectOp, unionOp } from '../src/ops/set.js'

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
      expect(evalNode(Path.nodeOf(Sets.union(p.left, p.right)), env)).toEqual([0, 1, 2, 3])
      expect(evalNode(Path.nodeOf(Sets.intersect(p.left, p.right)), env)).toEqual([2])
      expect(evalNode(Path.nodeOf(Sets.difference(p.left, p.right)), env)).toEqual([0, 3])
      // A path exposes the rows. Apply the operators to the held tables as well.
      expect(Node.apply(unionOp, [left, right])).toEqual([0, 1, 2, 3])
      expect(Node.apply(intersectOp, [left, right])).toEqual([2])
      expect(Node.apply(differenceOp, [left, right])).toEqual([0, 3])
    }
  }
})

it('includes and excludes scalars in indexed lists', () => {
  const env = { left: table([3, 1, 3]) }
  expect(evalNode(Path.nodeOf(Sets.include(p.left, 2)), env)).toEqual([1, 2, 3])
  expect(evalNode(Path.nodeOf(Sets.exclude(p.left, 3)), env)).toEqual([1])
  expect(Node.apply(includeOp, [env.left, 2])).toEqual([1, 2, 3])
  expect(Node.apply(excludeOp, [env.left, 3])).toEqual([1])
})

it('gives the members of an unchanged canonical table, as a term reads a table', () => {
  const left = table([1, 2])
  expect(evalNode(Path.nodeOf(Sets.include(p.left, 2)), { left })).toEqual([1, 2])
  expect(evalNode(Path.nodeOf(Sets.exclude(p.left, 3)), { left })).toEqual([1, 2])
  expect(Node.apply(includeOp, [left, 2])).toBe(left)
  expect(Node.apply(excludeOp, [left, 3])).toBe(left)
})

it('screens even the candidate after a matching row', () => {
  const env = { left: table([1, NaN]), right: table([1]) }
  expect(evalNode(Path.nodeOf(Sets.include(p.left, 1)), env)).toMatchObject({
    reason: 'non-finite',
  })
  expect(evalNode(Path.nodeOf(Sets.intersect(p.right, p.left)), env)).toMatchObject({
    reason: 'non-finite',
  })
})
