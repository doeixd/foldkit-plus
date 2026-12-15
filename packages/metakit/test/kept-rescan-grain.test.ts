/**
 * W12 item 24, row 266 B: a fold that cannot undo a delete re-folds, and
 * under a `group` it re-folds the group the change reached and no other.
 * Counted by the calls of the fold's own operation over 1,000 groups.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'

const Row = Schema.Struct({ id: Schema.String, group: Schema.String, n: Schema.Int })
type Row = typeof Row.Type
const Rows = Schema.Array(Row)

const groups = 1_000
const perGroup = 4

// A sum with no `invertible` claim: an insert combines, a delete makes the group's fold re-fold its held values.
const plus = Operation.define({
  id: 'test.countedPlus',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
let calls = 0
const implementations = Operation.implementations(
  'test-counted',
  Operation.implement(plus, (a, b) => {
    calls++
    return a + b
  }),
)

describe('a rescan under a group', () => {
  it('re-folds the one group a delete reached, and no other', () => {
    const op = Kept.group(
      Row,
      $ => $.group,
      Kept.reduce(Row, plus, $ => $.n, implementations),
    )
    const rows: Array<Row> = Array.from({ length: groups * perGroup }, (_, i) => ({
      id: `r${i}`,
      group: `g${i % groups}`,
      n: i,
    }))
    let state = Kept.initOperator(
      Rows,
      op,
      rows.map(row => [row.id, row] as const),
    )
    // One delete in every group first, so every group's fold is left to re-fold.
    for (let g = 0; g < groups; g++) {
      const at = rows.findIndex(row => row.group === `g${g}`)
      const [gone] = rows.splice(at, 1)
      state = Kept.stepOperator(state, [Kept.removedDelta(gone!.id, gone!, at)]).state
    }

    calls = 0
    const at = rows.findIndex(row => row.group === 'g7')
    const [gone] = rows.splice(at, 1)
    const stepped = Kept.stepOperator(state, [Kept.removedDelta(gone!.id, gone!, at)])

    // g7 holds perGroup - 2 rows now: re-folding them from the identity is that many calls.
    expect(calls).toBe(perGroup - 2)
    const left = rows.filter(row => row.group === 'g7').reduce((total, row) => total + row.n, 0)
    expect(stepped.deltas).toEqual([
      expect.objectContaining({ _tag: 'Updated', key: 'g7', after: { key: 'g7', value: left } }),
    ])
  })
})

describe('a rescan under a join', () => {
  const Parent = Schema.Struct({ id: Schema.String })
  type Parent = typeof Parent.Type
  const Child = Schema.Struct({ id: Schema.String, parentId: Schema.String, n: Schema.Int })
  type Child = typeof Child.Type
  const ChildrenOf = Relation.define({
    name: 'Child.parentId',
    parent: Parent,
    child: Child,
    foreignKey: c => c.parentId,
    parentKey: p => p.id,
  })

  it("re-folds the one parent's children a delete reached, and no other", () => {
    const op = Kept.join<Parent, Child, Kept.KeptReduceSpec<Child, number>>(
      ChildrenOf,
      Kept.reduce(Child, plus, $ => $.n, implementations),
    )
    const parents = Array.from({ length: groups }, (_, i) => [`p${i}`, { id: `p${i}` }] as const)
    const children: Array<Child> = Array.from({ length: groups * perGroup }, (_, i) => ({
      id: `c${i}`,
      parentId: `p${i % groups}`,
      n: i,
    }))
    let state = Kept.initJoin(
      op,
      parents,
      children.map(c => [c.id, c] as const),
    )
    for (let p = 0; p < groups; p++) {
      const at = children.findIndex(c => c.parentId === `p${p}`)
      const [gone] = children.splice(at, 1)
      state = Kept.stepJoin(state, [], [Kept.removedDelta(gone!.id, gone!, at)]).state
    }

    calls = 0
    const at = children.findIndex(c => c.parentId === 'p7')
    const [gone] = children.splice(at, 1)
    const stepped = Kept.stepJoin(state, [], [Kept.removedDelta(gone!.id, gone!, at)])

    expect(calls).toBe(perGroup - 2)
    expect(stepped.deltas.map(delta => delta.key)).toEqual(['p7'])
  })
})
