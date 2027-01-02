import { Option, Schema as S } from 'effect'
import { it, expect } from 'vitest'
import * as Node from '../src/node.js'
import { receiverOf } from '../src/receiver.js'

it('admits plain symbol keys and refuses checked keys before taking a snapshot', () => {
  const key = Symbol('key')
  let calls = 0
  const check = S.makeFilter(() => {
    calls++
    return true
  })
  const checked = S.Record(S.Symbol.check(check), S.Int)
  const value = { [key]: 3 }
  expect(S.is(checked)(value)).toBe(true)
  calls = 0
  const refuse = receiverOf(checked.ast)
  expect(Node.isRefusal(refuse(value))).toBe(true)
  expect(calls).toBe(0)
  const plain = S.Record(S.Symbol, S.Int)
  expect(receiverOf(plain.ast)(value)).toStrictEqual(value)
})

it('finds a checked index inside class fields and map entries without running its filter', () => {
  let calls = 0
  const keys = S.String.check(
    S.makeFilter(() => {
      calls++
      return true
    }),
  )
  const entries = S.Record(keys, S.Int)
  class Row extends S.Class<Row>('IndexedRow')({ values: entries }) {}
  const map = S.ReadonlyMap(S.String, entries)
  const data = { x: 1 }
  const row = new Row({ values: data })
  const items = new Map([['a', data]])
  expect(S.is(Row)(row)).toBe(true)
  expect(S.is(map)(items)).toBe(true)
  calls = 0
  for (const [schema, value] of [
    [Row, row],
    [map, items],
  ] as const) {
    const result = receiverOf(schema.ast)(value)
    expect(Node.isRefusal(result) && result.detail).toContain('non-structural key')
  }
  expect(calls).toBe(0)
  const plain = S.ReadonlyMap(S.String, S.Record(S.String, S.Int))
  expect(receiverOf(plain.ast)(items)).toStrictEqual(items)
})

it('uses a required discriminator beyond an optional suspended tag at every level', () => {
  type Tree =
    | {
        readonly _tag?: 'Link'
        readonly kind: 'link'
        readonly n: Option.Option<number>
        readonly next: Tree
      }
    | { readonly _tag: 'End'; readonly kind: 'end' }
  const tree: S.Schema<Tree> = S.Union([
    S.Struct({
      _tag: S.optionalKey(S.suspend(() => S.Literal('Link'))),
      kind: S.Literal('link'),
      n: S.Option(S.Int),
      next: S.suspend(() => tree),
    }),
    S.TaggedStruct('End', { kind: S.Literal('end') }),
  ])
  const end = { _tag: 'End', kind: 'end' }
  const receive = receiverOf(tree.ast)
  const result = receive({ kind: 'link', n: 1, next: { kind: 'link', n: 2, next: end } })
  expect(result).toStrictEqual({
    kind: 'link',
    n: Option.some(1),
    next: { kind: 'link', n: Option.some(2), next: end },
  })
  expect(S.is(tree)(result)).toBe(true)
})
