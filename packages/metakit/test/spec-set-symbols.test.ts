import { Expr, Path, Sets } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { evaluate } from './spec/evaluate.js'
import { orderedMembers } from './spec/setOrder.js'

const a = Symbol('slot')
const b = Symbol('slot')

it('keeps opaque attachments by identity and preserves a null prototype', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Unknown) })
  const { xs } = Path.forSchema(schema)
  const pattern = /opaque/
  const member = (value: RegExp) => ({ __proto__: null, [a]: value })
  const env = { xs: new Set([member(pattern), member(pattern)]) }
  for (const members of [
    Result.getOrThrow(Expr.evalResult(xs, env)),
    Result.getOrThrow(evaluate(Path.nodeOf(xs), schema, env)),
  ]) {
    expect(members).toStrictEqual([member(pattern)])
    if (!Array.isArray(members)) throw new Error('no members')
    expect(Object.getPrototypeOf(members[0])).toBeNull()
    expect(Object.getOwnPropertyDescriptor(members[0], a)?.value).toBe(pattern)
  }
  const other = { xs: new Set([member(pattern), member(/opaque/)]) }
  const refusal = { failure: { reason: 'unsupported', at: 'path' } }
  expect(Expr.evalResult(xs, other)).toMatchObject(refusal)
  expect(evaluate(Path.nodeOf(xs), schema, other)).toMatchObject(refusal)
})

it.each([false, true])('checks attachments only on ties under Unknown (nested %s)', nested => {
  const item = nested ? Schema.Struct({ v: Schema.Unknown }) : Schema.Unknown
  const schema = Schema.Struct({ xs: Sets.of(item) })
  const { xs } = Path.forSchema(schema)
  const row = (record: object) => (nested ? { v: record } : record)
  const first = row({ [a]: 1, [b]: 2 })
  const same = row({ [b]: 2, [a]: 1 })
  const high = row({ n: 3, [a]: 0 })
  const low = row({ n: 1, [a]: 5 })
  const different = [row({ [a]: 2, [b]: 1 }), row({ [a]: 2, [b]: 2 }), row({ [a]: 1 }), row({})]
  for (const other of different) {
    for (const pair of [
      [first, other],
      [other, first],
    ]) {
      const env = { xs: new Set(pair) }
      const refusal = { failure: { reason: 'unsupported', at: 'path' } }
      expect(Expr.evalResult(xs, env)).toMatchObject(refusal)
      expect(evaluate(Path.nodeOf(xs), schema, env)).toMatchObject(refusal)
    }
  }
  const env = { xs: new Set([high, first, same, low]) }
  const expected = Result.succeed([first, low, high])
  expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
  expect(evaluate(Path.nodeOf(xs), schema, env)).toStrictEqual(expected)
})

it('deduplicates indexed symbol fields by identity despite opposite insertion orders', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Record(Schema.Symbol, Schema.Int)) })
  const { xs } = Path.forSchema(schema)
  const first = { [a]: 1, [b]: 2 }
  const reversed = { [b]: 2, [a]: 1 }
  for (const members of [
    [first, reversed],
    [reversed, first],
  ]) {
    const env = { xs: new Set(members) }
    const expected = Result.succeed([first])
    expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
    expect(evaluate(Path.nodeOf(xs), schema, env)).toStrictEqual(expected)
  }
})

it('orders indexed fields when every priority gives the same answer', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Record(Schema.Symbol, Schema.Int)) })
  const { xs } = Path.forSchema(schema)
  const low = { [a]: 1, [b]: 1 }
  const middle = { [b]: 2, [a]: 1 }
  const tiedLast = { [a]: 2, [b]: 1 }
  const high = { [a]: 2, [b]: 4 }
  expect(Result.getOrThrow(orderedMembers([tiedLast, low]))).toStrictEqual([low, tiedLast])
  const expected = Result.succeed([low, middle, high])
  for (const members of [
    [high, low, middle],
    [middle, low, high],
  ]) {
    const env = { xs: new Set(members) }
    expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
    expect(evaluate(Path.nodeOf(xs), schema, env)).toStrictEqual(expected)
  }
})

it('compares nested fields by identity but lets a decisive text field precede them', () => {
  const left = { [a]: [1], [b]: [2] }
  const right = { [a]: [2], [b]: [1] }
  const first = { n: 0, ...right }
  const second = { n: 1, ...left }
  expect(Result.getOrThrow(orderedMembers([second, first]))).toStrictEqual([first, second])
  expect(orderedMembers([[left], [right]])).toEqual(Result.fail('unsupported'))
})

it('compares the second declared symbol after a tie on the first', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Struct({ [a]: Schema.Int, [b]: Schema.Int })) })
  const { xs } = Path.forSchema(schema)
  const first = { [a]: 1, [b]: 1 }
  const second = { [a]: 1, [b]: 2 }
  const env = { xs: new Set([second, first]) }
  const expected = Result.succeed([first, second])
  expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
  expect(evaluate(Path.nodeOf(xs), schema, env)).toStrictEqual(expected)
})

const c = Symbol('other')
it.each([
  [{ [a]: 1 }, { [b]: 1 }],
  [
    { [a]: 1, [b]: 1 },
    { [a]: 2, [c]: 1 },
  ],
  [
    { [a]: 1, [b]: 2 },
    { [a]: 2, [b]: 1 },
  ],
  [
    { [a]: 1, [c]: 2 },
    { [a]: 2, [c]: 1 },
  ],
  [
    { [a]: 1, [b]: 2 },
    { [b]: 1, [a]: 2 },
  ],
])('refuses incomparable symbol fields in either direction %#', (left, right) => {
  expect(orderedMembers([left, right])).toEqual(Result.fail('unsupported'))
  expect(orderedMembers([right, left])).toEqual(Result.fail('unsupported'))
})

it('compares the number of declared symbols before their identities', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Record(Schema.Symbol, Schema.Int)) })
  const { xs } = Path.forSchema(schema)
  const one = { [c]: 3 }
  const two = { [a]: 1, [b]: 2 }
  const env = { xs: new Set([two, one]) }
  const expected = Result.succeed([one, two])
  expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
  expect(evaluate(Path.nodeOf(xs), schema, env)).toStrictEqual(expected)
})

it.each([
  ['a', 'z'],
  ['z', 'a'],
  ['slot', 'slot'],
])('refuses opposing directions for %s and %s', (x, y) => {
  const first = Symbol(x)
  const second = Symbol(y)
  for (const item of [
    Schema.Struct({ [first]: Schema.Int, [second]: Schema.Int }),
    Schema.Record(Schema.Symbol, Schema.Int),
  ]) {
    const schema = Schema.Struct({ xs: Sets.of(item) })
    const { xs } = Path.forSchema(schema)
    for (const reverse of [false, true]) {
      const left = reverse ? { [second]: 2, [first]: 1 } : { [first]: 1, [second]: 2 }
      const right = reverse ? { [second]: 1, [first]: 2 } : { [first]: 2, [second]: 1 }
      for (const members of [
        [left, right],
        [right, left],
      ]) {
        const env = { xs: new Set(members) }
        expect(Schema.is(schema)(env)).toBe(true)
        const refusal = { failure: { reason: 'unsupported', at: 'path' } }
        expect(Expr.evalResult(xs, env)).toMatchObject(refusal)
        expect(evaluate(Path.nodeOf(xs), schema, env)).toMatchObject(refusal)
      }
    }
  }
})
