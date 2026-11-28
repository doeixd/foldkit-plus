import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'

const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

const Inc = Operation.define({
  id: 'math.inc',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
  nulls: 'strict',
})

const DoubleInc = Operation.derived({
  id: 'math.doubleInc',
  version: 1,
  definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(Inc(x), 2)),
  paramOrder: ['x'] as const,
  returns: Schema.Int,
})

const Discount = Operation.derived({
  id: 'pricing.discount',
  version: 1,
  definition: Fn.make({ price: Bounded, off: Bounded }, ({ price, off }) =>
    Expr.when(Ord.gte(price, off), { then: Num.sub(price, off), else: 0 }),
  ),
  paramOrder: ['price', 'off'] as const,
  returns: Bounded,
})

const MixedLang = Language.make({
  math: {
    inc: Inc,
    doubleInc: DoubleInc,
  },
})

const DerivedOnlyLang = Language.make({
  pricing: {
    discount: Discount,
  },
})

describe('T6: Language.implement with derived operations', () => {
  it('uses the derived implementation automatically in a mixed language', () => {
    const Env = Schema.Struct({ x: Schema.Int })
    const $ = Path.from(Env)
    const table = MixedLang.implement('js', {
      math: {
        inc: x => x + 1,
      },
    })

    expect(
      Expr.evaluate(MixedLang.families.math.doubleInc($.x), { x: 4 }, { foreign: table }),
    ).toBe(10)
  })

  it('needs no entries for a language whose operations are all derived', () => {
    const Env = Schema.Struct({ price: Bounded, off: Bounded })
    const $ = Path.from(Env)
    const table = DerivedOnlyLang.implement('js', {})

    expect(
      Expr.evaluate(
        DerivedOnlyLang.families.pricing.discount($.price, $.off),
        { price: 100, off: 35 },
        { foreign: table },
      ),
    ).toBe(65)
    expect(
      Expr.evaluate(
        DerivedOnlyLang.families.pricing.discount($.price, $.off),
        { price: 20, off: 35 },
        { foreign: table },
      ),
    ).toBe(0)
  })

  it('throws naming the operation if a hand-written implementation is supplied for a derived operation', () => {
    expect(() =>
      MixedLang.implement('js', {
        math: {
          inc: x => x + 1,
          // @ts-expect-error derived operation carries its own implementation
          doubleInc: (x: number) => x * 99,
        },
      }),
    ).toThrow(/math\.doubleInc/)

    expect(() =>
      DerivedOnlyLang.implement('js', {
        pricing: {
          // @ts-expect-error derived operation carries its own implementation
          discount: () => 0,
        },
      }),
    ).toThrow(/pricing\.discount/)
  })

  it('includes derived implementations in implementSome and rejects hand-written overrides', () => {
    const table = DerivedOnlyLang.implementSome('page', {})
    expect(
      Expr.evaluate(DerivedOnlyLang.families.pricing.discount(80, 25), {}, { foreign: table }),
    ).toBe(55)

    expect(() =>
      MixedLang.implementSome('page', {
        math: {
          // @ts-expect-error derived operation carries its own implementation
          doubleInc: (x: number) => x * 99,
        },
      }),
    ).toThrow(/math\.doubleInc/)
  })
})
