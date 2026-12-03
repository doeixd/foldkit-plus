import { BigDecimal, DateTime, Duration, HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  DATE_MAX_EPOCH_MILLIS,
  DATE_MIN_EPOCH_MILLIS,
  HeldForm,
  heldFormOf,
  readHeldValue,
} from '../src/heldForms.js'
import * as Node from '../src/node.js'

const expectForm = (schema: Schema.Top): HeldForm => {
  const form = heldFormOf(schema.ast)
  expect(Option.isSome(form)).toBe(true)
  return Option.getOrThrow(form)
}

const expectOk = (form: HeldForm, value: unknown): unknown => {
  const result = readHeldValue(form, value)
  expect(Result.isSuccess(result)).toBe(true)
  return Result.getOrThrow(result)
}

const expectRefusal = (
  form: HeldForm,
  value: unknown,
  reason: Node.Refusal['reason'],
  detailPattern?: RegExp,
): Node.Refusal => {
  const result = readHeldValue(form, value)
  expect(Result.isFailure(result)).toBe(true)
  if (Result.isSuccess(result)) throw new Error('expected refusal')
  expect(Node.isRefusal(result.failure)).toBe(true)
  expect(result.failure.reason).toBe(reason)
  if (detailPattern !== undefined) {
    expect(result.failure.detail).toMatch(detailPattern)
  }
  return result.failure
}

describe('heldFormOf', () => {
  it('returns none for ordinary schemas without host wrappers', () => {
    for (const schema of [
      Schema.Int,
      Schema.String,
      Schema.Boolean,
      Schema.Array(Schema.Int),
      Schema.Struct({ a: Schema.Int }),
    ]) {
      expect(Option.isNone(heldFormOf(schema.ast))).toBe(true)
    }
  })

  it('recognizes Option and OptionFromNullOr via absenceOf', () => {
    for (const schema of [Schema.Option(Schema.Int), Schema.OptionFromNullOr(Schema.Int)]) {
      const form = expectForm(schema)
      expect(form._tag).toBe('Option')
      if (form._tag === 'Option') {
        expect(form.absence.isOption).toBe(true)
        expect(form.inner).toBe(Schema.Int.ast)
      }
    }
  })

  it('recognizes Timestamp forms for Date, DateFromMillis, DateTimeUtc, and DateTimeUtcFromMillis', () => {
    expect(expectForm(Schema.Date)).toEqual(HeldForm.Timestamp({ kind: 'Date' }))
    expect(expectForm(Schema.DateFromMillis)).toEqual(HeldForm.Timestamp({ kind: 'Date' }))
    expect(expectForm(Schema.DateTimeUtc)).toEqual(HeldForm.Timestamp({ kind: 'DateTimeUtc' }))
    expect(expectForm(Schema.DateTimeUtcFromMillis)).toEqual(
      HeldForm.Timestamp({ kind: 'DateTimeUtc' }),
    )
  })

  it('recognizes Duration and DurationFromMillis', () => {
    expect(expectForm(Schema.Duration)).toEqual(HeldForm.Duration())
    expect(expectForm(Schema.DurationFromMillis)).toEqual(HeldForm.Duration())
  })

  it('recognizes BigDecimal with annotations, checks, suspended outer annotations, and -0 scale normalization', () => {
    expect(expectForm(Schema.BigDecimal)).toEqual(HeldForm.BigDecimal({ scale: Option.none() }))

    const dec2 = Schema.BigDecimal.annotate({
      'metakit/domain': { kind: 'decimal', scale: 2 },
    } as Schema.Annotations.Annotations)
    expect(expectForm(dec2)).toEqual(HeldForm.BigDecimal({ scale: Option.some(2) }))

    const usd = Schema.BigDecimal.annotate({
      'metakit/domain': { kind: 'money', currency: 'USD', scale: 2 },
    } as Schema.Annotations.Annotations)
    expect(expectForm(usd)).toEqual(HeldForm.BigDecimal({ scale: Option.some(2) }))

    const negZeroScale = Schema.BigDecimal.annotate({
      'metakit/domain': { kind: 'decimal', scale: -0 },
    } as Schema.Annotations.Annotations)
    const negZeroForm = expectForm(negZeroScale)
    expect(negZeroForm._tag).toBe('BigDecimal')
    if (negZeroForm._tag === 'BigDecimal') {
      expect(Option.isSome(negZeroForm.scale)).toBe(true)
      expect(Object.is(Option.getOrThrow(negZeroForm.scale), 0)).toBe(true)
    }

    const viaCheck = Schema.BigDecimal.check(
      Schema.makeFilter(() => true, {
        'metakit/domain': { kind: 'decimal', scale: 3 },
      } as Schema.Annotations.Annotations),
    )
    expect(expectForm(viaCheck)).toEqual(HeldForm.BigDecimal({ scale: Option.some(3) }))

    const suspendedAnnotated = Schema.suspend(() => Schema.BigDecimal).annotate({
      'metakit/domain': { kind: 'decimal', scale: 4 },
    } as Schema.Annotations.Annotations)
    expect(expectForm(suspendedAnnotated)).toEqual(HeldForm.BigDecimal({ scale: Option.some(4) }))
  })

  it('recognizes ReadonlySet and HashSet with element AST', () => {
    const rs = expectForm(Schema.ReadonlySet(Schema.String))
    expect(rs._tag).toBe('Set')
    if (rs._tag === 'Set') {
      expect(rs.kind).toBe('ReadonlySet')
      expect(rs.element).toBe(Schema.String.ast)
    }

    const hs = expectForm(Schema.HashSet(Schema.Int))
    expect(hs._tag).toBe('Set')
    if (hs._tag === 'Set') {
      expect(hs.kind).toBe('HashSet')
      expect(hs.element).toBe(Schema.Int.ast)
    }
  })

  it('explicitly refuses BigInt, zoned DateTime, TimeZone schemas, and Rational by name', () => {
    const refusedCases: ReadonlyArray<readonly [Schema.Top, string]> = [
      [Schema.BigInt, 'BigInt'],
      [Schema.DateTimeZoned, 'DateTime.Zoned'],
      [Schema.TimeZone, 'DateTime.TimeZone'],
      [Schema.TimeZoneOffset, 'DateTime.TimeZone.Offset'],
      [Schema.TimeZoneNamed, 'DateTime.TimeZone.Named'],
      [Schema.Rational, 'Rational'],
    ]
    for (const [schema, expectedName] of refusedCases) {
      const form = expectForm(schema)
      expect(form._tag).toBe('Refused')
      if (form._tag === 'Refused') {
        expect(form.name).toBe(expectedName)
        expect(form.reason.length).toBeGreaterThan(0)
      }
      expectRefusal(form, null, 'unsupported', new RegExp(expectedName.replaceAll('.', '\\.')))
    }
  })

  it('unwraps suspended schemas and terminates on cyclic Schema.suspend', () => {
    const suspended = Schema.suspend(() => Schema.DateTimeUtcFromMillis)
    expect(expectForm(suspended)).toEqual(HeldForm.Timestamp({ kind: 'DateTimeUtc' }))

    const cyclic: Schema.Top = Schema.suspend(() => cyclic)
    expect(Option.isNone(heldFormOf(cyclic.ast))).toBe(true)
  })
})

describe('readHeldValue', () => {
  it('reads Option values including nested held forms and refuses non-Option values', () => {
    const intOpt = expectForm(Schema.Option(Schema.Int))
    expect(expectOk(intOpt, Option.some(42))).toBe(42)
    expect(expectOk(intOpt, Option.none())).toBeNull()
    expect(expectOk(intOpt, null)).toBeNull()
    expect(expectOk(intOpt, undefined)).toBeNull()
    expectRefusal(intOpt, 42, 'ill-typed')

    const tsOpt = expectForm(Schema.Option(Schema.DateTimeUtc))
    expect(expectOk(tsOpt, Option.none())).toBeNull()
    expect(expectOk(tsOpt, Option.some(DateTime.makeUnsafe(1_700_000_000_000)))).toBe(
      1_700_000_000_000,
    )
    expectRefusal(
      tsOpt,
      Option.some(DateTime.makeZonedUnsafe(0, { timeZone: 'UTC' })),
      'ill-typed',
    )

    const durOpt = expectForm(Schema.Option(Schema.Duration))
    expectRefusal(durOpt, Option.some(Duration.infinity), 'non-finite')
  })

  it('reads DateTime.Utc timestamps within Date bounds, normalizes -0, and refuses invalid/out-of-range/zoned', () => {
    const form = expectForm(Schema.DateTimeUtcFromMillis)
    expect(Object.is(expectOk(form, DateTime.makeUnsafe(-0)), 0)).toBe(true)
    expect(expectOk(form, DateTime.makeUnsafe(1_700_000_000_000))).toBe(1_700_000_000_000)
    expect(expectOk(form, DateTime.makeUnsafe(DATE_MIN_EPOCH_MILLIS))).toBe(DATE_MIN_EPOCH_MILLIS)
    expect(expectOk(form, DateTime.makeUnsafe(DATE_MAX_EPOCH_MILLIS))).toBe(DATE_MAX_EPOCH_MILLIS)

    const zoned = DateTime.makeZonedUnsafe(0, { timeZone: 'UTC' })
    expectRefusal(form, zoned, 'ill-typed')
    expectRefusal(form, new Date(0), 'ill-typed')

    const forgedNaN = Object.assign(Object.create(DateTime.makeUnsafe(0)), {
      epochMilliseconds: Number.NaN,
    })
    expectRefusal(form, forgedNaN, 'non-finite')

    const forgedFractional = Object.assign(Object.create(DateTime.makeUnsafe(0)), {
      epochMilliseconds: 100.5,
    })
    expectRefusal(form, forgedFractional, 'ill-typed')

    const forgedPastMax = Object.assign(Object.create(DateTime.makeUnsafe(0)), {
      epochMilliseconds: DATE_MAX_EPOCH_MILLIS + 1,
    })
    expectRefusal(form, forgedPastMax, 'unsafe-integer')

    const forgedBeforeMin = Object.assign(Object.create(DateTime.makeUnsafe(0)), {
      epochMilliseconds: DATE_MIN_EPOCH_MILLIS - 1,
    })
    expectRefusal(form, forgedBeforeMin, 'unsafe-integer')
  })

  it('reads valid Date timestamps, normalizes -0, and refuses Invalid Date and non-Date values', () => {
    const form = expectForm(Schema.Date)
    expect(Object.is(expectOk(form, new Date(-0)), 0)).toBe(true)
    expect(expectOk(form, new Date(DATE_MIN_EPOCH_MILLIS))).toBe(DATE_MIN_EPOCH_MILLIS)
    expect(expectOk(form, new Date(DATE_MAX_EPOCH_MILLIS))).toBe(DATE_MAX_EPOCH_MILLIS)
    expectRefusal(form, new Date(Number.NaN), 'non-finite')
    expectRefusal(form, DateTime.makeUnsafe(0), 'ill-typed')
  })

  it('reads exact finite millisecond Durations, normalizes -0, and refuses infinite, sub-millisecond, and unsafe Durations without rounding', () => {
    const form = expectForm(Schema.Duration)
    expect(expectOk(form, Duration.zero)).toBe(0)
    expect(Object.is(expectOk(form, Duration.millis(-0)), 0)).toBe(true)
    expect(expectOk(form, Duration.millis(250))).toBe(250)
    expect(expectOk(form, Duration.seconds(3))).toBe(3000)
    expect(expectOk(form, Duration.nanos(2_000_000n))).toBe(2)
    expect(expectOk(form, Duration.nanos(-5_000_000n))).toBe(-5)
    expect(expectOk(form, Duration.nanos(BigInt(Number.MIN_SAFE_INTEGER) * 1_000_000n))).toBe(
      Number.MIN_SAFE_INTEGER,
    )

    expectRefusal(form, Duration.infinity, 'non-finite', /infinity/i)
    expectRefusal(form, Duration.negativeInfinity, 'non-finite', /negativeInfinity/i)
    expectRefusal(form, Duration.nanos(1n), 'ill-typed')
    expectRefusal(form, Duration.nanos(-1n), 'ill-typed')
    expectRefusal(form, Duration.nanos(-5_000_001n), 'ill-typed')
    expectRefusal(form, Duration.millis(1.5), 'ill-typed')
    // Must not round off 1ns even when Duration.toMillis() would round in floating point
    expectRefusal(
      form,
      Duration.nanos(BigInt(Number.MAX_SAFE_INTEGER) * 1_000_000n + 1n),
      'ill-typed',
    )
    expectRefusal(
      form,
      Duration.nanos((BigInt(Number.MAX_SAFE_INTEGER) + 1n) * 1_000_000n),
      'unsafe-integer',
    )
    expectRefusal(
      form,
      Duration.nanos((BigInt(Number.MIN_SAFE_INTEGER) - 1n) * 1_000_000n),
      'unsafe-integer',
    )
    expectRefusal(form, Duration.millis(Number.MAX_SAFE_INTEGER + 2), 'unsafe-integer')
    expectRefusal(form, 100, 'ill-typed')
  })

  it('reads BigDecimal to exact integer units, validates targetScale, and refuses excess digits or overflow without rounding', () => {
    const bare = expectForm(Schema.BigDecimal)
    expectRefusal(bare, BigDecimal.fromStringUnsafe('12.50'), 'unsupported')

    // Direct invalid targetScale must be refused even for zero
    for (const badScale of [1.5, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const badForm = HeldForm.BigDecimal({ scale: Option.some(badScale) })
      expectRefusal(badForm, BigDecimal.fromStringUnsafe('0'), 'ill-typed', /scale/)
      expectRefusal(badForm, BigDecimal.fromStringUnsafe('1'), 'ill-typed', /scale/)
    }

    const scaled = expectForm(
      Schema.BigDecimal.annotate({
        'metakit/domain': { kind: 'decimal', scale: 2 },
      } as Schema.Annotations.Annotations),
    )
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('12.50'))).toBe(1250)
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('12.5000'))).toBe(1250)
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('-0.05'))).toBe(-5)
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('0.000'))).toBe(0)
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('100'))).toBe(10000)
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('90071992547409.91'))).toBe(
      Number.MAX_SAFE_INTEGER,
    )
    expect(expectOk(scaled, BigDecimal.fromStringUnsafe('-90071992547409.91'))).toBe(
      Number.MIN_SAFE_INTEGER,
    )

    // targetScale = 15 fits 1n (1e15 <= MAX_SAFE_INTEGER), targetScale = 16 overflows (1e16 > MAX_SAFE_INTEGER)
    const scale15 = HeldForm.BigDecimal({ scale: Option.some(15) })
    const scale16 = HeldForm.BigDecimal({ scale: Option.some(16) })
    const scale20 = HeldForm.BigDecimal({ scale: Option.some(20) })
    expect(expectOk(scale15, BigDecimal.make(1n, 0))).toBe(1_000_000_000_000_000)
    expectRefusal(scale16, BigDecimal.make(1n, 0), 'unsafe-integer')
    expect(expectOk(scale20, BigDecimal.make(0n, 0))).toBe(0)

    // Excess fractional digits refused, never rounded
    expectRefusal(scaled, BigDecimal.fromStringUnsafe('12.505'), 'ill-typed', /fractional digits/)
    // Overflow past safe integer range (both upper and lower bounds, and huge negative scale)
    expectRefusal(scaled, BigDecimal.fromStringUnsafe('90071992547409.92'), 'unsafe-integer')
    expectRefusal(scaled, BigDecimal.fromStringUnsafe('-90071992547409.92'), 'unsafe-integer')
    expectRefusal(scaled, BigDecimal.make(1n, -1_000_000), 'unsafe-integer')
    expectRefusal(scaled, 12.5, 'ill-typed')
  })

  it('reads ReadonlySet and HashSet into canonical order-independent arrays with recursive conversion and portability checks', () => {
    const rsStr = expectForm(Schema.ReadonlySet(Schema.String))
    expect(expectOk(rsStr, new Set(['b', 'a']))).toEqual(['a', 'b'])
    expect(expectOk(rsStr, new Set(['a', 'b']))).toEqual(['a', 'b'])
    expect(expectOk(rsStr, new Set())).toEqual([])
    expectRefusal(rsStr, new Set(['ok', 'bad\0nul']), 'unportable')
    expectRefusal(rsStr, ['a', 'b'], 'ill-typed')

    const rsNum = expectForm(Schema.ReadonlySet(Schema.Number))
    const numOut = expectOk(rsNum, new Set([3, -0, 1])) as ReadonlyArray<number>
    expect(numOut).toEqual([0, 1, 3])
    expect(Object.is(numOut[0], 0)).toBe(true)
    expectRefusal(rsNum, new Set([1, Number.NaN]), 'non-finite')
    expectRefusal(rsNum, new Set([1, Number.POSITIVE_INFINITY]), 'non-finite')

    const hsInt = expectForm(Schema.HashSet(Schema.Int))
    expect(expectOk(hsInt, HashSet.make(2, 1))).toEqual([1, 2])
    expect(expectOk(hsInt, HashSet.make(1, 2))).toEqual([1, 2])
    expectRefusal(hsInt, new Set([1, 2]), 'ill-typed')

    // Nested held form inside ReadonlySet
    const rsTs = expectForm(Schema.ReadonlySet(Schema.DateTimeUtc))
    expect(
      expectOk(rsTs, new Set([DateTime.makeUnsafe(2000), DateTime.makeUnsafe(1000)])),
    ).toEqual([1000, 2000])
    expectRefusal(
      rsTs,
      new Set([DateTime.makeZonedUnsafe(0, { timeZone: 'UTC' })]),
      'ill-typed',
    )
  })
})
