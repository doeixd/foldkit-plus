import { Arr, Node } from '@doeixd/metakit'
import { expect, it } from 'vitest'

// A transition's literal is already normalized before the operator sees it.
it.each([
  ['a lone surrogate', 'a', '\ud800', '\ufffd', '\uffff'],
  ['negative zero', -1, -0, 0, 1],
] as const)('include stores the canonical member for %s', (_, before, raw, member, after) => {
  const added = Node.apply(Arr.includeOp, [[before, after], raw])
  expect(added).toStrictEqual([before, member, after])
  expect(Node.apply(Arr.includeOp, [added, member])).toBe(added)
})
