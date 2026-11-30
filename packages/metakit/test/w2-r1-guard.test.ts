import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'

type Open = Readonly<Record<string, unknown>>

describe('guarded Fn parameter shapes', () => {
  const Message = Schema.Union([
    Schema.TaggedStruct('Reset', {}),
    Schema.TaggedStruct('Set', { count: Schema.Int }),
  ])
  const message = Fn.make({ value: Message }, () => 1)
  const messagePath = Path.make<Open, typeof Message.Type>(['value'])

  it.each([
    ['unknown tag', { _tag: 'Other', count: 1 }],
    ['missing required field', { _tag: 'Set' }],
  ])('refuses a tagged union with %s', (_, value) => {
    const call = message({ value: messagePath })
    expect(Expr.evalResult(call, { value: { _tag: 'Set', count: 1 } })).toEqual(
      message.runChecked({ value: { _tag: 'Set', count: 1 } }),
    )
    expect(Result.isFailure(message.runChecked({ value }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { value }))).toBe(true)
  })

  it('throws at build for an unread collection element check', () => {
    const Values = Schema.Array(Schema.String.check(Schema.isMaxLength(1)))
    const f = Fn.make({ value: Values }, () => 1)
    const value = Path.make<Open, typeof Values.Type>(['value'])
    expect(Result.isFailure(f.runChecked({ value: ['ab'] }))).toBe(true)
    expect(() => f({ value })).toThrow(/parameter "value".*isMaxLength.*f\.bare/s)
  })

  it('checks each element when the element check can be stated', () => {
    const Values = Schema.Array(Schema.Literals(['a', 'b']))
    const f = Fn.make({ value: Values }, () => 1)
    const call = f({ value: Path.make<Open, typeof Values.Type>(['value']) })
    expect(Expr.evalResult(call, { value: ['a', 'b'] })).toEqual(
      f.runChecked({ value: ['a', 'b'] }),
    )
    expect(Result.isFailure(f.runChecked({ value: ['a', 'c'] }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { value: ['a', 'c'] }))).toBe(true)
  })

  it('throws at build when a required nullable member field is indistinguishable from absence', () => {
    const Value = Schema.Union([
      Schema.TaggedStruct('Reset', {}),
      Schema.TaggedStruct('Set', { count: Schema.NullOr(Schema.Int) }),
    ])
    const f = Fn.make({ value: Value }, () => 1)
    const value = Path.make<Open, typeof Value.Type>(['value'])
    expect(f.runChecked({ value: { _tag: 'Set', count: null } })).toEqual(Result.succeed(1))
    expect(Result.isFailure(f.runChecked({ value: { _tag: 'Set' } }))).toBe(true)
    expect(() => f({ value })).toThrow(/parameter "value" at \.count.*required nullable.*f\.bare/s)
  })
})

describe('whole params in a guarded ensures', () => {
  const f = Fn.make({ x: Schema.Int }, () => 1).ensures(({ params }) => Eq.is(params, { x: 1 }))

  it('checks the argument record when every argument is literal', () => {
    expect(f.runChecked({ x: 1 })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(f({ x: 1 }), { params: { x: 2 } })).toEqual(f.runChecked({ x: 1 }))
    expect(f.runChecked({ x: 2 })).toMatchObject({ failure: { phase: 'ensures' } })
    expect(Expr.evalResult(f({ x: 2 }), { params: { x: 1 } })).toMatchObject({
      failure: { detail: expect.stringContaining('fn: ensures') },
    })
  })

  it('throws at build for a whole params read with a symbolic argument', () => {
    const x = Path.make<Open, number>(['x'])
    expect(f.runChecked({ x: 1 })).toEqual(Result.succeed(1))
    expect(() => f({ x })).toThrow(/ensures.*params.*f\.bare/s)
  })
})

describe('optional keys and decoded arguments', () => {
  it('admits an absent optional key and checks it when present', () => {
    const f = Fn.make({ x: Schema.optionalKey(Schema.NullOr(Schema.Int)) }, () => 1)
    const call = f({ x: Path.make<Open, number | null>(['x']) })
    for (const input of [{}, { x: 2 }, { x: null }]) {
      expect(f.runChecked(input)).toEqual(Result.succeed(1))
      expect(Expr.evalResult(call, input)).toEqual(f.runChecked(input))
    }
    expect(Result.isFailure(f.runChecked({ x: 2.5 }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(call, { x: 2.5 }))).toBe(true)
  })

  const addOne = Fn.make({ x: Schema.NumberFromString }, ({ x }) => Num.add(x, 1))

  it('substitutes the decoded value of a transformed literal', () => {
    expect(addOne.runChecked({ x: '2' })).toEqual(Result.succeed(3))
    const call = addOne({ x: '2' })
    expect(Expr.evalResult(call, {})).toEqual(addOne.runChecked({ x: '2' }))
  })

  it('throws at build for a transformed symbolic argument', () => {
    const x = Path.make<Open, number>(['x'])
    expect(addOne.runChecked({ x: '2' })).toEqual(Result.succeed(3))
    expect(() => addOne({ x })).toThrow(/parameter "x".*decod.*f\.bare/s)
  })
})

it('refuses an unsafe integer literal returned under Schema.Int', () => {
  const f = Fn.params({})
    .returns(Schema.Int)
    .body(() => 2 ** 53)
  expect(f.runChecked({})).toMatchObject({ failure: { phase: 'returns' } })
  expect(Expr.evalResult(f({}), {})).toMatchObject({ failure: { reason: 'unsafe-integer' } })
})
