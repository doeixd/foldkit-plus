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

const doubleIncDefinition = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(Inc(x), 2)).returns(
  Schema.Int,
)
const DoubleInc = Operation.derived({
  id: 'math.doubleInc',
  version: 1,
  definition: doubleIncDefinition,
  args: p => [p.x],
})

const discountDefinition = Fn.make({ price: Bounded, off: Bounded }, ({ price, off }) =>
  Expr.when(Ord.gte(price, off), { then: Num.sub(price, off), else: 0 }),
).returns(Bounded)
const Discount = Operation.derived({
  id: 'pricing.discount',
  version: 1,
  definition: discountDefinition,
  args: p => [p.price, p.off],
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

describe('T6: binding derived operations', () => {
  it('uses the listed derived implementation in a mixed language', () => {
    const Env = Schema.Struct({ x: Schema.Int })
    const $ = Path.from(Env)
    const table = Language.complete(
      MixedLang,
      Operation.implementations(
        'js',
        Operation.implement(Inc, x => x + 1),
        DoubleInc.implementation,
      ),
    )

    expect(
      Expr.evaluate(MixedLang.families.math.doubleInc($.x), { x: 4 }, { foreign: table }),
    ).toBe(10)
  })

  it('covers a derived-only language using its canonical binding', () => {
    const Env = Schema.Struct({ price: Bounded, off: Bounded })
    const $ = Path.from(Env)
    const table = Language.complete(
      DerivedOnlyLang,
      Operation.implementations('js', Discount.implementation),
    )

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

  it('names an omitted derived operation when checking completeness', () => {
    const partial = Operation.implementations(
      'js',
      Operation.implement(Inc, x => x + 1),
    )
    expect(() =>
      // @ts-expect-error: math.doubleInc@1 is missing
      Language.complete(MixedLang, partial),
    ).toThrow('missing implementations for "math.doubleInc@1"')
  })

  it('throws at definition when a derived operation is implemented by hand', () => {
    expect(() =>
      // @ts-expect-error: derived operations carry their own implementations
      Operation.implement(DoubleInc, x => x * 99),
    ).toThrow('"math.doubleInc@1" is derived')
  })
})
