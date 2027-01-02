import { Option } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Node } from '@doeixd/metakit'

const parts = {
  name: 'answer',
  reads: Option.some([]),
  run: () => 42,
}

it('reads the body once and keeps the same result descriptor through rewrites', () => {
  let reads = 0
  const node = Node.Opaque({
    ...parts,
    gives: Node.termResult,
    get run() {
      if (++reads !== 1) throw new Error('body read twice')
      return parts.run
    },
  })
  const moved = Node.inSlice(node, ['inner'])
  expect(Node.$is('Opaque')(moved) && moved.gives).toBe(Node.termResult)
  expect(
    Expr.eval(Expr.fromNode<{ readonly inner: { readonly n: number } }, number>(moved), {
      inner: { n: 0 },
    }),
  ).toBe(42)
  expect(reads).toBe(1)
})

it('rejects a copied result before asking what it gives or how to run it', () => {
  const copy = { ...Node.termResult, view: () => 0 }
  // @ts-expect-error spreading a descriptor loses its private mark
  expect(() => Node.Opaque({ ...parts, gives: copy })).toThrow(
    expect.objectContaining({ at: 'gives' }),
  )
  const wrapped = new Proxy(Node.storedResult, {
    get() {
      throw new Error('untrusted part was read')
    },
  })
  expect(() => Node.Opaque({ ...parts, gives: wrapped })).toThrow(
    expect.objectContaining({ at: 'gives' }),
  )
})
