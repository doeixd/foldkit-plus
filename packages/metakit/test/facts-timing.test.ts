import { Bool, Ord, Path } from '@doeixd/metakit'
import { Facts } from '@doeixd/metakit/build'
import { Option, Schema } from 'effect'
import { expect, test } from 'vitest'

test('a conjunction of 2,000 comparisons cannot refuse without walking a node twice', () => {
  const row = Path.from(Schema.Struct({ n: Schema.Int }))
  let reads = 0
  // A node cannot change, so what counts the walks is the Schema the first comparison reads.
  // It stops the duplicate-walk mutation before it spends exponential time here.
  const counted = new Proxy(Schema.Int.ast, {
    get: (ast, key) => {
      if (reads++ === 1_000) throw new Error('The first comparison was walked repeatedly')
      return Reflect.get(ast, key)
    },
  })
  let conjunction = Ord.lt(
    Path.make<{ readonly n: number }, number>(['n'], Option.some(counted)),
    0,
  )
  reads = 0
  for (let n = 1; n < 2_000; n++) conjunction = Bool.and(conjunction, Ord.lt(row.n, n))

  const start = performance.now()
  const answer = Facts.cannotRefuse(Path.nodeOf(conjunction))
  const elapsed = performance.now() - start
  expect(answer).toBe(true)
  expect(reads).toBeGreaterThan(0)
  // The read counter above is what kills a repeated walk. The plan's bound is 50 ms on a quiet
  // machine; this one is generous so a loaded CI runner cannot flake it.
  expect(elapsed).toBeLessThan(1_000)
})
