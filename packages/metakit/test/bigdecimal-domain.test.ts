import { BigDecimal, Effect, Option, Result, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { Expr, Node, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { HeldForm, heldFormOf, readBigDecimal, readHeldValue } from '@doeixd/metakit/build'
import { Decimal, Domain, Money } from '@doeixd/metakit/domain'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

const expectEncodeFail = (
  schema: Schema.Codec<BigDecimal.BigDecimal, number>,
  bd: BigDecimal.BigDecimal,
) => {
  expect(() => Schema.encodeSync(schema)(bd)).toThrow()
}

const expectDecodeFail = (schema: Schema.Codec<BigDecimal.BigDecimal, number>, raw: unknown) => {
  expect(() => Schema.decodeUnknownSync(schema)(raw)).toThrow()
}

describe('Decimal.fromBigDecimal and Money.fromBigDecimal', () => {
  it('round-trips Decimal.fromBigDecimal and Money.fromBigDecimal across scales, signs, zero, and safe-int boundaries', () => {
    const Dec2 = Decimal.fromBigDecimal({ scale: 2 })
    const Usd = Money.fromBigDecimal('USD')
    const Jpy = Money.fromBigDecimal('JPY', { scale: 0 })
    const Kwd = Money.fromBigDecimal('KWD', { scale: 3 })

    const cases: ReadonlyArray<
      readonly [
        label: string,
        schema: Schema.Codec<BigDecimal.BigDecimal, number>,
        input: string,
        expectedUnits: number,
        expectedScale: number,
      ]
    > = [
      ['Decimal scale 2 positive', Dec2, '12.50', 1250, 2],
      ['Decimal scale 2 trailing zeros', Dec2, '12.500', 1250, 2],
      ['Decimal scale 2 integer input', Dec2, '42', 4200, 2],
      ['Decimal scale 2 negative', Dec2, '-99.05', -9905, 2],
      ['Decimal scale 2 zero', Dec2, '0', 0, 2],
      ['USD default scale 2', Usd, '19.99', 1999, 2],
      ['USD negative', Usd, '-0.01', -1, 2],
      ['JPY scale 0', Jpy, '500', 500, 0],
      ['JPY scale 0 negative', Jpy, '-1200', -1200, 0],
      ['KWD scale 3', Kwd, '1.234', 1234, 3],
      ['KWD scale 3 negative', Kwd, '-0.005', -5, 3],
    ]

    for (const [label, schema, input, expectedUnits, expectedScale] of cases) {
      const bd = BigDecimal.fromStringUnsafe(input)
      const units = readBigDecimal(Option.some(expectedScale), bd)
      expectTypeOf(units).toEqualTypeOf<Result.Result<number, Node.Refusal>>()
      expect(units, label).toEqual(Result.succeed(expectedUnits))
      const encoded = Schema.encodeSync(schema)(bd)
      expect(encoded, `${label} encode`).toBe(expectedUnits)
      expect(Object.is(encoded, -0), `${label} not -0`).toBe(false)

      const decoded = Schema.decodeSync(schema)(encoded)
      expect(BigDecimal.isBigDecimal(decoded), `${label} isBigDecimal`).toBe(true)
      expect(BigDecimal.equals(decoded, bd), `${label} round-trip equals`).toBe(true)
      expect(decoded.scale, `${label} decoded scale`).toBe(expectedScale)
    }

    // Safe integer boundaries (MAX_SAFE_INTEGER and MIN_SAFE_INTEGER)
    for (const boundary of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
      const bd = BigDecimal.make(BigInt(boundary), 2)
      expect(Schema.encodeSync(Usd)(bd)).toBe(boundary)
      const decoded = Schema.decodeSync(Usd)(boundary)
      expect(BigDecimal.equals(decoded, bd)).toBe(true)
    }

    // -0 decode, zero with larger raw scale, trailing-zero normalization at scale 0, and negative-scale BigDecimal
    const decodedNegZero = Schema.decodeSync(Usd)(-0)
    expect(BigDecimal.equals(decodedNegZero, BigDecimal.make(0n, 2))).toBe(true)
    expect(Object.is(Schema.encodeSync(Usd)(decodedNegZero), 0)).toBe(true)

    const zeroHighScale = Schema.encodeSync(Usd)(BigDecimal.make(0n, 5))
    expect(Object.is(zeroHighScale, 0)).toBe(true)

    expect(Schema.encodeSync(Jpy)(BigDecimal.make(100n, 2))).toBe(1)
    expect(BigDecimal.equals(Schema.decodeSync(Jpy)(1), BigDecimal.make(100n, 2))).toBe(true)

    const negScale = BigDecimal.make(5n, -2)
    expect(Schema.encodeSync(Usd)(negScale)).toBe(50000)
    expect(BigDecimal.equals(Schema.decodeSync(Usd)(50000), negScale)).toBe(true)

    // -0 scale normalizes to 0
    const negZeroScale = Decimal.fromBigDecimal({ scale: -0 })
    expect(Domain.domainOf(negZeroScale)).toEqual(Option.some({ kind: 'decimal', scale: 0 }))
    const dec0 = Schema.decodeSync(negZeroScale)(7)
    expect(Object.is(dec0.scale, 0)).toBe(true)
    expect(BigDecimal.equals(dec0, BigDecimal.fromStringUnsafe('7'))).toBe(true)
  })

  it('refuses invalid constructor arguments and non-safe-integer encoded inputs', () => {
    expect(() => Decimal.fromBigDecimal({ scale: -1 })).toThrow(/scale/)
    expect(() => Decimal.fromBigDecimal({ scale: 13 })).toThrow(/scale/)
    expect(() => Decimal.fromBigDecimal({ scale: 1.5 })).toThrow(/scale/)
    expect(() => Money.fromBigDecimal('')).toThrow(/currency/)
    expect(() => Money.fromBigDecimal('   ')).toThrow(/currency/)
    expect(() => Money.fromBigDecimal('USD', { scale: -1 })).toThrow(/scale/)
    expect(() => Money.fromBigDecimal('USD', { scale: 13 })).toThrow(/scale/)

    const Usd = Money.fromBigDecimal('USD')
    expectDecodeFail(Usd, 12.5)
    expectDecodeFail(Usd, Number.MAX_SAFE_INTEGER + 1)
    expectDecodeFail(Usd, Number.MIN_SAFE_INTEGER - 1)
    expectDecodeFail(Usd, Number.NaN)
    expectDecodeFail(Usd, Number.POSITIVE_INFINITY)
    expectDecodeFail(Usd, '1250')
  })

  it('has identical Artifact.schemaInterface on Schema.toEncoded as Money.make and Decimal.make', async () => {
    const pairs: ReadonlyArray<readonly [Schema.Top, Schema.Top]> = [
      [Schema.toEncoded(Money.fromBigDecimal('USD')), Money.make('USD')],
      [
        Schema.toEncoded(Money.fromBigDecimal('JPY', { scale: 0 })),
        Money.make('JPY', { scale: 0 }),
      ],
      [
        Schema.toEncoded(Money.fromBigDecimal('KWD', { scale: 3 })),
        Money.make('KWD', { scale: 3 }),
      ],
      [Schema.toEncoded(Decimal.fromBigDecimal()), Decimal.make()],
      [Schema.toEncoded(Decimal.fromBigDecimal({ scale: 4 })), Decimal.make({ scale: 4 })],
    ]

    for (const [encodedSide, intDomain] of pairs) {
      const a = await Effect.runPromise(Artifact.schemaInterface(encodedSide))
      const b = await Effect.runPromise(Artifact.schemaInterface(intDomain))
      expect(a).toEqual(b)
      const fpA = await Effect.runPromise(Artifact.schemaFingerprint(encodedSide))
      const fpB = await Effect.runPromise(Artifact.schemaFingerprint(intDomain))
      expect(fpA).toBe(fpB)
    }
  })

  it('exposes metakit/domain annotation and heldFormOf / readHeldValue exact minor units', () => {
    const Dec2 = Decimal.fromBigDecimal({ scale: 2 })
    const Usd = Money.fromBigDecimal('USD')
    const Jpy = Money.fromBigDecimal('JPY', { scale: 0 })

    expect(Domain.domainOf(Dec2)).toEqual(Option.some({ kind: 'decimal', scale: 2 }))
    expect(Domain.domainOf(Schema.toEncoded(Dec2))).toEqual(
      Option.some({ kind: 'decimal', scale: 2 }),
    )
    expect(Domain.domainOf(Usd)).toEqual(Option.some({ kind: 'money', currency: 'USD', scale: 2 }))
    expect(Domain.domainOf(Schema.toEncoded(Usd))).toEqual(
      Option.some({ kind: 'money', currency: 'USD', scale: 2 }),
    )

    const decForm = heldFormOf(Dec2.ast)
    expect(decForm).toEqual(Option.some(HeldForm.BigDecimal({ scale: Option.some(2) })))
    if (Option.isSome(decForm)) {
      expect(readHeldValue(decForm.value, BigDecimal.fromStringUnsafe('12.34'))).toEqual(
        Result.succeed(1234),
      )
      expect(readHeldValue(decForm.value, BigDecimal.fromStringUnsafe('-0.05'))).toEqual(
        Result.succeed(-5),
      )
    }

    const usdForm = heldFormOf(Usd.ast)
    expect(usdForm).toEqual(Option.some(HeldForm.BigDecimal({ scale: Option.some(2) })))
    if (Option.isSome(usdForm)) {
      expect(readHeldValue(usdForm.value, BigDecimal.fromStringUnsafe('19.99'))).toEqual(
        Result.succeed(1999),
      )
    }

    const jpyForm = heldFormOf(Jpy.ast)
    expect(jpyForm).toEqual(Option.some(HeldForm.BigDecimal({ scale: Option.some(0) })))
    if (Option.isSome(jpyForm)) {
      expect(readHeldValue(jpyForm.value, BigDecimal.fromStringUnsafe('500'))).toEqual(
        Result.succeed(500),
      )
    }
  })

  it('refuses excess fractional digits and safe-integer overflow with zero rounding', () => {
    const Dec2 = Decimal.fromBigDecimal({ scale: 2 })
    const Usd = Money.fromBigDecimal('USD')
    const Jpy = Money.fromBigDecimal('JPY', { scale: 0 })
    const Kwd = Money.fromBigDecimal('KWD', { scale: 3 })

    // Zero rounding: excess fractional digits must fail, never round to 1234 or 1235
    expectEncodeFail(Dec2, BigDecimal.fromStringUnsafe('12.345'))
    expectEncodeFail(Usd, BigDecimal.fromStringUnsafe('12.345'))
    expectEncodeFail(Usd, BigDecimal.fromStringUnsafe('-12.345'))
    expectEncodeFail(Jpy, BigDecimal.fromStringUnsafe('500.5'))
    expectEncodeFail(Kwd, BigDecimal.fromStringUnsafe('1.2345'))

    // Safe-integer overflow
    expectEncodeFail(Dec2, BigDecimal.make(BigInt(Number.MAX_SAFE_INTEGER) + 1n, 2))
    expectEncodeFail(Usd, BigDecimal.make(BigInt(Number.MIN_SAFE_INTEGER) - 1n, 2))
    expectEncodeFail(Usd, BigDecimal.fromStringUnsafe('100000000000000'))
    expectEncodeFail(Usd, BigDecimal.make(1n, -16))
    expectEncodeFail(Jpy, BigDecimal.make(1n, -16))
  })

  it('evaluates, proves, and lowers SQL over Schema.toEncoded(Money.fromBigDecimal) in exact integers', async () => {
    const UsdEncoded = Schema.toEncoded(Money.fromBigDecimal('USD'))
    const Order = Schema.Struct({
      subtotal: UsdEncoded,
      discount: UsdEncoded,
    }).pipe(
      Expr.refine($ =>
        Expr.all(Ord.gte($.subtotal, 0), Ord.gte($.discount, 0), Ord.lte($.discount, $.subtotal)),
      ),
    )

    const $ = Path.forSchema(Order)
    const net = Num.sub($.subtotal, $.discount)

    // Expr.evaluate in exact minor units
    expect(Expr.evaluate(net, { subtotal: 1999, discount: 250 })).toBe(1749)

    // Prove.invariant: subtotal - discount >= 0
    const nonNegativeNet = Ord.gte(net, 0)
    const verdict = await Effect.runPromise(Prove.invariant(Order, nonNegativeNet))
    expect(Verdict.isTrue(verdict)).toBe(true)

    // Sql.toWhere over encoded integer column
    const predicate = Expr.in({ row: Order }, ({ row }) =>
      Ord.gte(Num.sub(row.subtotal, row.discount), 1000),
    )
    const where = Sql.toWhere(predicate)
    expect(Result.isSuccess(where)).toBe(true)
    if (Result.isSuccess(where)) {
      expect(where.success.params).toContain(1000)
      expect(where.success.text).toContain('"subtotal"')
      expect(where.success.text).toContain('"discount"')
    }
  })
})
