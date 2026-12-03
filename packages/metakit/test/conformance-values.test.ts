import { Option, Schema } from 'effect'
import { describe, expect, test } from 'vitest'
import { valuesForSchema } from '../src/conformanceValues.js'
import * as Id from '../src/domain/id.js'
import { sampleArg } from '../src/operationChecksSamples.js'

const VariantA = Schema.TaggedStruct('Alpha', {
  count: Schema.Int,
})

const VariantB = Schema.TaggedStruct('Beta', {
  label: Schema.String,
})

const RichState = Schema.Struct({
  intField: Schema.Int,
  boundedInt: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 9 })),
  finiteField: Schema.Finite,
  numberField: Schema.Number,
  textField: Schema.String,
  boolField: Schema.Boolean,
  nullableInt: Schema.NullOr(Schema.Int),
  optionalInt: Schema.Option(Schema.Int),
  omittableInt: Schema.optionalKey(Schema.Int),
  intList: Schema.Array(Schema.Int),
  nestedList: Schema.Array(Schema.Array(Schema.Int)),
  pair: Schema.Tuple([Schema.Int, Schema.String]),
  phase: Schema.Union([VariantA, VariantB]),
  nested: Schema.Struct({
    score: Schema.Int,
  }),
})

describe('valuesForSchema', () => {
  test('is deterministic for a given seed', () => {
    const first = valuesForSchema(RichState, { seed: 42, count: 12, size: 6 })
    const second = valuesForSchema(RichState, { seed: 42, count: 12, size: 6 })
    expect(first.arbitraryError).toEqual(Option.none())
    expect(first.drawnShapes).toEqual(second.drawnShapes)
    expect(first.values).toEqual(second.values)
  })

  test('admits 100% of values by Schema.is and draws every applicable shape on a rich Schema', () => {
    const report = valuesForSchema(RichState, { seed: 7, count: 16, size: 6 })
    const isRich = Schema.is(RichState)

    expect(report.arbitraryError).toEqual(Option.none())
    expect(report.values.length).toBeGreaterThan(0)
    for (const value of report.values) {
      expect(isRich(value)).toBe(true)
    }

    const expectedShapes = [
      'zero',
      'negativeZero',
      'nonFinite',
      'safeRangeEnd',
      'pastSafeRange',
      'tinyFloat',
      'checkBound',
      'emptyText',
      'nulText',
      'loneSurrogate',
      'controlText',
      'dottedKey',
      'paddedText',
      'booleanValue',
      'nullValue',
      'optionNone',
      'optionSome',
      'omittedKey',
      'emptyList',
      'singletonList',
      'listOfLists',
      'unionVariant',
    ]
    for (const shape of expectedShapes) {
      expect(report.drawnShapes[shape], `shape "${shape}" should be drawn`).toBeGreaterThan(0)
    }

    // Both union variants are actually present in the returned values.
    expect(report.values.some(v => v.phase._tag === 'Alpha')).toBe(true)
    expect(report.values.some(v => v.phase._tag === 'Beta')).toBe(true)
    // Negative zero is preserved as a distinct value from +0.
    expect(report.values.some(v => Object.is(v.intField, -0))).toBe(true)
    // Check bounds are injected.
    expect(report.values.some(v => v.boundedInt === 2)).toBe(true)
    expect(report.values.some(v => v.boundedInt === 9)).toBe(true)
  })

  test('filters out shapes not admitted by a narrower Schema', () => {
    const report = valuesForSchema(Schema.Int, { seed: 1, count: 8 })
    const isInt = Schema.is(Schema.Int)

    expect(report.arbitraryError).toEqual(Option.none())
    for (const value of report.values) {
      expect(isInt(value)).toBe(true)
    }
    expect(report.drawnShapes['negativeZero']).toBeGreaterThan(0)
    expect(report.drawnShapes['safeRangeEnd']).toBeGreaterThan(0)
    expect(report.drawnShapes['nonFinite']).toBeUndefined()
    expect(report.drawnShapes['pastSafeRange']).toBeUndefined()
    expect(report.drawnShapes['tinyFloat']).toBeUndefined()
    expect(report.values.some(v => Object.is(v, -0))).toBe(true)
    expect(report.values.some(v => Object.is(v, 0))).toBe(true)
  })

  test('reports Arbitrary.sampleEffect exhaustion explicitly instead of swallowing it', () => {
    const UserId = Id.make('User', { prefix: 'usr_' })
    const report = valuesForSchema(UserId, { seed: 1, count: 8, maxDiscards: 10 })

    expect(Option.isSome(report.arbitraryError)).toBe(true)
    if (Option.isSome(report.arbitraryError)) {
      expect(report.arbitraryError.value).toContain('exhausted')
    }
    const isUserId = Schema.is(UserId)
    for (const value of report.values) {
      expect(isUserId(value)).toBe(true)
    }
  })

  test('reports Arbitrary.schema compile errors explicitly', () => {
    const Uncompilable = Schema.declare((u): u is symbol => typeof u === 'symbol')
    const report = valuesForSchema(Uncompilable, { seed: 1, count: 4 })

    expect(Option.isSome(report.arbitraryError)).toBe(true)
    if (Option.isSome(report.arbitraryError)) {
      expect(report.arbitraryError.value).toContain('Arbitrary.schema failed')
    }
  })

  test('operationChecksSamples.sampleArg reports arbitraryError instead of bare catch', () => {
    const okSamples = sampleArg(Schema.Int, 1, 'strict')
    expect(okSamples.arbitraryError).toEqual(Option.none())
    expect(okSamples.seeded.length).toBeGreaterThan(0)

    const UserId = Id.make('User', { prefix: 'usr_' })
    const failedSamples = sampleArg(UserId, 1, 'strict')
    expect(Option.isSome(failedSamples.arbitraryError)).toBe(true)
    expect(failedSamples.seeded).toEqual(failedSamples.hand)
  })

  test('preserves distinct Date, Set, and Map values without collapsing to "{}"', () => {
    const dates = valuesForSchema(Schema.Date, { seed: 1, count: 10 })
    expect(dates.arbitraryError).toEqual(Option.none())
    expect(dates.values.length).toBeGreaterThan(1)

    const sets = valuesForSchema(Schema.ReadonlySet(Schema.Int), { seed: 1, count: 10 })
    expect(sets.arbitraryError).toEqual(Option.none())
    expect(sets.values.length).toBeGreaterThan(1)

    const maps = valuesForSchema(Schema.ReadonlyMap(Schema.String, Schema.Int), {
      seed: 1,
      count: 10,
    })
    expect(maps.arbitraryError).toEqual(Option.none())
    expect(maps.values.length).toBeGreaterThan(1)
  })

  test('operationChecksSamples.sampleArg includes stepped bounds for exclusiveMinimum/exclusiveMaximum', () => {
    const gtTen = Schema.Int.check(Schema.isGreaterThan(10))
    const gtSamples = sampleArg(gtTen, 1, 'strict')
    expect(gtSamples.hand).toContain(11)

    const ltTen = Schema.Int.check(Schema.isLessThan(10))
    const ltSamples = sampleArg(ltTen, 1, 'strict')
    expect(ltSamples.hand).toContain(9)
  })

  test('draws valid Schema examples first before Arbitrary draws and skips invalid examples', () => {
    const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      examples: [-5, 42, 7, 42],
    })
    const report = valuesForSchema(NonNeg, { seed: 1, count: 6 })
    expect(report.values.slice(0, 2)).toEqual([42, 7])
    expect(report.values.every(Schema.is(NonNeg))).toBe(true)

    const Direct = Schema.String.annotate({ examples: ['first-ex', 'second-ex'] })
    const directReport = valuesForSchema(Direct, { seed: 1, count: 4 })
    expect(directReport.values.slice(0, 2)).toEqual(['first-ex', 'second-ex'])

    const Form = Schema.Struct({
      code: Schema.String.annotate({ examples: ['ALPHA', 'BETA'] }),
      qty: NonNeg,
    })
    const formReport = valuesForSchema(Form, { seed: 1, count: 4 })
    expect(formReport.values[0]).toEqual({ code: 'ALPHA', qty: 42 })
    expect(formReport.values.slice(0, 3).map(v => v.code)).toContain('BETA')
    expect(formReport.values.slice(0, 3).map(v => v.qty)).toContain(7)
  })
})
