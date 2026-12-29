import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'

const Row = Schema.Struct({ id: Schema.String, owner: Schema.String })
type Row = typeof Row.Type
const rows = Schema.Array(Row)
const children = Relation.define({
  name: 'Row.owner',
  parent: Row,
  child: Row,
  parentKey: row => row.id,
  foreignKey: row => row.owner,
})

it('preserves the previous rank when successive moves exhaust the same gap', () => {
  const order = ['a', 'b', 'c'].map(id => ({ id, owner: 'p' }))
  const entries = order.map(row => [row.id, row] as const)
  let filtered = Kept.initOperator(
    rows,
    Kept.filter(Row, () => true),
    entries,
  )
  let grouped = Kept.initOperator(
    rows,
    Kept.group(Row, row => row.owner),
    entries,
  )
  let joined = Kept.initJoin(
    Kept.join<Row, Row>(children),
    [['p', { id: 'p', owner: '' }]],
    entries,
  )

  // Inserting the last row between the first two halves the available gap each time.
  for (let i = 0; i < 64; i++) {
    const last = order.pop()!
    order.splice(1, 0, last)
    const move = [Kept.movedDelta(last.id, 2, 1)]
    const step = Kept.stepOperator(filtered, move)
    expect(step.deltas).toStrictEqual(move)
    filtered = step.state
    grouped = Kept.stepOperator(grouped, move).state
    joined = Kept.stepJoin(joined, [], move).state
    expect(Kept.operatorOutcome(grouped)).toEqual(Kept.keptValue([{ key: 'p', rows: order }]))
    expect(Kept.joinEntries(joined)).toMatchObject({ value: [['p', { children: order }]] })
  }
})
