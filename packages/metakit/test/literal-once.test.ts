/**
 * A list a literal holds is copied and frozen once: the next node over it holds
 * it as it is, with no part read again (10,000 rows in ten nodes took over a
 * second). Only MetaKit's own copy is known so. A value a caller froze is
 * read, and is copied where anything of it may still change.
 * `pnpm mutate packages/metakit/test/literal-once.mutations.ts`.
 */
import { expect, it, vi } from 'vitest'
import { dataValue } from '../src/literalValue.js'
import { Node } from '../src/index.js'

const { reads } = vi.hoisted(() => ({ reads: { count: 0 } }))
vi.mock('../src/platform.js', async original => {
  const platform = await original<typeof import('../src/platform.js')>()
  return {
    ...platform,
    ownKeys: (value: object) => {
      reads.count++
      return platform.ownKeys(value)
    },
  }
})

const rows = () => [
  { id: 1, tag: { name: 'a' } },
  { id: 2, tag: { name: 'b' } },
]
const outside = () => 'must be data'
const readsOf = (make: () => unknown) => {
  const before = reads.count
  make()
  return reads.count - before
}

it('reads no part of a list a literal already holds', () => {
  const held = dataValue(rows(), outside)
  expect(readsOf(() => Node.Lit({ value: rows() }))).toBeGreaterThanOrEqual(5)
  const parts = readsOf(() => Node.Lit({ value: 1 }))
  expect(readsOf(() => Node.Lit({ value: held }))).toBe(parts)
  expect(Node.Lit({ value: held }).value).toBe(held)
})

it('copies a list frozen outside and not inside', () => {
  const given = Object.freeze(rows())
  const { value } = Node.Lit({ value: given })
  given[0]!.tag.name = 'changed'
  expect(value).toEqual(rows())
})

it('copies what a proxy stands before, whatever it stands before', () => {
  const held = dataValue(rows(), outside)
  if (typeof held !== 'object' || held === null) throw new Error('not a list')
  let answer: unknown
  const proxy = new Proxy(
    {},
    {
      getPrototypeOf: () => Object.prototype,
      ownKeys: () => ['id'],
      getOwnPropertyDescriptor: () => ({ value: answer, enumerable: true, configurable: true }),
    },
  )
  answer = 1
  const { value } = Node.Lit({ value: proxy })
  answer = 2
  expect(value).toEqual({ id: 1 })
  const over = new Proxy(held, {})
  const read = readsOf(() => Node.Lit({ value: over }))
  // The list is read each time, since a proxy may answer otherwise the next.
  expect(read).toBeGreaterThan(readsOf(() => Node.Lit({ value: held })))
  expect(readsOf(() => Node.Lit({ value: over }))).toBe(read)
})
