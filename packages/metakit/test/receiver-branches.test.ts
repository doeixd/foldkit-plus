import { Option, Schema as S } from 'effect'
import { expect, it } from 'vitest'
import * as Node from '../src/node.js'
import { receiverPlanOf } from '../src/writeHoldsOf.js'
import { receiverOf } from '../src/receiver.js'

const WithA = S.Struct({ a: S.Option(S.Int), required: S.Int })
const WithB = S.Struct({ b: S.Int })
it('never applies the plan of a different untagged arm to an extra', () => {
  let calls = 0
  const checked = WithA.check(
    S.makeFilter(() => {
      calls++
      return true
    }),
  )
  for (const schema of [S.Union([checked, WithB]), S.Union([WithB, checked])]) {
    const receive = receiverOf(schema.ast)
    const held = receive({ b: 1, a: 7 })
    expect(held).toMatchObject({
      reason: 'unsupported',
      at: 'receiver',
      detail: 'ambiguous receiving record',
    })
    expect(Node.isRefusal(held)).toBe(true)
  }
  expect(calls).toBe(0)
})
it('uses an explicit tag to distinguish a declared field from an extra', () => {
  const A = S.TaggedStruct('A', { a: S.Option(S.Int) })
  const B = S.TaggedStruct('B', { b: S.Int })
  const receive = receiverOf(S.Union([A, B]).ast)
  expect(receive({ _tag: 'A', a: 7, b: 1 })).toStrictEqual({ _tag: 'A', a: Option.some(7), b: 1 })
  expect(receive({ _tag: 'B', b: 1, a: 7 })).toStrictEqual({ _tag: 'B', b: 1, a: 7 })
})
it('holds the common plan of every untagged branch', () => {
  const receive = receiverOf(
    S.Union([S.Struct({ a: S.Option(S.Int) }), S.Struct({ a: S.Option(S.String) })]).ast,
  )
  expect(receive({ a: 7, b: 1 })).toStrictEqual({ a: Option.some(7), b: 1 })
})
interface Tree {
  readonly n: Option.Option<number>
  readonly left?: Tree
  readonly right?: Tree
}
const Tree: S.Schema<Tree> = S.Struct({
  n: S.Option(S.Int),
  left: S.optionalKey(S.suspend(() => Tree)),
  right: S.optionalKey(S.suspend(() => Tree)),
})
it('retains sharing under the recursive body within a single preparation', () => {
  const receive = receiverOf(Tree.ast)
  let tree: object = { n: 0 }
  for (let n = 1; n <= 7; n++) tree = { n, left: tree, right: tree }
  const result = receive(tree)
  const check = S.is(Tree)
  if (!check(result)) throw Error('expected a held tree')
  let node = result
  for (let n = 7; n > 0; n--) {
    expect(node.n).toEqual(Option.some(n))
    expect(node.left === node.right).toBe(true)
    if (!node.left) throw Error('missing child')
    node = node.left
  }
  expect(node.n).toEqual(Option.some(0))
  expect(receive(tree)).not.toBe(result)
})
it('one source object can be held under two different declarations', () => {
  const child = { n: 1 }
  const receive = receiverOf(S.Struct({ a: Tree, b: S.Struct({ n: S.Int }) }).ast)
  expect(receive({ a: child, b: child })).toStrictEqual({ a: { n: Option.some(1) }, b: { n: 1 } })
})
it('declines conflicting list plans rather than losing a hold', () => {
  const receive = receiverOf(S.Union([S.Array(S.Option(S.Int)), S.Array(S.Int)]).ast)
  expect(receive([1])).toMatchObject({
    reason: 'unsupported',
    at: 'receiver',
    detail: 'ambiguous receiving list',
  })
})
it('does not guess at opaque alternatives or invoke them', () => {
  let calls = 0
  const custom = S.declare((value): value is object => {
    calls++
    return typeof value === 'object'
  })
  for (const alternative of [S.Unknown, S.Any, S.Void, S.ObjectKeyword, custom]) {
    const receive = receiverOf(S.Union([WithA, alternative]).ast)
    expect(receive({ b: 1, a: 7 })).toMatchObject({
      reason: 'unsupported',
      at: 'receiver',
      detail: 'opaque receiving alternative',
    })
  }
  expect(calls).toBe(0)
})
it('a list may be held only when the other arm excludes lists', () => {
  const Items = S.Array(S.Option(S.Int))
  const Empty = S.Struct({})
  const input = [7]
  for (const alternative of [S.Void, Empty]) {
    expect(S.is(alternative)(input)).toBe(true)
    for (const schema of [S.Union([alternative, Items]), S.Union([Items, alternative])]) {
      expect(receiverOf(schema.ast)(input)).toMatchObject({
        reason: 'unsupported',
        at: 'receiver',
        detail: 'opaque receiving alternative',
      })
    }
  }
  for (const alternative of [WithB, S.Record(S.String, S.Unknown)]) {
    expect(S.is(alternative)(input)).toBe(false)
    expect(receiverOf(S.Union([alternative, Items]).ast)(input)).toStrictEqual([Option.some(7)])
  }
})
it('starts each invocation with a fresh result table', () => {
  const hold = Option.getOrThrow(receiverPlanOf(Tree.ast))
  const input = { n: 1 }
  const first = hold(input)
  input.n = 2
  expect(hold(input)).toStrictEqual({ n: Option.some(2) })
  expect(first).toStrictEqual({ n: Option.some(1) })
})
