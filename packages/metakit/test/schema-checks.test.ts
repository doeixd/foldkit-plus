import { BigDecimal, Option, Schema, type SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Text from '../src/domain/text.js'
import * as Node from '../src/node.js'
import { evalNode } from '../src/ops/eval.js'
import { CheckMeaning, KNOWN_CHECK_IDS, readCheck, SCHEMA_CHECKS } from '../src/schemaChecks.js'

const SELF = Node.Path({ segments: [], ast: Option.none() })

const collectChecks = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>>,
  out: Array<SchemaAST.Check<unknown>> = [],
): ReadonlyArray<SchemaAST.Check<unknown>> => {
  for (const check of checks) {
    out.push(check)
    if (check._tag === 'FilterGroup') collectChecks(check.checks, out)
  }
  return out
}

const lastCheck = (schema: Schema.Top): SchemaAST.Check<unknown> => {
  const checks = schema.ast.checks ?? []
  const last = checks[checks.length - 1]
  if (last === undefined) throw new Error('expected at least one check on schema')
  return last
}

describe('schemaChecks', () => {
  it('registers every Effect Schema is* check carrying a representation id', () => {
    const nonCheckExports = new Set(['is', 'isSchema', 'isSchemaError'])
    const d = new Date(0)
    const bd = BigDecimal.fromBigInt(1n)

    const constructors: Readonly<Record<string, () => SchemaAST.Check<any>>> = {
      isAscii: () => Schema.isAscii(),
      isBase64: () => Schema.isBase64(),
      isBase64Url: () => Schema.isBase64Url(),
      isBetween: () => Schema.isBetween({ minimum: 0, maximum: 10 }),
      isBetweenBigDecimal: () => Schema.isBetweenBigDecimal({ minimum: bd, maximum: bd }),
      isBetweenBigInt: () => Schema.isBetweenBigInt({ minimum: 0n, maximum: 10n }),
      isBetweenCodePoints: () => Schema.isBetweenCodePoints(1, 5),
      isBetweenDate: () => Schema.isBetweenDate({ minimum: d, maximum: d }),
      isBetweenLength: () => Schema.isBetweenLength(1, 5),
      isBetweenProperties: () => Schema.isBetweenProperties(1, 5),
      isBetweenSize: () => Schema.isBetweenSize(1, 5),
      isCapitalized: () => Schema.isCapitalized(),
      isEndingWith: () => Schema.isEndingWith('a'),
      isFinite: () => Schema.isFinite(),
      isGUID: () => Schema.isGUID(),
      isGreaterThan: () => Schema.isGreaterThan(0),
      isGreaterThanBigDecimal: () => Schema.isGreaterThanBigDecimal(bd),
      isGreaterThanBigInt: () => Schema.isGreaterThanBigInt(0n),
      isGreaterThanDate: () => Schema.isGreaterThanDate(d),
      isGreaterThanOrEqualTo: () => Schema.isGreaterThanOrEqualTo(0),
      isGreaterThanOrEqualToBigDecimal: () => Schema.isGreaterThanOrEqualToBigDecimal(bd),
      isGreaterThanOrEqualToBigInt: () => Schema.isGreaterThanOrEqualToBigInt(0n),
      isGreaterThanOrEqualToDate: () => Schema.isGreaterThanOrEqualToDate(d),
      isIncluding: () => Schema.isIncluding('a'),
      isInt: () => Schema.isInt(),
      isInt32: () => Schema.isInt32(),
      isLessThan: () => Schema.isLessThan(10),
      isLessThanBigDecimal: () => Schema.isLessThanBigDecimal(bd),
      isLessThanBigInt: () => Schema.isLessThanBigInt(10n),
      isLessThanDate: () => Schema.isLessThanDate(d),
      isLessThanOrEqualTo: () => Schema.isLessThanOrEqualTo(10),
      isLessThanOrEqualToBigDecimal: () => Schema.isLessThanOrEqualToBigDecimal(bd),
      isLessThanOrEqualToBigInt: () => Schema.isLessThanOrEqualToBigInt(10n),
      isLessThanOrEqualToDate: () => Schema.isLessThanOrEqualToDate(d),
      isLowercased: () => Schema.isLowercased(),
      isMaxCodePoints: () => Schema.isMaxCodePoints(5),
      isMaxLength: () => Schema.isMaxLength(5),
      isMaxProperties: () => Schema.isMaxProperties(5),
      isMaxSize: () => Schema.isMaxSize(5),
      isMinCodePoints: () => Schema.isMinCodePoints(1),
      isMinLength: () => Schema.isMinLength(1),
      isMinProperties: () => Schema.isMinProperties(1),
      isMinSize: () => Schema.isMinSize(1),
      isMultipleOf: () => Schema.isMultipleOf(2),
      isNonEmpty: () => Schema.isNonEmpty(),
      isPattern: () => Schema.isPattern(/a/),
      isPropertyNames: () => Schema.isPropertyNames(Schema.String),
      isStartingWith: () => Schema.isStartingWith('a'),
      isStringBigInt: () => Schema.isStringBigInt(),
      isStringFinite: () => Schema.isStringFinite(),
      isStringSymbol: () => Schema.isStringSymbol(),
      isTrimmed: () => Schema.isTrimmed(),
      isULID: () => Schema.isULID(),
      isUUID: () => Schema.isUUID(),
      isUint32: () => Schema.isUint32(),
      isUncapitalized: () => Schema.isUncapitalized(),
      isUnique: () => Schema.isUnique(),
      isUniqueKey: () => Schema.isUniqueKey(),
      isUppercased: () => Schema.isUppercased(),
    }

    const exportedIs = Object.keys(Schema).filter(
      key => key.startsWith('is') && !nonCheckExports.has(key),
    )
    const missingFromTest = exportedIs.filter(key => !(key in constructors))
    expect(missingFromTest).toEqual([])

    const discoveredIds = new Set<string>()
    for (const build of Object.values(constructors)) {
      for (const check of collectChecks([build()])) {
        const repId = check.annotations?.representation?.id
        if (repId !== undefined) discoveredIds.add(repId)
      }
    }

    const unregistered = [...discoveredIds].filter(id => !KNOWN_CHECK_IDS.has(id))
    expect(unregistered).toEqual([])
    expect(discoveredIds.size).toBe(51)

    // MetaKit domain check IDs are also registered.
    expect(KNOWN_CHECK_IDS.has('metakit/text/noNul')).toBe(true)
    expect(KNOWN_CHECK_IDS.has('metakit/ordinal')).toBe(true)
    expect(KNOWN_CHECK_IDS.has('metakit/id')).toBe(true)
    expect(KNOWN_CHECK_IDS.has('metakit/keyed')).toBe(true)
    expect(KNOWN_CHECK_IDS.size).toBe(Object.keys(SCHEMA_CHECKS).length)
  })

  it('classifies Kind checks accurately', () => {
    const intMeaning = readCheck(Schema.isInt(), SELF, Schema.Int.ast)
    expect(CheckMeaning.$is('Kind')(intMeaning)).toBe(true)
    if (CheckMeaning.$is('Kind')(intMeaning)) {
      expect(intMeaning.id).toBe('effect/schema/isInt')
      expect(intMeaning.kind).toBe('int')
    }

    const finiteMeaning = readCheck(Schema.isFinite(), SELF, Schema.Finite.ast)
    expect(CheckMeaning.$is('Kind')(finiteMeaning)).toBe(true)
    if (CheckMeaning.$is('Kind')(finiteMeaning)) {
      expect(finiteMeaning.id).toBe('effect/schema/isFinite')
      expect(finiteMeaning.kind).toBe('finite')
    }

    const noNulMeaning = readCheck(lastCheck(Text.schema), SELF, Text.schema.ast)
    expect(CheckMeaning.$is('Kind')(noNulMeaning)).toBe(true)
    if (CheckMeaning.$is('Kind')(noNulMeaning)) {
      expect(noNulMeaning.id).toBe('metakit/text/noNul')
      expect(noNulMeaning.kind).toBe('noNul')
    }
  })

  describe('Term entries agree with Schema.is under evalNode', () => {
    const cases: ReadonlyArray<{
      readonly name: string
      readonly schema: Schema.Top
      readonly passing: ReadonlyArray<unknown>
      readonly failing: ReadonlyArray<unknown>
    }> = [
      {
        name: 'isGreaterThan',
        schema: Schema.Number.check(Schema.isGreaterThan(5)),
        passing: [5.1, 6, 100],
        failing: [-10, 0, 5],
      },
      {
        name: 'isGreaterThanOrEqualTo',
        schema: Schema.Number.check(Schema.isGreaterThanOrEqualTo(5)),
        passing: [5, 5.1, 100],
        failing: [-10, 0, 4.99],
      },
      {
        name: 'isLessThan',
        schema: Schema.Number.check(Schema.isLessThan(10)),
        passing: [-5, 0, 9.9],
        failing: [10, 10.1, 50],
      },
      {
        name: 'isLessThanOrEqualTo',
        schema: Schema.Number.check(Schema.isLessThanOrEqualTo(10)),
        passing: [-5, 0, 10],
        failing: [10.01, 11, 50],
      },
      {
        name: 'isBetween (inclusive)',
        schema: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
        passing: [1, 3, 5],
        failing: [0, 0.99, 5.01, 6],
      },
      {
        name: 'isBetween (exclusive)',
        schema: Schema.Number.check(
          Schema.isBetween({
            minimum: 1,
            maximum: 5,
            exclusiveMinimum: true,
            exclusiveMaximum: true,
          }),
        ),
        passing: [1.01, 3, 4.99],
        failing: [0, 1, 5, 6],
      },
      {
        name: 'isMultipleOf on Schema.Int',
        schema: Schema.Int.check(Schema.isMultipleOf(3)),
        passing: [-6, -3, 0, 3, 9],
        failing: [-5, -1, 1, 2, 4, 7],
      },
      {
        name: 'isStartingWith',
        schema: Text.schema.check(Schema.isStartingWith('pre_')),
        passing: ['pre_', 'pre_abc', 'pre_😀'],
        failing: ['', 'pre', '_pre_', 'PRE_abc'],
      },
      {
        name: 'isEndingWith',
        schema: Text.schema.check(Schema.isEndingWith('_end')),
        passing: ['_end', 'abc_end', '😀_end'],
        failing: ['', 'end', '_end_', 'abc_END'],
      },
      {
        name: 'isIncluding',
        schema: Text.schema.check(Schema.isIncluding('mid')),
        passing: ['mid', 'a_mid_b', '😀mid😀'],
        failing: ['', 'mi', 'MID', 'm_i_d'],
      },
      {
        name: 'array isMinLength',
        schema: Schema.Array(Schema.Int).check(Schema.isMinLength(2)),
        passing: [
          [1, 2],
          [1, 2, 3],
        ],
        failing: [[], [1]],
      },
      {
        name: 'array isMaxLength',
        schema: Schema.Array(Schema.Int).check(Schema.isMaxLength(2)),
        passing: [[], [1], [1, 2]],
        failing: [
          [1, 2, 3],
          [1, 2, 3, 4],
        ],
      },
      {
        name: 'array isBetweenLength',
        schema: Schema.Array(Schema.Int).check(Schema.isBetweenLength(1, 3)),
        passing: [[1], [1, 2], [1, 2, 3]],
        failing: [[], [1, 2, 3, 4]],
      },
      {
        name: 'string isMinCodePoints (with astral Unicode)',
        schema: Text.schema.check(Schema.isMinCodePoints(2)),
        passing: ['ab', '😀😀', 'a😀'],
        failing: ['', 'a', '😀'],
      },
      {
        name: 'string isMaxCodePoints (with astral Unicode)',
        schema: Text.schema.check(Schema.isMaxCodePoints(2)),
        passing: ['', 'a', '😀', '😀😀', 'ab'],
        failing: ['abc', '😀😀😀', 'a😀b'],
      },
      {
        name: 'string isBetweenCodePoints (with astral Unicode)',
        schema: Text.schema.check(Schema.isBetweenCodePoints(1, 2)),
        passing: ['a', '😀', 'ab', '😀😀'],
        failing: ['', 'abc', '😀😀😀'],
      },
    ]

    for (const { name, schema, passing, failing } of cases) {
      it(`matches Schema.is for ${name}`, () => {
        const check = lastCheck(schema)
        const meaning = readCheck(check, SELF, schema.ast)
        expect(CheckMeaning.$is('Term')(meaning)).toBe(true)
        if (!CheckMeaning.$is('Term')(meaning)) return

        const isValid = Schema.is(schema)
        for (const value of passing) {
          expect(isValid(value)).toBe(true)
          expect(evalNode(meaning.expr, value)).toBe(true)
        }
        for (const value of failing) {
          expect(isValid(value)).toBe(false)
          expect(evalNode(meaning.expr, value)).toBe(false)
        }
      })
    }
  })

  describe('Refused checks return Refused with a non-empty reason naming the check', () => {
    const expectRefused = (meaning: CheckMeaning, expectedSubstrings: ReadonlyArray<string>) => {
      expect(CheckMeaning.$is('Refused')(meaning)).toBe(true)
      if (!CheckMeaning.$is('Refused')(meaning)) return
      expect(meaning.reason.length).toBeGreaterThan(0)
      for (const part of expectedSubstrings) {
        expect(meaning.reason).toContain(part)
      }
    }

    it('refuses isMinLength, isMaxLength, and isBetweenLength on Schema.String', () => {
      const minStr = Schema.String.check(Schema.isMinLength(2))
      expectRefused(readCheck(lastCheck(minStr), SELF, minStr.ast), [
        'effect/schema/isMinLength',
        'UTF-16',
        'isMinCodePoints',
      ])

      const maxStr = Schema.String.check(Schema.isMaxLength(2))
      expectRefused(readCheck(lastCheck(maxStr), SELF, maxStr.ast), [
        'effect/schema/isMaxLength',
        'UTF-16',
      ])

      const betweenStr = Schema.String.check(Schema.isBetweenLength(1, 3))
      expectRefused(readCheck(lastCheck(betweenStr), SELF, betweenStr.ast), [
        'effect/schema/isBetweenLength',
        'UTF-16',
      ])
    })

    it('refuses isPattern', () => {
      const schema = Schema.String.check(Schema.isPattern(/^[a-z]+$/))
      expectRefused(readCheck(lastCheck(schema), SELF, schema.ast), ['effect/schema/isPattern'])
    })

    it('refuses isMultipleOf with non-integer, non-positive, or non-Int subject', () => {
      const half = Schema.Int.check(Schema.isMultipleOf(0.5))
      expectRefused(readCheck(lastCheck(half), SELF, half.ast), [
        'effect/schema/isMultipleOf',
        'floating-point',
      ])

      const nonPositive = Schema.makeFilter<number>(() => true, {
        representation: { id: 'effect/schema/isMultipleOf', payload: { divisor: -3 } },
      })
      expectRefused(readCheck(nonPositive, SELF, Schema.Int.ast), [
        'effect/schema/isMultipleOf',
        'floating-point',
      ])

      const nonIntSubject = Schema.Number.check(Schema.isMultipleOf(3))
      expectRefused(readCheck(lastCheck(nonIntSubject), SELF, nonIntSubject.ast), [
        'effect/schema/isMultipleOf',
        'floating-point',
      ])
    })

    it('refuses text test with NUL character in literal', () => {
      const schema = Text.schema.check(Schema.isStartingWith('a\u0000b'))
      expectRefused(readCheck(lastCheck(schema), SELF, schema.ast), [
        'effect/schema/isStartingWith',
        'text containing a NUL character',
      ])
    })

    it('refuses text test with lone surrogate in literal', () => {
      const start = Text.schema.check(Schema.isStartingWith('\uD800'))
      expectRefused(readCheck(lastCheck(start), SELF, start.ast), [
        'effect/schema/isStartingWith',
        'lone surrogate',
      ])

      const end = Text.schema.check(Schema.isEndingWith('\uDC00'))
      expectRefused(readCheck(lastCheck(end), SELF, end.ast), [
        'effect/schema/isEndingWith',
        'lone surrogate',
      ])

      const inc = Text.schema.check(Schema.isIncluding('\uD800'))
      expectRefused(readCheck(lastCheck(inc), SELF, inc.ast), [
        'effect/schema/isIncluding',
        'lone surrogate',
      ])
    })

    it('refuses an unknown custom filter without representation', () => {
      const custom = Schema.makeFilter<string>(s => s.length > 0, { expected: 'non-blank' })
      const schema = Schema.String.check(custom)
      expectRefused(readCheck(lastCheck(schema), SELF, schema.ast), ['non-blank'])
    })

    it('refuses an unregistered representation id (including prototype keys)', () => {
      const unknownRep = Schema.makeFilter<string>(() => true, {
        representation: { id: 'custom/myCheck', payload: null },
      })
      expectRefused(readCheck(unknownRep, SELF, Schema.String.ast), ['custom/myCheck'])

      const protoKey = Schema.makeFilter<string>(() => true, {
        representation: { id: 'constructor', payload: null },
      })
      expectRefused(readCheck(protoKey, SELF, Schema.String.ast), ['constructor'])
    })
  })
})
