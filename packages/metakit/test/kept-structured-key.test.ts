import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'

// Row 202 B: a kept sort over a list keyed by `Key.by` orders the rows its clauses
// tie by `Key.order`, never by the key's encoded text (`["a",10]` before `["a",2]`).

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const Row = Schema.Struct({ tenant: Text.wellFormed, bin: Schema.Int, qty: Schema.Int })
type Row = typeof Row.Type

const valueOf = <A>(outcome: Kept.KeptOutcome<A>): A => {
  if (outcome._tag !== 'Value') throw new Error(`expected a value, got ${outcome._tag}`)
  return outcome.value
}

/**
 * Steps a whole sort and a first-five window through 200 generated inserts,
 * removals and quantity changes, each against the plain list sorted by
 * quantity and then `order`. Quantities take three values, so most rows tie.
 */
const holdsToKeyOrder = <Q>(
  list: Schema.Codec<Keyed.Keyed<Row, string, Q>, ReadonlyArray<Row>>,
  order: (x: Row, y: Row) => number,
): void => {
  const draw = prng(202)
  const tenants = ['a', 'b', 'ab'] as const
  let rows: Array<Row> = []
  let table = Keyed.make(list, [])
  // No key is passed to the sort: the order of its ties comes from the source list (row 218).
  const whole = Kept.sort(Row, [{ by: $ => $.qty }])
  const firstFive = Kept.sort(Row, [{ by: $ => $.qty, direction: 'desc' }], { limit: 5 })
  let wholeState = Kept.initOperator(list, whole, [])
  let firstState = Kept.initOperator(list, firstFive, [])
  let ties = 0

  for (let step = 0; step < 200; step++) {
    const action = draw(4)
    const next = rows.slice()
    if (action === 0 && next.length > 0) next.splice(draw(next.length), 1)
    else if (action === 1 && next.length > 0) {
      const at = draw(next.length)
      next[at] = { ...next[at]!, qty: draw(3) }
    } else {
      // Negative and multi-digit bins, where text order and number order disagree.
      const row = { tenant: tenants[draw(tenants.length)]!, bin: draw(30) - 12, qty: draw(3) }
      if (!next.some(each => each.tenant === row.tenant && each.bin === row.bin)) {
        next.splice(draw(next.length + 1), 0, row)
      }
    }
    const after = Keyed.make(list, next)
    const deltas = Kept.diffTables(table, after)
    table = after
    rows = next
    wholeState = Kept.stepOperator(wholeState, deltas).state
    firstState = Kept.stepOperator(firstState, deltas).state

    const ascending = [...rows].sort((x, y) => x.qty - y.qty || order(x, y))
    const descending = [...rows].sort((x, y) => y.qty - x.qty || order(x, y))
    expect(valueOf(Kept.operatorEntries(wholeState)).map(([, row]) => row)).toEqual(ascending)
    expect(valueOf(Kept.operatorEntries(firstState)).map(([, row]) => row)).toEqual(
      descending.slice(0, 5),
    )
    expect(
      valueOf(Kept.evaluateOperator(list, whole, valueOf(Kept.operatorEntries(wholeState)))),
    ).toEqual(valueOf(Kept.operatorEntries(wholeState)))
    ties += ascending.filter((row, i) => i > 0 && ascending[i - 1]!.qty === row.qty).length
  }
  expect(ties).toBeGreaterThan(100)
}

describe('kept sort over a structured key', () => {
  it('orders tied rows by Key.order under a tuple key, after every change', () => {
    const order = Key.order(Schema.Tuple([Text.wellFormed, Schema.Int]))
    holdsToKeyOrder(
      Arr.keyed(
        Row,
        Key.by(each => [each.tenant, each.bin]),
      ),
      (x, y) => order([x.tenant, x.bin], [y.tenant, y.bin]),
    )
  })

  it('orders tied rows by the struct key declared order, not its encoded text', () => {
    // Declared `tenant` first; the encoded text writes `a` first.
    const order = Key.order(Schema.Struct({ tenant: Text.wellFormed, a: Schema.Int }))
    holdsToKeyOrder(
      Arr.keyed(
        Row,
        Key.by(each => ({ tenant: each.tenant, a: each.bin })),
      ),
      (x, y) => order({ tenant: x.tenant, a: x.bin }, { tenant: y.tenant, a: y.bin }),
    )
  })

  // Row 218's case: a sort given no `key` tied these rows by their encoded text,
  // `["a",10]` before `["a",2]`. The pipeline's source now orders them.
  it('orders rows a sort with no key ties by the declared key, not the encoded text', () => {
    const lines = Arr.keyed(
      Row,
      Key.by(each => [each.tenant, each.bin]),
    )
    const rows: ReadonlyArray<Row> = [
      { tenant: 'a', bin: 10, qty: 1 },
      { tenant: 'a', bin: 2, qty: 1 },
      { tenant: 'a', bin: -3, qty: 1 },
    ]
    const entries = Kept.diffTables(Keyed.make(lines, []), Keyed.make(lines, rows)).flatMap(d =>
      d._tag === 'Added' ? [[d.key, d.row] as const] : [],
    )
    // The encoded texts order 10 before 2 and -3 before both.
    expect(entries.map(([key]) => key)).toEqual(['["a",10]', '["a",2]', '["a",-3]'])
    const byQty = Kept.pipe(lines, Kept.sort(Row, [{ by: $ => $.qty }]))
    expect(Kept.pipelineOutcome(Kept.initPipeline(byQty, entries))).toEqual(
      Kept.keptValue([rows[2], rows[1], rows[0]]),
    )
    expect(Kept.evaluatePipeline(byQty, entries)).toEqual(
      Kept.keptValue([rows[2], rows[1], rows[0]]),
    )
  })

  it('refuses by name a key the source list declaration does not write', () => {
    const lines = Arr.keyed(
      Row,
      Key.by(each => [each.tenant, each.bin]),
    )
    const byQty = Kept.sort(Row, [{ by: $ => $.qty }])
    expect(() =>
      Kept.initOperator(lines, byQty, [['a|10', { tenant: 'a', bin: 10, qty: 1 }]]),
    ).toThrow(/Kept: the key "a\|10" is not one the source list's Key.by declaration writes/)
  })
})
