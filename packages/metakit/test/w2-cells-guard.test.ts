/**
 * W2: a guarded symbolic `Fn` call states every check of its parameter and
 * return Schemas, or refuses to build. `isInt` is discharged on an integer
 * term or literal and otherwise guarded with `num.rem(value, 1)`; a literal
 * type becomes an equality; any other check it cannot state throws, pointing
 * to `f.bare`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'

type Open = Readonly<Record<string, unknown>>
/** A read of `x` that says nothing of its type. */
const xOpen = Path.make<Open, number>(['x'])
/** A read of `x` known to hold an integer. */
const xInt = Path.make<Open, number>(['x'], Option.some(Schema.Int.ast))
/** A read of `flag` that says nothing of its type. */
const flagOpen = Path.make<Open, boolean>(['flag'])

describe('a guarded symbolic Fn call states isInt', () => {
  const half = Fn.params({ x: Schema.Int })
    .returns(Schema.Int)
    .body(({ x }) => Num.mul(x, 0.5))

  it('refuses a fractional result of a returns(Schema.Int) body, as runChecked does', () => {
    expect(Fn.runChecked(half, { x: 3 })).toMatchObject({ failure: { phase: 'returns' } })
    expect(Expr.evalResult(half({ x: xInt }), { x: 3 })).toMatchObject({
      failure: { reason: 'ill-typed', at: 'num.rem' },
    })
    expect(Expr.evalResult(half({ x: xInt }), { x: 4 })).toEqual(Result.succeed(2))
  })

  it('discharges isInt where the result is an integer term', () => {
    const twice = Fn.params({ x: Schema.Int })
      .returns(Schema.Int)
      .body(({ x }) => Num.mul(x, 2))
    expect(JSON.stringify(Path.nodeOf(twice({ x: xInt })))).not.toContain('num.rem')
    expect(JSON.stringify(Path.nodeOf(half({ x: xInt })))).toContain('num.rem')
  })

  it('refuses a fractional Int parameter read from a path', () => {
    const id = Fn.make({ x: Schema.Int }, ({ x }) => x)
    expect(Expr.evalResult(id({ x: xOpen }), { x: 1.5 })).toMatchObject({
      failure: { reason: 'ill-typed', at: 'num.rem' },
    })
    expect(Expr.evalResult(id({ x: xOpen }), { x: 2 })).toEqual(Result.succeed(2))
    expect(Expr.evalResult(id({ x: xOpen }), { x: null })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('param x') },
    })
    expect(JSON.stringify(Path.nodeOf(id({ x: xInt })))).not.toContain('num.rem')
  })

  it('admits null in a nullable Int parameter', () => {
    const orZero = Fn.make({ x: Schema.NullOr(Schema.Int) }, ({ x }) => x)
    expect(Expr.evalResult(orZero({ x: xOpen }), { x: null })).toEqual(Result.succeed(null))
    expect(Expr.evalResult(orZero({ x: xOpen }), { x: 1.5 })).toMatchObject({
      failure: { reason: 'ill-typed', at: 'num.rem' },
    })
  })
})

describe('a guarded symbolic Fn call states a literal type', () => {
  it('enforces a Schema.Literal(true) return', () => {
    // The body reads `flag` through a path that declares it `true`, as a
    // caller's typed read may; the return Schema is what must refuse `false`.
    const yes = Fn.params({ flag: Schema.Boolean })
      .returns(Schema.Literal(true))
      .body(() => Path.make<{ readonly flag: boolean }, true>(['flag']))
    expect(Fn.runChecked(yes, { flag: false })).toMatchObject({ failure: { phase: 'returns' } })
    expect(Expr.evalResult(yes({ flag: flagOpen }), { flag: false })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('returns') },
    })
    expect(Expr.evalResult(yes({ flag: flagOpen }), { flag: true })).toEqual(Result.succeed(true))
  })

  it('enforces a literal union parameter', () => {
    const Size = Schema.Literals(['s', 'm', 'l'])
    const size = Fn.make({ size: Size }, ({ size }) => size)
    const sizeOpen = Path.make<Open, 's' | 'm' | 'l'>(['size'])
    expect(Expr.evalResult(size({ size: sizeOpen }), { size: 'm' })).toEqual(Result.succeed('m'))
    expect(Expr.evalResult(size({ size: sizeOpen }), { size: 'xl' })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('param size') },
    })
  })
})

describe('a guarded symbolic Fn call states the checks of a union told apart by _tag', () => {
  const Message = Schema.Union([
    Schema.TaggedStruct('Reset', {}),
    Schema.TaggedStruct('SetCount', { count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  ])
  type Msg = typeof Message.Type
  const countOf = Fn.make({ msg: Message }, () => 1)
  const msgOpen = Path.make<Open, Msg>(['msg'])

  it('holds each member to its own checks', () => {
    const call = countOf({ msg: msgOpen })
    expect(Expr.evalResult(call, { msg: { _tag: 'Reset' } })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(call, { msg: { _tag: 'SetCount', count: 2 } })).toEqual(
      Result.succeed(1),
    )
    expect(Expr.evalResult(call, { msg: { _tag: 'SetCount', count: -1 } })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('param msg') },
    })
    expect(Expr.evalResult(call, { msg: { _tag: 'SetCount', count: 1.5 } })).toMatchObject({
      failure: { reason: 'ill-typed', at: 'num.rem' },
    })
  })

  it('still refuses a union whose members share a tag', () => {
    const Twice = Schema.Union([
      Schema.TaggedStruct('Same', { n: Schema.Int }),
      Schema.TaggedStruct('Same', { m: Schema.Int }),
    ])
    const f = Fn.make({ v: Twice }, () => 1)
    const vOpen = Path.make<Open, typeof Twice.Type>(['v'])
    expect(() => f({ v: vOpen })).toThrow(/parameter "v".*multi-branch union checks.*f\.bare/s)
  })
})

describe('a guarded symbolic Fn call refuses a check it cannot state', () => {
  const Short = Schema.String.check(Schema.isMaxLength(3))
  const short = Fn.make({ name: Short }, ({ name }) => name)
  const nameOpen = Path.make<Open, string>(['name'])

  it('throws at build, naming the parameter and the check, and points to f.bare', () => {
    expect(() => short({ name: nameOpen })).toThrow(/parameter "name".*isMaxLength.*f\.bare/s)
    expect(Expr.evalResult(short.bare({ name: nameOpen }), { name: 'abcdef' })).toEqual(
      Result.succeed('abcdef'),
    )
  })

  it('throws for a return Schema check it cannot state', () => {
    const shout = Fn.params({ name: Schema.String })
      .returns(Short)
      .body(({ name }) => name)
    expect(() => shout({ name: nameOpen })).toThrow(/result.*isMaxLength.*f\.bare/s)
  })
})
