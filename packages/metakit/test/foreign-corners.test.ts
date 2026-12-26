import { Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { Expr } from '../src/index.js'
import * as Operation from '../src/operation.js'
import { askTable } from '../src/implementationTable.js'
import { watched } from '../src/implementationTableMake.js'
import { abstractOf } from '../src/abstract/rowOf.js'

const box = [
  { lo: 12, hi: 20 },
  { lo: 3, hi: 7 },
] as const

it('admits both mixed-direction corners before invoking either, even when the last argument fails', () => {
  const events: string[] = []
  const parameter = (name: string) =>
    Schema.Number.check(
      Schema.makeFilter(x => {
        events.push(name + x)
        return x > 0
      }),
    )
  const op = Operation.define({
    id: 'sample.subtract',
    args: [parameter('x'), parameter('y')],
    returns: Schema.Number,
    claims: { monotone: ['up', 'down'] },
  })
  const { table, faults } = watched(
    Operation.implementations(
      'subtract',
      Operation.implement(op, (x, y) => {
        events.push('run ' + x + '-' + y)
        return x - y
      }),
    ),
  )
  const row = abstractOf(op.descriptor, {
    foreign: askTable(table, 'interval'),
    rewritePolicy: Expr.RewritePolicy.trusted,
  })
  if (row._tag !== 'Term') throw Error('expected interval transfer')
  expect(row.forward(box)).toEqual({ lo: 5, hi: 17 })
  expect(events).toEqual(['x12', 'y7', 'x20', 'y3', 'run 12-7', 'run 20-3'])
  events.length = 0
  expect(row.forward([box[0], { lo: 0, hi: 7 }])).toEqual({ lo: -Infinity, hi: Infinity })
  expect(events).toEqual(['x12', 'y7', 'x20', 'y0'])
  expect(faults).toEqual([])
})

it.each([false, true])(
  'keeps interval bounds distinct from refusal evidence with total=%s',
  total => {
    const Operand = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
    const op = Operation.define({
      id: total ? 'sample.totalDifference' : 'sample.partialDifference',
      args: [Operand, Operand],
      returns: Schema.Number,
      claims: { monotone: ['up', 'down'], ...(total ? { total: true as const } : {}) },
    })
    const run = vi.fn((x: number, y: number) => x - y)
    const impl = Operation.implementations('difference', Operation.implement(op, run))
    const row = abstractOf(op.descriptor, {
      foreign: askTable(impl, 'interval'),
      rewritePolicy: Expr.RewritePolicy.trusted,
    })
    if (row._tag !== 'Term' || row.unrefused === undefined) throw Error('expected interval proof')
    expect(row.unrefused(box, [true, true])).toBe(total)
    expect(run.mock.calls).toEqual(
      total
        ? [
            [12, 7],
            [20, 3],
          ]
        : [],
    )
    run.mockClear()
    expect(
      row.unrefused(
        [
          { lo: 12, hi: 12 },
          { lo: 3, hi: 3 },
        ],
        [true, true],
      ),
    ).toBe(true)
    expect(run.mock.calls).toEqual([
      [12, 3],
      [12, 3],
    ])
  },
)
