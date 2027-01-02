import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Pairs from '@doeixd/metakit/pairs'

const Tags = Schema.Struct({ tags: Schema.Array(Schema.Union([Schema.Finite, Schema.String])) })
const input = Schema.Struct({})
const write = (way: typeof Transition.include, member: number | string) =>
  Transition.make({
    state: Tags,
    input,
    apply: ({ state }) => [way(state.tags, member)],
  })

// The union check also returns Unknown. Its reason would hide a mistaken proof
// about the members if we checked only the verdict.
it.each([
  ['signed zeros', -0, 0],
  ['a lone surrogate and its replacement', '\ud800', '\ufffd'],
  ['different kinds', 1, '1'],
] as const)('include and exclude cannot establish distinct literals for %s', (_, left, right) => {
  const add = write(Transition.include, left)
  const remove = write(Transition.exclude, right)
  for (const verdict of [Pairs.commutes(add, remove), Pairs.commutes(remove, add)]) {
    expect(verdict).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('the two literals differ'),
    })
  }
})

it('includes and excludes need members of one kind even when the Schema allows both', () => {
  for (const way of [Transition.include, Transition.exclude]) {
    expect(Pairs.commutes(write(way, 1), write(way, '1'))).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('both write values of one kind'),
    })
  }
})
