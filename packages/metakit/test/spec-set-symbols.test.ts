import { Expr, Path, Sets } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { evaluate } from './spec/evaluate.js'
import { orderedMembers } from './spec/setOrder.js'
import { NotSpecified } from './spec/values.js'

const a = Symbol('slot')
const b = Symbol('slot')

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
    expect(evaluate(xs.node, schema, env)).toStrictEqual(expected)
  }
})

it('orders indexed fields when every priority gives the same answer', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Record(Schema.Symbol, Schema.Int)) })
  const { xs } = Path.forSchema(schema)
  const low = { [a]: 1, [b]: 1 }
  const middle = { [b]: 2, [a]: 1 }
  const tiedLast = { [a]: 2, [b]: 1 }
  const high = { [a]: 2, [b]: 4 }
  expect(orderedMembers([tiedLast, low])).toStrictEqual([low, tiedLast])
  const expected = Result.succeed([low, middle, high])
  for (const members of [
    [high, low, middle],
    [middle, low, high],
  ]) {
    const env = { xs: new Set(members) }
    expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
    expect(evaluate(xs.node, schema, env)).toStrictEqual(expected)
  }
})

it('compares nested fields by identity but lets a decisive text field precede them', () => {
  const left = { [a]: [1], [b]: [2] }
  const right = { [a]: [2], [b]: [1] }
  const first = { n: 0, ...right }
  const second = { n: 1, ...left }
  expect(orderedMembers([second, first])).toStrictEqual([first, second])
  expect(() => orderedMembers([[left], [right]])).toThrow(NotSpecified)
})

it('compares the second declared symbol after a tie on the first', () => {
  const schema = Schema.Struct({ xs: Sets.of(Schema.Struct({ [a]: Schema.Int, [b]: Schema.Int })) })
  const { xs } = Path.forSchema(schema)
  const first = { [a]: 1, [b]: 1 }
  const second = { [a]: 1, [b]: 2 }
  const env = { xs: new Set([second, first]) }
  const expected = Result.succeed([first, second])
  expect(Expr.evalResult(xs, env)).toStrictEqual(expected)
  expect(evaluate(xs.node, schema, env)).toStrictEqual(expected)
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
  [{ [a]: 1, [b]: 1 }, { [a]: 2 }],
  [{ [a]: 2, [b]: 1 }, { [a]: 1 }],
  [
    { [a]: 1, [b]: 2 },
    { [b]: 1, [a]: 2 },
  ],
])('leaves unresolved symbol priority or different identities unspecified %#', (left, right) => {
  expect(() => orderedMembers([left, right])).toThrow(NotSpecified)
  expect(() => orderedMembers([right, left])).toThrow(NotSpecified)
})
