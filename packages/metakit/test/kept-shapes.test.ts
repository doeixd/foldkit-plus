/**
 * W12 item 24, row 266 D: six shapes of change a kept collection must keep,
 * each drawn by generated traces and counted (a shape drawn zero times fails
 * the test), with the kept output equal to the output evaluated afresh after
 * every commit.
 */
import { Match, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Ord } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Row = Schema.Struct({
  id: Schema.String,
  group: Schema.Literals(['a', 'b', 'c']),
  price: Schema.Int,
})
type Row = typeof Row.Type
const Rows = Schema.Array(Row)
type Entries = ReadonlyArray<readonly [unknown, Row]>

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const cut = 2
const filterOp = Kept.filter(Row, $ => Ord.gt($.price, 2))
const firstK = Kept.sort(Row, [{ by: $ => $.price, direction: 'desc' }], { limit: cut })
const byGroup = Kept.group(Row, $ => $.group, Kept.count())

const entriesOf = (rows: ReadonlyArray<Row>): Entries => rows.map(row => [row.id, row] as const)
const valueOf = <Out>(outcome: Kept.KeptOutcome<ReadonlyArray<readonly [unknown, Out]>>) =>
  Match.valueTags(outcome, {
    Value: ({ value }) => value,
    Refused: ({ refusal }) => expect.unreachable(`refused: ${refusal.message}`),
    Incomplete: ({ reason }) => expect.unreachable(`incomplete: ${reason}`),
  })
const ids = (entries: ReadonlyArray<readonly [unknown, unknown]>) =>
  new Set(entries.map(([key]) => key))

/** A commit: insert, remove, change a price, or change a row's key (a removal and an insertion). */
const commit = (rows: Array<Row>, draw: (below: number) => number, step: number) => {
  const before = Kept.tableFromEntries('id', entriesOf(rows))
  const fresh = (id: string): Row => ({
    id,
    group: (['a', 'b', 'c'] as const)[draw(3)]!,
    price: draw(6),
  })
  const action = rows.length === 0 ? 0 : draw(rows.length > 5 ? 4 : 5)
  let rekeyed = false
  if (action === 0 || action === 4) rows.splice(draw(rows.length + 1), 0, fresh(`n${step}`))
  else if (action === 1) rows.splice(draw(rows.length), 1)
  else if (action === 2) {
    const at = draw(rows.length)
    rows[at] = { ...rows[at]!, price: draw(6) }
  } else {
    const at = draw(rows.length)
    rows[at] = { ...rows[at]!, id: `k${step}` }
    rekeyed = true
  }
  return { deltas: Kept.diffTables(before, Kept.tableFromEntries('id', entriesOf(rows))), rekeyed }
}

describe('six shapes of change, each drawn and counted', () => {
  it('keeps filter, a first-k sort and a group equal to evaluation on every shape', () => {
    const counts = {
      emptyGainsFirstRow: 0,
      crossesIntoFilter: 0,
      crossesOutOfFilter: 0,
      keyChanged: 0,
      entersFirstK: 0,
      tieAtTheCut: 0,
      groupEmptiedThenReturns: 0,
    }
    const draw = prng(26_604)
    const rows: Array<Row> = []
    let filterState = Kept.initOperator(Rows, filterOp, [])
    let sortState = Kept.initOperator(Rows, firstK, [])
    let groupState = Kept.initOperator(Rows, byGroup, [])
    const emptied = new Set<unknown>()

    for (let step = 0; step < 600; step++) {
      const was = new Map(rows.map(row => [row.id, row]))
      const filteredBefore = ids(valueOf(Kept.operatorEntries(filterState)))
      const firstBefore = ids(valueOf(Kept.operatorEntries(sortState)))
      const groupsBefore = ids(valueOf(Kept.operatorEntries(groupState)))
      const { deltas, rekeyed } = commit(rows, draw, step)

      filterState = Kept.stepOperator(filterState, deltas).state
      sortState = Kept.stepOperator(sortState, deltas).state
      groupState = Kept.stepOperator(groupState, deltas).state
      const now = entriesOf(rows)
      const filtered = valueOf(Kept.operatorEntries(filterState))
      const first = valueOf(Kept.operatorEntries(sortState))
      const grouped = valueOf(Kept.operatorEntries(groupState))
      expect(filtered).toEqual(valueOf(Kept.evaluateOperator(Rows, filterOp, now)))
      expect(first).toEqual(valueOf(Kept.evaluateOperator(Rows, firstK, now)))
      expect(grouped).toEqual(valueOf(Kept.evaluateOperator(Rows, byGroup, now)))

      const filteredAfter = ids(filtered)
      if (filteredBefore.size === 0 && filteredAfter.size > 0) counts.emptyGainsFirstRow++
      for (const row of rows) {
        if (!was.has(row.id)) continue
        if (!filteredBefore.has(row.id) && filteredAfter.has(row.id)) counts.crossesIntoFilter++
        if (filteredBefore.has(row.id) && !filteredAfter.has(row.id)) counts.crossesOutOfFilter++
        if (!firstBefore.has(row.id) && ids(first).has(row.id)) counts.entersFirstK++
      }
      if (rekeyed) counts.keyChanged++
      const prices = rows.map(row => row.price).sort((x, y) => y - x)
      if (prices.length > cut && prices[cut - 1] === prices[cut]) counts.tieAtTheCut++
      const groupsAfter = ids(grouped)
      for (const g of groupsBefore) if (!groupsAfter.has(g)) emptied.add(g)
      for (const g of groupsAfter) {
        if (emptied.delete(g)) counts.groupEmptiedThenReturns++
      }
    }

    for (const [shape, count] of Object.entries(counts)) {
      expect(count, `${shape} was drawn ${count} times`).toBeGreaterThan(0)
    }
  })
})
