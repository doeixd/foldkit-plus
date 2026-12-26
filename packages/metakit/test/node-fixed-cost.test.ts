/**
 * What making a term costs: each node is fixed once, by the first term that
 * holds it, and a term built on another looks at no node below the ones it
 * adds. The questions `nodeFixed.ts` asks the record are counted, not timed.
 */
import { Schema } from 'effect'
import { beforeEach, expect, it, vi } from 'vitest'
import { Expr, Num, Ord, Path } from '../src/index.js'

const count = vi.hoisted(() => ({ asked: 0, fixed: 0 }))

vi.mock('../src/made.js', async original => {
  const real = await original<typeof import('../src/made.js')>()
  return {
    ...real,
    madeAs: (value: unknown) => {
      count.asked += 1
      return real.madeAs(value)
    },
    made: (kind: Parameters<typeof real.made>[0], value: object) => {
      if (kind === 'node') count.fixed += 1
      return real.made(kind, value)
    },
  }
})

beforeEach(() => {
  count.asked = 0
  count.fixed = 0
})

const $ = Path.from(Schema.Struct({ n: Schema.Int }))

it('a conjunction of 65,536 comparisons fixes each node once', () => {
  const terms = 65_536
  const cost = (of: number) => {
    Object.assign(count, { asked: 0, fixed: 0 })
    Expr.all(...Array.from({ length: of }, (_, at) => Ord.gt($.n, at)))
    return { ...count }
  }
  // A literal and a call for each comparison, one `and` fewer than there are comparisons, and the read of `n`.
  expect(cost(terms).fixed).toBe(3 * terms)
  const [some, twice] = [cost(terms / 2).asked, cost(terms).asked]
  expect(twice / some).toBeCloseTo(2, 2)
  expect(twice / (3 * terms)).toBeLessThan(6)
})

it('a chain of terms, each made of the last, asks as much at its end as at its start', () => {
  let term: Expr.Expr<{ readonly n: number }, number> = $.n
  const asked: Array<number> = []
  for (let step = 0; step < 5_000; step++) {
    const before = count.asked
    term = Num.add(term, 1)
    asked.push(count.asked - before)
  }
  // The literal and the call: no node of the term below is fixed or entered again.
  expect(count.fixed).toBe(2 * 5_000)
  expect(asked.at(-1)).toBe(asked[1])
  expect(new Set(asked.slice(1)).size).toBe(1)
})
