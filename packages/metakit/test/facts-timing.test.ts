import { Bool, Node, Ord, Path } from '@doeixd/metakit'
import { Facts } from '@doeixd/metakit/build'
import { Schema } from 'effect'
import { expect, test } from 'vitest'

test('a conjunction of 2,000 comparisons cannot refuse without walking a node twice', () => {
  const row = Path.from(Schema.Struct({ n: Schema.Int }))
  let conjunction = Ord.lt(row.n, 0)
  const first = conjunction.node
  if (!Node.$is('Call')(first)) throw new Error('Expected a comparison call')
  const args = first.args
  let reads = 0
  // Stop the duplicate-walk mutation before it spends exponential time here.
  Object.defineProperty(first, 'args', {
    get: () => {
      if (reads++ === 32) throw new Error('The first comparison was walked repeatedly')
      return args
    },
  })
  for (let n = 1; n < 2_000; n++) conjunction = Bool.and(conjunction, Ord.lt(row.n, n))

  const start = performance.now()
  const answer = Facts.cannotRefuse(conjunction.node)
  const elapsed = performance.now() - start
  expect(answer).toBe(true)
  // The read counter above is what kills a repeated walk. The plan's bound is 50 ms on a quiet
  // machine; this one is generous so a loaded CI runner cannot flake it.
  expect(elapsed).toBeLessThan(1_000)
})
