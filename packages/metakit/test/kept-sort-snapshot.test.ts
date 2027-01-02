import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'

const Row = Schema.Struct({ v: Schema.Int })
const Rows = Schema.Array(Row)
const entries = [
  [1, { v: 33 }],
  [2, { v: 11 }],
  [3, { v: 22 }],
] as const

const answers = (op: Kept.SortOp<typeof Row.Type>) => {
  const pipe = Kept.pipe(Rows, op)
  const initial = Kept.initPipeline(pipe, entries)
  const next = Kept.stepPipeline(
    Kept.initPipeline(pipe, []),
    entries.map(([key, row]) => Kept.addedDelta(key, row)),
  )
  return [
    Kept.evaluatePipeline(pipe, entries),
    Kept.pipelineOutcome(initial),
    Kept.pipelineOutcome(next.state),
  ]
}

it.each([{ limit: -1 }, { limit: 1.5 }, { complete: false }])(
  'uses the checked window when a builder applies %o',
  change => {
    const options = { limit: 1, complete: true }
    const sort = Kept.sort(
      Row,
      [
        {
          by: r => {
            Object.assign(options, change)
            return r.v
          },
        },
      ],
      options,
    )
    const one = Kept.keptValue([{ v: 11 }])
    expect(answers(sort)).toEqual([one, one, one])
  },
)

it('takes the window once before validating it', () => {
  let reads = 0
  const sort = Kept.sort(Row, [{ by: r => r.v }], {
    get limit() {
      return ++reads === 1 ? 1 : -1
    },
  })
  expect(reads).toBe(1)
  expect(sort.limit).toBe(1)
  expect(() => Kept.sort(Row, [{ by: r => r.v }], { limit: -1 })).toThrow('non-negative integer')
})

it('captures later clauses before the first builder runs', () => {
  const later: { direction: 'asc' | 'desc' } = { direction: 'asc' }
  const sort = Kept.sort(Row, [
    {
      by: () => {
        later.direction = 'desc'
        return 0
      },
    },
    {
      by: r => r.v,
      get direction() {
        return later.direction
      },
    },
  ])
  const ascending = Kept.keptValue([{ v: 11 }, { v: 22 }, { v: 33 }])
  expect(answers(sort)).toEqual([ascending, ascending, ascending])
})
